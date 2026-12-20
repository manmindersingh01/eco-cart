import { randomUUID } from 'node:crypto'
import { and, asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createDatabase } from '../../db/client.ts'
import { withContext, type RequestContext } from '../../db/context.ts'
import { createPool, type DatabasePool } from '../../db/pool.ts'
import {
  courierPickupLocations,
  emailOutbox,
  invoices,
  orderEvents,
  orderItems,
  orders,
  payments,
  productVariants,
  sellerLedgerEntries,
  sellers,
  shipments,
  shipmentTrackingEvents,
} from '../../db/schema/index.ts'
import { requireEnv } from '../../env.ts'
import {
  ConflictError,
  NotConfiguredError,
  NotSignedInError,
} from '../../errors.ts'
import { startJobQueue, type JobQueue } from '../../lib/queue.ts'
import { createRazorpay, type Razorpay } from '../../lib/razorpay.ts'
import { createShiprocket, type Shiprocket } from '../../lib/shiprocket.ts'
import { createObjectStorage, loadStorageConfig } from '../../lib/storage.ts'
import {
  createTestAddress,
  createTestCategory,
  createTestInvoicingSeller,
  createTestProduct,
  createTestUser,
  saveTestSettings,
} from '../../testing/fixtures.ts'
import { startFakeRazorpay, type FakeRazorpay } from '../../testing/razorpay.ts'
import {
  startFakeShiprocket,
  type FakeShiprocket,
} from '../../testing/shiprocket.ts'
import { addCartItem } from '../cart/service.ts'
import { placeOrder } from '../checkout/service.ts'
import { handleRazorpayWebhook } from '../payments/service.ts'
import {
  bookCourier,
  cancelCourierBooking,
  getShippingLabel,
  handleCourierWebhook,
  labelKey,
  refreshCourierTracking,
  requestCourierBooking,
} from './courier.ts'
import { cancelLateDispatches } from './deadlines.ts'
import {
  cancelOrderAsAdmin,
  cancelOwnOrder,
  dispatchLines,
  markShipmentDelivered,
} from './fulfilment.ts'
import { getBuyerOrder, getSellerOrder } from './views.ts'

const pools: DatabasePool[] = []
const connect = (url: string) => {
  const pool = createPool(url, 'courier-test')
  pools.push(pool)
  return createDatabase(pool)
}
const web = connect(requireEnv('DATABASE_URL'))
const worker = connect(requireEnv('WORKER_DATABASE_URL'))
const owner = connect(requireEnv('MIGRATION_DATABASE_URL'))
const photos = { publicUrl: (key: string) => `https://cdn.test/${key}` }
const storage = createObjectStorage(loadStorageConfig())

type Buyer = Extract<RequestContext, { role: 'buyer' }>
type Seller = Extract<RequestContext, { role: 'seller' }>
type Admin = Extract<RequestContext, { role: 'admin' }>

let queue: JobQueue
let fakeRazorpay: FakeRazorpay
let razorpay: Razorpay
let fake: FakeShiprocket
let shiprocket: Shiprocket
let categoryId: string
let pune: Seller
let bengaluru: Seller
let admin: Admin

beforeAll(async () => {
  await saveTestSettings(owner)
  queue = await startJobQueue(requireEnv('DATABASE_URL'), 'courier-test')
  fakeRazorpay = await startFakeRazorpay()
  razorpay = createRazorpay(fakeRazorpay.config)
  fake = await startFakeShiprocket()
  shiprocket = createShiprocket(fake.config)
  const [first, second, category, administrator] = await Promise.all([
    createTestInvoicingSeller(owner, { stateCode: '27' }),
    createTestInvoicingSeller(owner, { stateCode: '29' }),
    createTestCategory(owner),
    createTestUser(owner, 'admin'),
  ])
  pune = { role: 'seller', userId: first.owner.id, sellerId: first.seller.id }
  bengaluru = {
    role: 'seller',
    userId: second.owner.id,
    sellerId: second.seller.id,
  }
  categoryId = category.id
  admin = { role: 'admin', userId: administrator.id }
})

afterAll(async () => {
  await queue.stop()
  await fakeRazorpay.close()
  await fake.close()
  await Promise.all(pools.map((pool) => pool.end()))
})

/** A placed order with one line of two units from each seller in `from`. */
async function placed(
  options: {
    from?: Seller[]
    paymentMethod?: 'cod' | 'razorpay'
    pricePaise?: number
  } = {},
) {
  const user = await createTestUser(owner)
  const address = await createTestAddress(owner, { userId: user.id })
  const buyer: Buyer = { role: 'buyer', userId: user.id }
  const variants: string[] = []
  for (const seller of options.from ?? [pune]) {
    const { variant } = await createTestProduct(owner, {
      sellerId: seller.sellerId,
      categoryId,
    })
    await owner
      .update(productVariants)
      .set({
        pricePaise: options.pricePaise ?? 50_000,
        mrpPaise: 60_000,
        stock: 5,
      })
      .where(eq(productVariants.id, variant.id))
    variants.push(variant.id)
    await withContext(web, buyer, (tx) =>
      addCartItem(tx, buyer, photos, { variantId: variant.id, quantity: 2 }),
    )
  }
  const result = await placeOrder(
    web,
    { queue, razorpay },
    buyer,
    { name: 'Asha Patil', email: user.email, phoneNumber: null },
    { addressId: address.id, paymentMethod: options.paymentMethod ?? 'cod' },
  )
  if (options.paymentMethod === 'razorpay') {
    const paid = fakeRazorpay.pay(result.payment!.razorpayOrderId)
    await handleRazorpayWebhook(
      web,
      { queue, razorpay },
      fakeRazorpay.webhook('payment.captured', paid),
    )
  }
  return { buyer, email: user.email, order: result.order, variants }
}

const parcel = { weightGrams: 750, lengthCm: 30, breadthCm: 20, heightCm: 10 }

const lineIdsOf = async (orderId: string, seller: Seller) =>
  (
    await owner
      .select({ id: orderItems.id })
      .from(orderItems)
      .where(
        and(
          eq(orderItems.orderId, orderId),
          eq(orderItems.sellerId, seller.sellerId),
        ),
      )
  ).map((row) => row.id)

const requestBooking = async (orderId: string, seller: Seller = pune) =>
  requestCourierBooking(
    web,
    { queue, photos, courierBooking: true },
    seller,
    orderId,
    { lineIds: await lineIdsOf(orderId, seller), ...parcel },
  )

const jobDeps = () => ({ db: worker, shiprocket, storage, queue })

/** Books the seller's lines and runs the worker's booking job. */
async function booked(orderId: string, seller: Seller = pune) {
  const view = await requestBooking(orderId, seller)
  const shipmentId = view.parcels.at(-1)!.id
  await bookCourier(jobDeps(), shipmentId)
  return shipmentRow(shipmentId)
}

const shipmentRow = async (id: string) =>
  (await owner.select().from(shipments).where(eq(shipments.id, id)))[0]!

const orderRow = async (id: string) =>
  (await owner.select().from(orders).where(eq(orders.id, id)))[0]!

const linesOf = (orderId: string) =>
  owner
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId))
    .orderBy(asc(orderItems.lineNumber))

const eventsOf = (orderId: string) =>
  owner
    .select({ type: orderEvents.eventType, note: orderEvents.note })
    .from(orderEvents)
    .where(eq(orderEvents.orderId, orderId))
    .orderBy(asc(orderEvents.id))

const stockOf = async (variantId: string) =>
  (
    await owner
      .select({ stock: productVariants.stock })
      .from(productVariants)
      .where(eq(productVariants.id, variantId))
  )[0]!.stock

/** Where a seller's order emails go: their business email. */
const sellerAddress = async (sellerId: string) =>
  (
    await owner
      .select({ email: sellers.supportEmail })
      .from(sellers)
      .where(eq(sellers.id, sellerId))
  )[0]?.email

const emailsTo = (email: string) =>
  owner
    .select({
      template: emailOutbox.template,
      payload: sql<Record<string, unknown>>`${emailOutbox.payload}`,
    })
    .from(emailOutbox)
    .where(eq(emailOutbox.toEmail, email))
    .orderBy(asc(emailOutbox.id))

const templatesTo = async (address: string) =>
  (await emailsTo(address)).map((mail) => mail.template)

/** Moves an order's dispatch-by date into the past, by `days`. */
const overdueBy = async (orderId: string, days: number) => {
  await owner
    .update(orders)
    .set({ dispatchBy: sql`now() - ${days} * interval '1 day'` })
    .where(eq(orders.id, orderId))
}

const cancelDeps = () => ({ queue, photos, shiprocket })

/** The courier moves the parcel and Shiprocket tells our webhook. */
const report = (awb: string, code: number, at?: Date) =>
  handleCourierWebhook(
    web,
    { queue, shiprocket },
    {
      ...fake.move(awb, code, at ? { at } : {}),
      token: fake.config.webhookToken,
    },
  )

describe('booking a pickup', () => {
  test('a cash on delivery parcel is booked, labelled, and the buyer told', async () => {
    const { order, email, buyer } = await placed()
    const view = await requestBooking(order.id)
    const [waiting] = view.parcels
    expect(waiting).toMatchObject({ status: 'booking', provider: 'shiprocket' })
    expect(view.lines.every((line) => line.status === 'dispatched')).toBe(true)
    // Dispatched lines can no longer be cancelled under the courier.
    await expect(
      cancelOwnOrder(web, { queue, photos }, buyer, order.id, {}),
    ).rejects.toThrow(ConflictError)

    await bookCourier(jobDeps(), waiting!.id)
    const row = await shipmentRow(waiting!.id)
    expect(row).toMatchObject({
      status: 'dispatched',
      courierName: 'Delhivery Surface',
      courierStatus: 'PICKUP SCHEDULED',
      labelStorageKey: labelKey(row.id),
    })
    expect(row.trackingUrl).toBe(
      `https://shiprocket.co/tracking/${row.trackingNumber}`,
    )
    const sent = fake.orderOfAwb(row.trackingNumber!)!
    // The courier collects exactly what the buyer owes.
    expect(sent.collectRupees * 100).toBe((await orderRow(order.id)).totalPaise)
    expect(row.collectPaise).toBe((await orderRow(order.id)).totalPaise)
    expect(sent.body).toMatchObject({
      payment_method: 'COD',
      billing_phone: 9800000001,
      billing_pincode: 411004,
      billing_state: 'Maharashtra',
      weight: 0.75,
      length: 30,
    })
    expect(sent.pickupScheduled).toBe(true)
    const pickup = fake.pickupLocations.get(String(sent.body.pickup_location))
    expect(pickup).toMatchObject({ phone: 9800000000, pin_code: 411001 })
    expect(
      (await storage.read(labelKey(row.id)))?.subarray(0, 5).toString(),
    ).toBe('%PDF-')
    // Ready to ship, not shipped: the buyer hears once the courier has it.
    const shippedEmails = async () =>
      (await emailsTo(email)).filter((mail) => mail.template === 'dispatched')
    expect(await shippedEmails()).toHaveLength(0)

    // A second run of the job (a retry after a lost answer) books nothing more.
    const created = fake.orders.size
    await bookCourier(jobDeps(), row.id)
    expect(fake.orders.size).toBe(created)

    const buyerView = () =>
      withContext(web, buyer, (tx) =>
        getBuyerOrder(tx, buyer, photos, order.id),
      )
    expect((await buyerView()).progress).toBe('ready_to_ship')

    await report(row.trackingNumber!, 42)
    expect((await buyerView()).progress).toBe('dispatched')
    const [shippedEmail] = await shippedEmails()
    expect(shippedEmail!.payload).toMatchObject({
      courierName: 'Delhivery Surface',
      trackingNumber: row.trackingNumber,
    })
    expect((await shipmentRow(row.id)).pickedUpAt).not.toBeNull()
    await report(row.trackingNumber!, 18)
    expect(await shippedEmails()).toHaveLength(1)

    // The seller downloads the label; the buyer sees the parcel and its tracking.
    const { url } = await getShippingLabel(web, storage, pune, row.id)
    expect(url).toContain(labelKey(row.id))
    const mine = await withContext(web, buyer, (tx) =>
      getBuyerOrder(tx, buyer, photos, order.id),
    )
    expect(mine.parcels).toHaveLength(1)
    expect(mine.parcels[0]!.tracking.map((event) => event.status)).toEqual(
      expect.arrayContaining(['PICKUP SCHEDULED', 'PICKED UP', 'IN TRANSIT']),
    )
  })

  test('one pickup address per seller address, registered once', async () => {
    const first = await placed()
    const second = await placed()
    await booked(first.order.id)
    await booked(second.order.id)
    const registered = await owner
      .select()
      .from(courierPickupLocations)
      .where(eq(courierPickupLocations.sellerId, pune.sellerId))
    expect(registered).toHaveLength(1)
  })

  test('an address Shiprocket has forgotten is registered again', async () => {
    const first = await placed()
    await booked(first.order.id)
    // Someone removed it in Shiprocket's dashboard.
    fake.pickupLocations.clear()
    const second = await placed()
    expect((await booked(second.order.id)).status).toBe('dispatched')
    expect(fake.pickupLocations.size).toBe(1)
  })

  test('a retry carries on from where the last attempt stopped', async () => {
    const { order } = await placed()
    const view = await requestBooking(order.id)
    const id = view.parcels[0]!.id
    fake.failNext('/courier/assign/awb', 502)
    await expect(
      bookCourier(jobDeps(), id, { lastAttempt: false }),
    ).rejects.toThrow('The fake Shiprocket was told to fail')
    const halfway = await shipmentRow(id)
    expect(halfway.status).toBe('booking')
    expect(halfway.providerOrderId).not.toBeNull()

    const created = fake.orders.size
    await bookCourier(jobDeps(), id)
    expect(fake.orders.size).toBe(created)
    expect((await shipmentRow(id)).status).toBe('dispatched')
  })

  test('signs in again when the token has expired', async () => {
    const { order } = await placed()
    const logins = fake.logins()
    fake.expireTokens()
    expect((await booked(order.id)).status).toBe('dispatched')
    expect(fake.logins()).toBe(logins + 1)
  })

  test('a parcel no courier takes goes back to the seller with the reason', async () => {
    const { order } = await placed()
    const view = await requestBooking(order.id)
    fake.refuseNextAwb('No courier serviceable for entered pincodes.')
    await bookCourier(jobDeps(), view.parcels[0]!.id, { lastAttempt: false })
    const failed = await shipmentRow(view.parcels[0]!.id)
    expect(failed.status).toBe('booking_failed')
    expect(failed.failureReason).toContain('No courier serviceable')
    // Cancelled at Shiprocket, so no courier comes for it.
    expect(fake.orders.get(Number(failed.providerOrderId))!.cancelled).toBe(
      true,
    )
    expect(
      (await linesOf(order.id)).map((line) => [line.status, line.shipmentId]),
    ).toEqual([['confirmed', null]])
    const sellerView = await withContext(web, pune, (tx) =>
      getSellerOrder(tx, pune, photos, order.id),
    )
    expect(sellerView.parcels[0]).toMatchObject({
      status: 'booking_failed',
      failureReason: failed.failureReason,
    })
    // The seller packs it again and books once more.
    expect((await booked(order.id)).status).toBe('dispatched')
  })

  test('refused when switched off, or for lines that are not waiting', async () => {
    const { order } = await placed()
    await expect(
      requestCourierBooking(
        web,
        { queue, photos, courierBooking: false },
        pune,
        order.id,
        { lineIds: await lineIdsOf(order.id, pune), ...parcel },
      ),
    ).rejects.toThrow(NotConfiguredError)
    const lineIds = await lineIdsOf(order.id, pune)
    await booked(order.id)
    await expect(requestBooking(order.id)).rejects.toThrow(ConflictError)
    // Another seller learns nothing about the order.
    await expect(
      requestCourierBooking(
        web,
        { queue, photos, courierBooking: true },
        bengaluru,
        order.id,
        { lineIds, ...parcel },
      ),
    ).rejects.toThrow('There is no order with that id')
  })

  test('a worker without the settings fails the booking plainly', async () => {
    const { order } = await placed()
    const view = await requestBooking(order.id)
    await bookCourier({ ...jobDeps(), shiprocket: null }, view.parcels[0]!.id)
    const row = await shipmentRow(view.parcels[0]!.id)
    expect(row.status).toBe('booking_failed')
    expect(row.failureReason).toContain('switched off')
  })
})

describe('cancelling a booking', () => {
  test('before the courier collects it, the lines go back to the queue', async () => {
    const { order } = await placed()
    const row = await booked(order.id)
    await cancelCourierBooking(web, { shiprocket }, pune, row.id)
    expect((await shipmentRow(row.id)).status).toBe('cancelled')
    expect(fake.orderOfAwb(row.trackingNumber!)!.cancelled).toBe(true)
    expect((await linesOf(order.id))[0]).toMatchObject({
      status: 'confirmed',
      shipmentId: null,
    })
  })

  test('refused once the courier has collected it', async () => {
    const { order } = await placed()
    const row = await booked(order.id)
    await report(row.trackingNumber!, 42)
    await expect(
      cancelCourierBooking(web, { shiprocket }, pune, row.id),
    ).rejects.toThrow('already collected')
    await expect(
      cancelCourierBooking(web, { shiprocket }, bengaluru, row.id),
    ).rejects.toThrow('There is no shipment with that id')
  })
})

describe('what the courier reports', () => {
  test('only with the right token', async () => {
    const { order } = await placed()
    const row = await booked(order.id)
    await expect(
      handleCourierWebhook(
        web,
        { queue, shiprocket },
        { ...fake.move(row.trackingNumber!, 18), token: 'not-the-token' },
      ),
    ).rejects.toThrow(NotSignedInError)
    await expect(
      handleCourierWebhook(
        web,
        { queue, shiprocket },
        { rawBody: '{}', token: null },
      ),
    ).rejects.toThrow(NotSignedInError)
  })

  test('delivery completes a cash on delivery order and collects the cash, once', async () => {
    const { order } = await placed()
    const row = await booked(order.id)
    expect(await report(row.trackingNumber!, 42)).toBe('recorded')
    expect(await report(row.trackingNumber!, 18)).toBe('recorded')
    expect(await report(row.trackingNumber!, 7)).toBe('delivered')
    expect(await orderRow(order.id)).toMatchObject({ status: 'completed' })
    const [cash] = await owner
      .select()
      .from(payments)
      .where(eq(payments.orderId, order.id))
    expect(cash!.status).toBe('captured')
    expect((await shipmentRow(row.id)).courierStatus).toBe('DELIVERED')

    // The same delivery reported again changes nothing.
    const events = (await eventsOf(order.id)).length
    const reports = await owner
      .select()
      .from(shipmentTrackingEvents)
      .where(eq(shipmentTrackingEvents.shipmentId, row.id))
    const again = fake.move(row.trackingNumber!, 7, {
      at: new Date(Date.now() - 60_000),
    })
    expect(
      await handleCourierWebhook(
        web,
        { queue, shiprocket },
        { ...again, token: fake.config.webhookToken },
      ),
    ).toBe('recorded')
    expect(await eventsOf(order.id)).toHaveLength(events)
    expect(
      (
        await owner
          .select()
          .from(shipmentTrackingEvents)
          .where(eq(shipmentTrackingEvents.shipmentId, row.id))
      ).length,
    ).toBe(reports.length + 1)
  })

  test('a parcel the seller may not mark delivered, but an administrator may', async () => {
    const { order } = await placed()
    const row = await booked(order.id)
    await expect(
      markShipmentDelivered(web, { queue }, pune, row.id),
    ).rejects.toThrow('Shiprocket marks this parcel delivered')
    await markShipmentDelivered(web, { queue }, admin, row.id)
    expect((await orderRow(order.id)).status).toBe('completed')
  })

  test('an unknown parcel is answered as handled', async () => {
    expect(
      await handleCourierWebhook(
        web,
        { queue, shiprocket },
        {
          token: fake.config.webhookToken,
          rawBody: JSON.stringify({
            awb: '999999',
            shipment_status: 'IN TRANSIT',
            shipment_status_id: 18,
          }),
        },
      ),
    ).toBe('unknown_parcel')
    expect(
      await handleCourierWebhook(
        web,
        { queue, shiprocket },
        {
          token: fake.config.webhookToken,
          rawBody: JSON.stringify({ test: 1 }),
        },
      ),
    ).toBe('ignored')
  })

  test('an order paid online that comes back undelivered is cancelled and flagged for its refund', async () => {
    const { order, variants, email } = await placed({
      paymentMethod: 'razorpay',
    })
    const row = await booked(order.id)
    expect(await stockOf(variants[0]!)).toBe(3)
    await report(row.trackingNumber!, 42)
    await report(row.trackingNumber!, 9)
    expect(await report(row.trackingNumber!, 10)).toBe('returned')

    expect(await orderRow(order.id)).toMatchObject({ status: 'cancelled' })
    expect((await shipmentRow(row.id)).status).toBe('returned')
    expect((await linesOf(order.id))[0]!.status).toBe('cancelled')
    expect(await stockOf(variants[0]!)).toBe(5)
    const [balance] = await owner
      .select({ total: sql<string>`sum(${sellerLedgerEntries.amountPaise})` })
      .from(sellerLedgerEntries)
      .where(eq(sellerLedgerEntries.orderId, order.id))
    expect(Number(balance!.total)).toBe(0)
    const issued = await owner
      .select()
      .from(invoices)
      .where(eq(invoices.orderId, order.id))
    expect(issued.every((invoice) => invoice.cancelledAt !== null)).toBe(true)
    expect((await eventsOf(order.id)).map((event) => event.type)).toEqual(
      expect.arrayContaining([
        'returned_to_seller',
        'cancelled',
        'payment_needs_refund',
      ]),
    )
    expect((await emailsTo(email)).map((mail) => mail.template)).toContain(
      'cancelled',
    )
  })

  test('one seller’s parcel coming back leaves the rest of the order going', async () => {
    // ₹400 in all, under the free delivery threshold, so delivery is charged.
    const { order, variants } = await placed({
      from: [pune, bengaluru],
      pricePaise: 10_000,
    })
    const first = await booked(order.id, pune)
    const second = await booked(order.id, bengaluru)
    // The delivery charge rides on the first parcel only.
    const delivery = (await orderRow(order.id)).deliveryPaise
    expect(delivery).toBeGreaterThan(0)
    expect(second.collectPaise! + first.collectPaise!).toBe(
      (await orderRow(order.id)).totalPaise,
    )
    expect(first.collectPaise! - second.collectPaise!).toBe(delivery)

    await report(first.trackingNumber!, 7)
    expect(await report(second.trackingNumber!, 10)).toBe('returned')
    expect((await orderRow(order.id)).status).toBe('completed')
    const lines = await linesOf(order.id)
    expect(lines.map((line) => line.status)).toEqual(['delivered', 'cancelled'])
    expect(await stockOf(variants[1]!)).toBe(5)
    const issued = await owner
      .select({
        sellerId: invoices.sellerId,
        cancelledAt: invoices.cancelledAt,
      })
      .from(invoices)
      .where(eq(invoices.orderId, order.id))
    expect(
      issued.map((invoice) => [invoice.sellerId, invoice.cancelledAt !== null]),
    ).toEqual(
      expect.arrayContaining([
        [pune.sellerId, false],
        [bengaluru.sellerId, true],
      ]),
    )
    const [bengaluruBalance] = await owner
      .select({ total: sql<string>`sum(${sellerLedgerEntries.amountPaise})` })
      .from(sellerLedgerEntries)
      .where(
        and(
          eq(sellerLedgerEntries.orderId, order.id),
          eq(sellerLedgerEntries.sellerId, bengaluru.sellerId),
        ),
      )
    expect(Number(bengaluruBalance!.total)).toBe(0)
    expect((await eventsOf(order.id)).map((event) => event.type)).toContain(
      'payment_needs_review',
    )
  })

  test('the delivery charge moves to the next parcel when its pickup is cancelled', async () => {
    const { order } = await placed({
      from: [pune, bengaluru],
      pricePaise: 10_000,
    })
    const { deliveryPaise, totalPaise } = await orderRow(order.id)
    const first = await booked(order.id, pune)
    expect(first.collectPaise).toBe(20_000 + deliveryPaise)
    await cancelCourierBooking(web, { shiprocket }, pune, first.id)
    const second = await booked(order.id, bengaluru)
    const again = await booked(order.id, pune)
    expect(second.collectPaise).toBe(20_000 + deliveryPaise)
    expect(again.collectPaise).toBe(20_000)
    expect(second.collectPaise! + again.collectPaise!).toBe(totalPaise)
    // Shiprocket was told the same: what its courier collects.
    expect(fake.orderOfAwb(second.trackingNumber!)!.collectRupees * 100).toBe(
      second.collectPaise,
    )
  })

  test('a lost parcel is flagged once for the administrators', async () => {
    const { order } = await placed()
    const row = await booked(order.id)
    expect(await report(row.trackingNumber!, 12)).toBe('problem')
    expect(await report(row.trackingNumber!, 12)).toBe('recorded')
    expect(
      (await eventsOf(order.id)).filter(
        (event) => event.type === 'courier_problem',
      ),
    ).toHaveLength(1)
    expect((await shipmentRow(row.id)).status).toBe('dispatched')
  })

  test('a late report never overwrites a newer one', async () => {
    const { order } = await placed()
    const row = await booked(order.id)
    await report(row.trackingNumber!, 18, new Date(Date.now() + 60_000))
    await report(row.trackingNumber!, 42, new Date(Date.now() - 60_000))
    expect((await shipmentRow(row.id)).courierStatus).toBe('IN TRANSIT')
  })
})

describe('emails along the way', () => {
  test('the seller hears of a new order, and the buyer of every step to the door', async () => {
    const { order, email } = await placed()
    const sellerEmail = (await sellerAddress(pune.sellerId))!
    const news = (await emailsTo(sellerEmail)).filter(
      (mail) =>
        mail.template === 'seller_new_order' &&
        mail.payload.orderNumber === order.orderNumber,
    )
    expect(news).toHaveLength(1)
    expect(news[0]!.payload).toMatchObject({
      paymentMethod: 'cod',
      lines: [expect.objectContaining({ quantity: 2 })],
    })

    const row = await booked(order.id)
    await report(row.trackingNumber!, 42)
    await report(row.trackingNumber!, 18)
    await report(row.trackingNumber!, 17)
    await report(row.trackingNumber!, 21)
    await report(row.trackingNumber!, 17)
    await report(row.trackingNumber!, 7)
    const steps = (await templatesTo(email)).filter((template) =>
      [
        'dispatched',
        'out_for_delivery',
        'delivery_attempted',
        'delivered',
      ].includes(template),
    )
    expect(steps).toEqual([
      'dispatched',
      'out_for_delivery',
      'delivery_attempted',
      'out_for_delivery',
      'delivered',
    ])
    const [outForDelivery] = (await emailsTo(email)).filter(
      (mail) => mail.template === 'out_for_delivery',
    )
    // The buyer keeps the cash ready.
    expect(outForDelivery!.payload).toMatchObject({
      collectPaise: (await orderRow(order.id)).totalPaise,
    })
  })

  test('a parcel the seller sends themselves is delivered with an email too', async () => {
    const { order, email } = await placed()
    const view = await dispatchLines(web, { queue, photos }, pune, order.id, {
      lineIds: await lineIdsOf(order.id, pune),
      courierName: 'Delhivery',
      trackingNumber: 'DLV7654321',
    })
    await markShipmentDelivered(
      web,
      { queue },
      pune,
      view.lines[0]!.shipment!.id,
    )
    expect(await templatesTo(email)).toContain('delivered')
  })

  test('the seller hears when an order is cancelled, and when a parcel comes back', async () => {
    const cancelled = await placed()
    await cancelOwnOrder(
      web,
      { queue, photos },
      cancelled.buyer,
      cancelled.order.id,
      {},
    )
    const returned = await placed()
    const row = await booked(returned.order.id)
    await report(row.trackingNumber!, 42)
    await report(row.trackingNumber!, 10)
    const sellerEmail = (await sellerAddress(pune.sellerId))!
    const about = async (orderNumber: string) =>
      (await emailsTo(sellerEmail))
        .filter(
          (mail) =>
            mail.template === 'seller_order_cancelled' &&
            mail.payload.orderNumber === orderNumber,
        )
        .map((mail) => mail.payload.kind)
    expect(await about(cancelled.order.orderNumber)).toEqual(['cancelled'])
    expect(await about(returned.order.orderNumber)).toEqual(['returned'])
  })
})

test('the hourly refresh catches a delivery whose webhook was lost', async () => {
  const { order } = await placed()
  const row = await booked(order.id)
  // The courier delivers, but the webhook delivery never arrives.
  fake.move(row.trackingNumber!, 7)
  const later = new Date(Date.now() + 4 * 60 * 60 * 1000)
  await refreshCourierTracking({ db: worker, shiprocket, queue }, later)
  expect((await shipmentRow(row.id)).status).toBe('delivered')
  expect((await orderRow(order.id)).status).toBe('completed')
})

test('a parcel id is never guessed into another seller’s label', async () => {
  const { order } = await placed()
  const row = await booked(order.id)
  await expect(
    getShippingLabel(web, storage, bengaluru, row.id),
  ).rejects.toThrow('There is no shipment with that id')
  await expect(
    getShippingLabel(web, storage, pune, randomUUID()),
  ).rejects.toThrow('There is no shipment with that id')
})

describe('dispatch deadlines', () => {
  test('confirming an order sets the end of the second day after it, in India', async () => {
    const { order } = await placed()
    const { dispatchBy } = await orderRow(order.id)
    // The end of a day in India is 18:30 UTC, two days after today there.
    expect(dispatchBy!.getUTCHours() * 60 + dispatchBy!.getUTCMinutes()).toBe(
      18 * 60 + 30,
    )
    const hours = (dispatchBy!.getTime() - Date.now()) / 3_600_000
    expect(hours).toBeGreaterThan(48)
    expect(hours).toBeLessThanOrEqual(72)
    const sellerEmail = (await sellerAddress(pune.sellerId))!
    const [news] = (await emailsTo(sellerEmail)).filter(
      (mail) =>
        mail.template === 'seller_new_order' &&
        mail.payload.orderNumber === order.orderNumber,
    )
    expect(news!.payload.dispatchBy).toBe(dispatchBy!.toISOString())
  })

  test('an order nothing of which was dispatched in time is cancelled', async () => {
    const { order, variants, email } = await placed()
    // Within the day of grace nothing happens.
    await overdueBy(order.id, 0.5)
    expect(await cancelLateDispatches(worker, queue)).not.toContain(
      order.orderNumber,
    )
    await overdueBy(order.id, 2)
    expect(await cancelLateDispatches(worker, queue)).toContain(
      order.orderNumber,
    )
    expect(await orderRow(order.id)).toMatchObject({ status: 'cancelled' })
    expect(await stockOf(variants[0]!)).toBe(5)
    const [cancelled] = (await emailsTo(email)).filter(
      (mail) => mail.template === 'cancelled',
    )
    expect(cancelled!.payload.reason).toMatch(/did not dispatch it by/)
    expect(await cancelLateDispatches(worker, queue)).not.toContain(
      order.orderNumber,
    )
  })

  test('only the late seller’s items are cancelled when another seller’s parcel has gone', async () => {
    const { order, variants, email } = await placed({ from: [pune, bengaluru] })
    await dispatchLines(web, { queue, photos }, pune, order.id, {
      lineIds: await lineIdsOf(order.id, pune),
      courierName: 'Delhivery',
      trackingNumber: 'DLV5551234',
    })
    await overdueBy(order.id, 2)
    expect(await cancelLateDispatches(worker, queue)).toContain(
      order.orderNumber,
    )
    expect((await orderRow(order.id)).status).toBe('confirmed')
    expect((await linesOf(order.id)).map((line) => line.status)).toEqual([
      'dispatched',
      'cancelled',
    ])
    expect(await stockOf(variants[1]!)).toBe(5)
    const issued = await owner
      .select({
        sellerId: invoices.sellerId,
        cancelledAt: invoices.cancelledAt,
      })
      .from(invoices)
      .where(eq(invoices.orderId, order.id))
    expect(
      issued.map((invoice) => [invoice.sellerId, invoice.cancelledAt !== null]),
    ).toEqual(
      expect.arrayContaining([
        [pune.sellerId, false],
        [bengaluru.sellerId, true],
      ]),
    )
    const [partial] = (await emailsTo(email)).filter(
      (mail) => mail.template === 'cancelled',
    )
    expect(partial!.payload).toMatchObject({ partial: true })
    // The parcel that went still completes the order.
    const sent = (await linesOf(order.id))[0]!.shipmentId!
    await markShipmentDelivered(web, { queue }, pune, sent)
    expect((await orderRow(order.id)).status).toBe('completed')
  })

  test('items marked ready to ship are never cancelled for lateness', async () => {
    const { order } = await placed()
    await booked(order.id)
    await overdueBy(order.id, 5)
    expect(await cancelLateDispatches(worker, queue)).not.toContain(
      order.orderNumber,
    )
    expect((await orderRow(order.id)).status).toBe('confirmed')
  })
})

describe('cancelling until the courier collects it', () => {
  test('the buyer cancels an order ready to ship, and its pickup goes too', async () => {
    const { order, buyer, variants } = await placed()
    const row = await booked(order.id)
    const before = await withContext(web, buyer, (tx) =>
      getBuyerOrder(tx, buyer, photos, order.id),
    )
    expect(before.canCancel).toBe(true)
    await cancelOwnOrder(web, cancelDeps(), buyer, order.id, {
      reason: 'Found it cheaper',
    })
    expect(await orderRow(order.id)).toMatchObject({ status: 'cancelled' })
    expect((await shipmentRow(row.id)).status).toBe('cancelled')
    expect(fake.orderOfAwb(row.trackingNumber!)!.cancelled).toBe(true)
    expect(await stockOf(variants[0]!)).toBe(5)
    const sellerEmail = (await sellerAddress(pune.sellerId))!
    expect(
      (await emailsTo(sellerEmail)).some(
        (mail) =>
          mail.template === 'seller_order_cancelled' &&
          mail.payload.orderNumber === order.orderNumber,
      ),
    ).toBe(true)
  })

  test('not once the courier has collected it', async () => {
    const { order, buyer } = await placed()
    const row = await booked(order.id)
    await report(row.trackingNumber!, 42)
    const after = await withContext(web, buyer, (tx) =>
      getBuyerOrder(tx, buyer, photos, order.id),
    )
    expect(after.canCancel).toBe(false)
    await expect(
      cancelOwnOrder(web, cancelDeps(), buyer, order.id, {}),
    ).rejects.toThrow('already shipped')
    expect((await orderRow(order.id)).status).toBe('confirmed')
    expect(fake.orderOfAwb(row.trackingNumber!)!.cancelled).toBe(false)
  })

  test('nor when the courier collects it while the buyer is cancelling', async () => {
    const { order, buyer } = await placed()
    const row = await booked(order.id)
    // Shiprocket refuses: the courier scanned the parcel a moment ago.
    fake.failNext('/orders/cancel', 400, 'Order cannot be cancelled')
    await expect(
      cancelOwnOrder(web, cancelDeps(), buyer, order.id, {}),
    ).rejects.toThrow('already collected part of this order')
    expect((await orderRow(order.id)).status).toBe('confirmed')
    expect((await shipmentRow(row.id)).status).toBe('dispatched')
  })

  test('an administrator can cancel it too, and a server without Shiprocket says so', async () => {
    const { order } = await placed()
    await booked(order.id)
    await expect(
      cancelOrderAsAdmin(
        web,
        { queue, photos, shiprocket: null },
        admin,
        order.id,
        { reason: 'Out of stock' },
      ),
    ).rejects.toThrow(NotConfiguredError)
    await cancelOrderAsAdmin(web, cancelDeps(), admin, order.id, {
      reason: 'Out of stock',
    })
    expect((await orderRow(order.id)).status).toBe('cancelled')
  })
})
