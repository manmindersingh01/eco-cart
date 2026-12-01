import { createHmac, randomUUID } from 'node:crypto'
import {
  createDatabase,
  createPool,
  expireUnpaidOrders,
  requireEnv,
  schema,
} from '@ecokart/core'
import {
  createTestAddress,
  createTestCategory,
  createTestInvoicingSeller,
  createTestProduct,
  createTestUser,
  saveTestSettings,
  startFakeRazorpay,
  type FakeRazorpay,
} from '@ecokart/core/testing'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { z } from 'zod'
import { closePool, getDatabase } from '@/lib/db'
import { closeJobQueue } from '@/lib/queue'
import { apiRequest, withId } from '@/testing/requests'
import { signInWithEmail } from '@/testing/sign-in'
import { POST as addItem } from '../cart/items/route'
import { GET as resumePayment } from '../account/orders/[id]/payment/route'
import { POST as cancelOrder } from '../account/orders/[id]/cancel/route'
import { GET as adminOrder } from '../admin/orders/[id]/route'
import { POST as webhook } from '../webhooks/razorpay/route'
import { POST as confirmPayment } from './payment/route'
import { GET as getOptions, POST as placeOrder } from './route'

const ownerPool = createPool(
  requireEnv('MIGRATION_DATABASE_URL'),
  'checkout-route-test',
)
const owner = createDatabase(ownerPool)

let fake: FakeRazorpay
let sellerId: string
let categoryId: string
let sellerCookie: string

beforeAll(async () => {
  fake = await startFakeRazorpay()
  // Read on first use by src/lib/razorpay.ts.
  process.env.RAZORPAY_KEY_ID = fake.config.keyId
  process.env.RAZORPAY_KEY_SECRET = fake.config.keySecret
  process.env.RAZORPAY_WEBHOOK_SECRET = fake.config.webhookSecret
  process.env.RAZORPAY_API_URL = fake.config.apiUrl
  await saveTestSettings(owner)
  const [seller, category] = await Promise.all([
    createTestInvoicingSeller(owner),
    createTestCategory(owner),
  ])
  sellerId = seller.seller.id
  categoryId = category.id
  sellerCookie = await signInWithEmail(owner, seller.owner.email)
})

afterAll(async () => {
  await closeJobQueue()
  await closePool()
  await ownerPool.end()
  await fake.close()
})

/** A signed-in buyer with a saved address and one item in the cart. */
async function buyerWithCart(quantity = 2) {
  const user = await createTestUser(owner)
  const address = await createTestAddress(owner, { userId: user.id })
  const cookie = await signInWithEmail(owner, user.email)
  const { variant } = await createTestProduct(owner, { sellerId, categoryId })
  await owner
    .update(schema.productVariants)
    .set({ pricePaise: 50_000, mrpPaise: 60_000, stock: 5 })
    .where(eq(schema.productVariants.id, variant.id))
  const added = await addItem(
    apiRequest('/cart/items', {
      method: 'POST',
      cookie,
      body: { variantId: variant.id, quantity },
    }),
  )
  expect(added.status).toBe(200)
  return { user, cookie, addressId: address.id, variantId: variant.id }
}

const checkout = (cookie: string, body: unknown) =>
  placeOrder(apiRequest('/checkout', { method: 'POST', cookie, body }))

/** A webhook delivery as Razorpay sends it. */
const deliver = (
  delivery: { rawBody: string; signature: string; eventId: string },
  headers: Record<string, string> = {},
) =>
  webhook(
    new Request('http://localhost:3000/api/webhooks/razorpay', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': delivery.signature,
        'x-razorpay-event-id': delivery.eventId,
        ...headers,
      },
      body: delivery.rawBody,
    }),
  )

type InvalidWebhookCase = {
  name: string
  rawBody?: string
  entity?: unknown
  patch?: Record<string, unknown>
  signature?: string
  missingEvent?: boolean
  status: number
  answer: Record<string, string>
  stored: boolean
  mismatch?: boolean
}

const invalidWebhooks: InvalidWebhookCase[] = [
  {
    name: 'missing signature before JSON parsing',
    rawBody: '{',
    signature: '',
    status: 400,
    answer: { error: 'The webhook signature is not valid' },
    stored: false,
  },
  {
    name: 'forged signature before JSON parsing',
    rawBody: '{',
    signature: '0'.repeat(64),
    status: 400,
    answer: { error: 'The webhook signature is not valid' },
    stored: false,
  },
  {
    name: 'signed malformed JSON',
    rawBody: '{',
    status: 400,
    answer: { error: 'The webhook body is not JSON' },
    stored: false,
  },
  {
    name: 'signed invalid event shape',
    rawBody: '{}',
    status: 400,
    answer: { error: 'The webhook body is not a Razorpay event' },
    stored: false,
  },
  {
    name: 'missing event id',
    missingEvent: true,
    status: 400,
    answer: { error: 'The webhook has no event id' },
    stored: false,
  },
  {
    name: 'unreadable payment',
    entity: { id: 'pay_unreadable' },
    status: 200,
    answer: { outcome: 'unreadable' },
    stored: true,
  },
  {
    name: 'unknown gateway order',
    patch: { order_id: 'order_not_ours' },
    status: 200,
    answer: { outcome: 'unknown_order' },
    stored: true,
  },
  {
    name: 'mismatched amount',
    patch: { amount: 99_999 },
    status: 200,
    answer: { outcome: 'amount_mismatch' },
    stored: true,
    mismatch: true,
  },
  {
    name: 'mismatched currency',
    patch: { currency: 'USD' },
    status: 200,
    answer: { outcome: 'amount_mismatch' },
    stored: true,
    mismatch: true,
  },
]

async function commerceState(
  orderId: string,
  variantId: string,
  email: string,
) {
  const [order, items, payment, stock, ledger, invoices, emails] =
    await Promise.all([
      owner.select().from(schema.orders).where(eq(schema.orders.id, orderId)),
      owner
        .select()
        .from(schema.orderItems)
        .where(eq(schema.orderItems.orderId, orderId)),
      owner
        .select()
        .from(schema.payments)
        .where(eq(schema.payments.orderId, orderId)),
      owner
        .select()
        .from(schema.productVariants)
        .where(eq(schema.productVariants.id, variantId)),
      owner
        .select()
        .from(schema.sellerLedgerEntries)
        .where(eq(schema.sellerLedgerEntries.orderId, orderId)),
      owner
        .select()
        .from(schema.invoices)
        .where(eq(schema.invoices.orderId, orderId)),
      owner
        .select()
        .from(schema.emailOutbox)
        .where(eq(schema.emailOutbox.toEmail, email)),
    ])
  return { order, items, payment, stock, ledger, invoices, emails }
}

describe('GET /api/checkout', () => {
  test('lists the ways a buyer can pay', async () => {
    const { cookie } = await buyerWithCart()
    const response = await getOptions(apiRequest('/checkout', { cookie }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      cashOnDelivery: true,
      online: { keyId: fake.config.keyId },
    })
  })

  test('is only for buyers', async () => {
    expect((await getOptions(apiRequest('/checkout'))).status).toBe(401)
    const response = await getOptions(
      apiRequest('/checkout', { cookie: sellerCookie }),
    )
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({
      error: 'This needs a buyer account',
    })
  })
})

describe('POST /api/checkout', () => {
  test('places a cash on delivery order and empties the cart', async () => {
    const { user, cookie, addressId } = await buyerWithCart()
    const response = await checkout(cookie, {
      addressId,
      paymentMethod: 'cod',
      expectedTotalPaise: 100_000,
    })
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({
      order: {
        id: expect.any(String),
        orderNumber: expect.stringMatching(/^EK-\d{6}-\d{6,}$/),
        status: 'confirmed',
        paymentMethod: 'cod',
        totalPaise: 100_000,
      },
      payment: null,
    })
    const [order] = await owner
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.userId, user.id))
    expect(order).toMatchObject({
      buyerName: user.name,
      buyerEmail: user.email,
    })
    const again = await checkout(cookie, { addressId, paymentMethod: 'cod' })
    expect(again.status).toBe(409)
    expect(await again.json()).toEqual({ error: 'Your cart is empty' })
  })

  test('answers 400 with the field that is wrong', async () => {
    const { cookie, addressId } = await buyerWithCart()
    const response = await checkout(cookie, {
      addressId,
      paymentMethod: 'cheque',
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'Those checkout details are not valid',
      issues: ['paymentMethod must be one of razorpay, cod'],
    })
  })

  test('answers 503 and keeps the cart when Razorpay cannot start the payment', async () => {
    const { cookie, addressId } = await buyerWithCart()
    fake.failNextOrder(500)
    const response = await checkout(cookie, {
      addressId,
      paymentMethod: 'razorpay',
    })
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({
      error:
        'Online payment could not be started. Your cart is as it was; please try again, or choose cash on delivery.',
    })
    const retried = await checkout(cookie, { addressId, paymentMethod: 'cod' })
    expect(retried.status).toBe(201)
  })
})

const placedOrder = z.object({
  order: z.object({
    id: z.string(),
    orderNumber: z.string(),
    status: z.string(),
  }),
  payment: z.object({
    razorpayOrderId: z.string(),
    keyId: z.string(),
    amountPaise: z.number(),
  }),
})

/** An online order waiting for payment. */
async function pendingOrder() {
  const buyer = await buyerWithCart()
  const response = await checkout(buyer.cookie, {
    addressId: buyer.addressId,
    paymentMethod: 'razorpay',
  })
  expect(response.status).toBe(201)
  const placed = placedOrder.parse(await response.json())
  expect(placed.order.status).toBe('pending_payment')
  expect(placed.payment).toMatchObject({
    keyId: fake.config.keyId,
    amountPaise: 100_000,
  })
  return { ...buyer, placed }
}

describe('paying online', () => {
  test.each(['expiry', 'buyer cancellation'] as const)(
    'late capture after %s is recorded for refund without fulfilment',
    async (ending) => {
      const { cookie, placed, variantId, user } = await pendingOrder()
      const orderId = placed.order.id
      let cancelled: boolean
      if (ending === 'expiry') {
        await owner
          .update(schema.orders)
          .set({ createdAt: new Date(Date.now() - 45 * 60_000) })
          .where(eq(schema.orders.id, orderId))
        cancelled = (await expireUnpaidOrders(getDatabase())).includes(
          placed.order.orderNumber,
        )
      } else {
        cancelled =
          (
            await cancelOrder(
              apiRequest(`/account/orders/${orderId}/cancel`, {
                method: 'POST',
                cookie,
                body: {},
              }),
              withId(orderId),
            )
          ).status === 200
      }
      expect(cancelled).toBe(true)
      expect(await expireUnpaidOrders(getDatabase())).not.toContain(
        placed.order.orderNumber,
      )
      const paid = fake.pay(placed.payment.razorpayOrderId)
      const event = fake.webhook('payment.captured', paid)
      const received = await deliver(event)
      expect(received.status).toBe(200)
      expect(await received.json()).toEqual({ outcome: 'needs_refund' })
      expect(await (await deliver(event)).json()).toEqual({ outcome: 'replay' })
      expect(
        await (await deliver(fake.webhook('order.paid', paid))).json(),
      ).toEqual({ outcome: 'already_confirmed' })
      const returned = await confirmPayment(
        apiRequest('/checkout/payment', {
          method: 'POST',
          cookie,
          body: fake.checkoutReturn(paid),
        }),
      )
      expect(returned.status).toBe(200)
      expect(await returned.json()).toMatchObject({
        orderId,
        status: 'cancelled',
      })
      const admin = await createTestUser(owner, 'admin')
      const adminCookie = await signInWithEmail(owner, admin.email)
      const review = await adminOrder(
        apiRequest(`/admin/orders/${orderId}`, { cookie: adminCookie }),
        withId(orderId),
      )
      expect(review.status).toBe(200)
      expect(await review.json()).toMatchObject({
        order: {
          status: 'cancelled',
          needsRefund: true,
          paymentState: 'refund_due',
        },
      })
      const state = await commerceState(orderId, variantId, user.email)
      expect(state.stock[0]?.stock).toBe(5)
      expect(state.payment[0]).toMatchObject({
        status: 'captured',
        providerPaymentId: paid.id,
        amountPaise: 100_000,
      })
      expect(state.ledger).toEqual([])
      expect(state.invoices).toEqual([])
      expect(
        state.emails.filter((email) =>
          ['order_placed', 'payment_received'].includes(email.template),
        ),
      ).toEqual([])
      expect(
        (
          await resumePayment(
            apiRequest(`/account/orders/${orderId}/payment`, { cookie }),
            withId(orderId),
          )
        ).status,
      ).toBe(409)
      expect(await expireUnpaidOrders(getDatabase())).not.toContain(
        placed.order.orderNumber,
      )
      expect(await commerceState(orderId, variantId, user.email)).toEqual(state)
    },
  )

  test.each(invalidWebhooks)(
    '$name cannot change commerce state',
    async (example) => {
      const { placed, variantId, user } = await pendingOrder()
      const paid = fake.pay(placed.payment.razorpayOrderId)
      const rawBody =
        example.rawBody ??
        JSON.stringify({
          event: 'payment.captured',
          payload: {
            payment: {
              entity: example.entity ?? { ...paid, ...example.patch },
            },
          },
        })
      const eventId = randomUUID()
      const before = await commerceState(placed.order.id, variantId, user.email)
      const response = await deliver({
        rawBody,
        signature:
          example.signature ??
          createHmac('sha256', fake.config.webhookSecret)
            .update(rawBody)
            .digest('hex'),
        eventId: example.missingEvent ? '' : eventId,
      })
      expect(response.status).toBe(example.status)
      expect(await response.json()).toMatchObject(example.answer)
      expect(
        await commerceState(placed.order.id, variantId, user.email),
      ).toEqual(before)
      const events = await owner
        .select()
        .from(schema.paymentEvents)
        .where(eq(schema.paymentEvents.eventId, eventId))
      expect(events).toHaveLength(example.stored ? 1 : 0)
      expect(
        events.every(
          (event) =>
            event.signatureValid &&
            event.processedAt !== null &&
            event.error !== null,
        ),
      ).toBe(true)
      const flags = await owner
        .select()
        .from(schema.orderEvents)
        .where(eq(schema.orderEvents.orderId, placed.order.id))
      expect(
        flags.filter((event) => event.eventType === 'payment_amount_mismatch'),
      ).toHaveLength(example.mismatch ? 1 : 0)
    },
  )

  test('another buyer and a payment bound to a different gateway order are refused', async () => {
    const own = await pendingOrder()
    const other = await pendingOrder()
    const ownPaid = fake.pay(own.placed.payment.razorpayOrderId)
    const otherPaid = fake.pay(other.placed.payment.razorpayOrderId)
    const before = await commerceState(
      own.placed.order.id,
      own.variantId,
      own.user.email,
    )
    const otherBefore = await commerceState(
      other.placed.order.id,
      other.variantId,
      other.user.email,
    )
    const stranger = await confirmPayment(
      apiRequest('/checkout/payment', {
        method: 'POST',
        cookie: other.cookie,
        body: fake.checkoutReturn(ownPaid),
      }),
    )
    expect(stranger.status).toBe(404)
    const mixed = {
      razorpayOrderId: own.placed.payment.razorpayOrderId,
      razorpayPaymentId: otherPaid.id,
      razorpaySignature: createHmac('sha256', fake.config.keySecret)
        .update(`${own.placed.payment.razorpayOrderId}|${otherPaid.id}`)
        .digest('hex'),
    }
    const wrongOrder = await confirmPayment(
      apiRequest('/checkout/payment', {
        method: 'POST',
        cookie: own.cookie,
        body: mixed,
      }),
    )
    expect(wrongOrder.status).toBe(400)
    expect(await wrongOrder.json()).toEqual({
      error: 'That payment is for a different order',
      issues: [],
    })
    expect(
      await commerceState(own.placed.order.id, own.variantId, own.user.email),
    ).toEqual(before)
    expect(
      await commerceState(
        other.placed.order.id,
        other.variantId,
        other.user.email,
      ),
    ).toEqual(otherBefore)
  })

  test('Pay now reuses the buyer payment and enforces account ownership', async () => {
    const { cookie, placed, variantId } = await pendingOrder()
    const path = `/account/orders/${placed.order.id}/payment`
    const count = fake.orders.size
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await resumePayment(
        apiRequest(path, { cookie }),
        withId(placed.order.id),
      )
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ payment: placed.payment })
    }
    const stranger = await buyerWithCart()
    expect(
      (
        await resumePayment(
          apiRequest(path, { cookie: stranger.cookie }),
          withId(placed.order.id),
        )
      ).status,
    ).toBe(404)
    expect(
      (await resumePayment(apiRequest(path), withId(placed.order.id))).status,
    ).toBe(401)
    expect(
      (
        await resumePayment(
          apiRequest(path, { cookie: sellerCookie }),
          withId(placed.order.id),
        )
      ).status,
    ).toBe(403)
    expect(fake.orders.size).toBe(count)
    const [stock] = await owner
      .select({ stock: schema.productVariants.stock })
      .from(schema.productVariants)
      .where(eq(schema.productVariants.id, variantId))
    expect(stock?.stock).toBe(3)
  })

  test.each(['paid', 'cancelled', 'expired'] as const)(
    'Pay now refuses a %s order without changing its state',
    async (state) => {
      const { cookie, placed, variantId } = await pendingOrder()
      const orderId = placed.order.id
      let transitioned: boolean
      if (state === 'paid') {
        transitioned =
          (
            await deliver(
              fake.webhook(
                'payment.captured',
                fake.pay(placed.payment.razorpayOrderId),
              ),
            )
          ).status === 200
      } else if (state === 'cancelled') {
        transitioned =
          (
            await cancelOrder(
              apiRequest(`/account/orders/${orderId}/cancel`, {
                method: 'POST',
                cookie,
                body: {},
              }),
              withId(orderId),
            )
          ).status === 200
      } else {
        await owner
          .update(schema.orders)
          .set({ createdAt: new Date(Date.now() - 45 * 60_000) })
          .where(eq(schema.orders.id, orderId))
        transitioned = (await expireUnpaidOrders(getDatabase())).includes(
          placed.order.orderNumber,
        )
      }
      expect(transitioned).toBe(true)
      const read = async () => ({
        order: (
          await owner
            .select()
            .from(schema.orders)
            .where(eq(schema.orders.id, orderId))
        )[0],
        payment: (
          await owner
            .select()
            .from(schema.payments)
            .where(eq(schema.payments.orderId, orderId))
        )[0],
        stock: (
          await owner
            .select({ stock: schema.productVariants.stock })
            .from(schema.productVariants)
            .where(eq(schema.productVariants.id, variantId))
        )[0],
      })
      const before = await read()
      const count = fake.orders.size
      const response = await resumePayment(
        apiRequest(`/account/orders/${orderId}/payment`, { cookie }),
        withId(orderId),
      )
      expect(response.status).toBe(409)
      expect(await response.json()).toEqual({
        error: 'This order is not waiting for an online payment',
      })
      expect(await read()).toEqual(before)
      expect(fake.orders.size).toBe(count)
    },
  )

  test('the browser return confirms the order', async () => {
    const { cookie, placed } = await pendingOrder()
    const paid = fake.pay(placed.payment.razorpayOrderId)
    const response = await confirmPayment(
      apiRequest('/checkout/payment', {
        method: 'POST',
        cookie,
        body: fake.checkoutReturn(paid),
      }),
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      orderId: placed.order.id,
      orderNumber: placed.order.orderNumber,
      status: 'confirmed',
    })
  })

  test('a forged browser return is refused', async () => {
    const { cookie, placed } = await pendingOrder()
    const paid = fake.pay(placed.payment.razorpayOrderId)
    const response = await confirmPayment(
      apiRequest('/checkout/payment', {
        method: 'POST',
        cookie,
        body: {
          ...fake.checkoutReturn(paid),
          razorpaySignature: 'a'.repeat(64),
        },
      }),
    )
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      error: 'The payment signature is not valid',
    })
  })

  test('the webhook confirms the order once and answers 200 to a replay', async () => {
    const { placed } = await pendingOrder()
    const paid = fake.pay(placed.payment.razorpayOrderId)
    const delivery = fake.webhook('payment.captured', paid)
    const first = await deliver(delivery)
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual({ outcome: 'confirmed' })
    const replay = await deliver(delivery)
    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual({ outcome: 'replay' })
    const [order] = await owner
      .select({ status: schema.orders.status })
      .from(schema.orders)
      .where(eq(schema.orders.id, placed.order.id))
    expect(order?.status).toBe('confirmed')
  })

  test('the webhook refuses a delivery that is not signed by Razorpay', async () => {
    const { placed } = await pendingOrder()
    const paid = fake.pay(placed.payment.razorpayOrderId)
    const delivery = fake.webhook('payment.captured', paid)
    const forged = await deliver({ ...delivery, signature: 'b'.repeat(64) })
    expect(forged.status).toBe(400)
    expect(await forged.json()).toEqual({
      error: 'The webhook signature is not valid',
      issues: [],
    })
    const huge = await deliver({
      ...delivery,
      rawBody: `${delivery.rawBody}${' '.repeat(300 * 1024)}`,
    })
    expect(huge.status).toBe(400)
    expect(await huge.json()).toEqual({
      error: 'The webhook body is too large',
      issues: [],
    })
  })
})
