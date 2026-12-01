import { randomInt } from 'node:crypto'
import { z } from 'zod'
import { startFakeRazorpay, type FakeRazorpay } from '@ecokart/core/testing'
import { signIn } from './support/auth.ts'
import { test, expect, fixturesFor } from './support/test.ts'

test.skip(process.env.E2E_PAYMENTS !== '1', 'Use pnpm test:e2e:payments')

let provider: FakeRazorpay
test.beforeAll(async () => {
  const url = new URL(process.env.RAZORPAY_API_URL!)
  if (url.hostname !== '127.0.0.1' || !process.env.E2E_RUN_ID) {
    throw new Error('Payment browsers require the isolated loopback harness')
  }
  provider = await startFakeRazorpay({
    keyId: process.env.RAZORPAY_KEY_ID!,
    keySecret: process.env.RAZORPAY_KEY_SECRET!,
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET!,
    port: Number(url.port),
  })
})
test.afterAll(async () => {
  await provider?.close()
})

const orderDetail = z.object({
  order: z.object({
    status: z.string(),
    paymentState: z.string().optional(),
    lines: z.array(z.object({ id: z.string() })),
  }),
})
const invoiceList = z.object({
  invoices: z.array(z.object({ id: z.string() })),
})

test('RP06 gateway failure and duplicate checkout recover, while late capture requires refund', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(240_000)
  await page.context().setExtraHTTPHeaders({
    'x-forwarded-for': `198.18.${randomInt(256)}.${randomInt(1, 255)}`,
  })
  const data = z
    .object({
      orderProducts: z.record(
        z.string(),
        z.object({ firstVariantId: z.string() }),
      ),
    })
    .parse(JSON.parse(process.env.E2E_FIXTURES!)).orderProducts[
    info.project.name
  ]!
  const cartSchema = z.object({
    cart: z.object({
      totalPaise: z.number(),
      lines: z.array(
        z.object({
          variantId: z.string(),
          quantity: z.number(),
          maxQuantity: z.number(),
        }),
      ),
    }),
  })
  const cart = async () =>
    cartSchema.parse(await (await page.request.get('/api/cart')).json()).cart
  await signIn(page)
  expect(
    (
      await page.request.post('/api/cart/items', {
        data: { variantId: data.firstVariantId, quantity: 1 },
      })
    ).status(),
  ).toBe(200)
  const before = await cart()
  const addressResponse = await page.request.post('/api/account/addresses', {
    data: {
      fullName: 'Failure recovery buyer',
      phone: '+919812345678',
      line1: '14 Lake Road',
      city: 'Pune',
      stateCode: '27',
      pincode: '411001',
    },
  })
  expect(addressResponse.status()).toBe(201)
  const address = z
    .object({ address: z.object({ id: z.string() }) })
    .parse(await addressResponse.json()).address
  const gatewayCount = provider.orders.size
  const checkout = () =>
    page.request.post('/api/checkout', {
      data: {
        addressId: address.id,
        paymentMethod: 'razorpay',
        expectedTotalPaise: before.totalPaise,
      },
    })
  provider.failNextOrder(500)
  const failed = await checkout()
  expect(failed.status()).toBe(503)
  expect(await failed.json()).toMatchObject({
    error:
      'Online payment could not be started. Your cart is as it was; please try again, or choose cash on delivery.',
  })
  expect(await cart()).toEqual(before)
  expect(provider.orders.size).toBe(gatewayCount)
  const attempts = await Promise.all([checkout(), checkout()])
  expect(
    attempts.map((response) => response.status()).toSorted((a, b) => a - b),
  ).toEqual([201, 409])
  const placedResponse = attempts.find((response) => response.status() === 201)!
  const { order, payment } = z
    .object({
      order: z.object({ id: z.string() }),
      payment: z.object({
        razorpayOrderId: z.string(),
        amountPaise: z.number(),
      }),
    })
    .parse(await placedResponse.json())
  expect(payment.amountPaise).toBe(before.totalPaise)
  expect(provider.orders.size).toBe(gatewayCount + 1)
  expect((await cart()).lines).toHaveLength(0)
  const history = z
    .object({ items: z.array(z.object({ status: z.string() })) })
    .parse(await (await page.request.get('/api/account/orders')).json()).items
  expect(history.map((entry) => entry.status).toSorted()).toEqual([
    'cancelled',
    'pending_payment',
  ])
  expect((await checkout()).status()).toBe(409)
  expect(
    (
      await page.request.post(`/api/account/orders/${order.id}/cancel`, {
        data: {},
      })
    ).status(),
  ).toBe(200)
  expect(
    (
      await page.request.get(`/api/account/orders/${order.id}/payment`)
    ).status(),
  ).toBe(409)
  expect(
    (
      await page.request.post('/api/cart/items', {
        data: { variantId: data.firstVariantId, quantity: 1 },
      })
    ).status(),
  ).toBe(200)
  expect(await cart()).toEqual(before)
  const late = provider.pay(payment.razorpayOrderId)
  const event = provider.webhook('payment.captured', late)
  const delivery = {
    maxRetries: 2,
    data: event.rawBody,
    headers: {
      'content-type': 'application/json',
      'x-razorpay-signature': event.signature,
      'x-razorpay-event-id': event.eventId,
    },
  }
  const received = await page.request.post('/api/webhooks/razorpay', delivery)
  expect(received.status()).toBe(200)
  expect(['needs_refund', 'replay']).toContain(
    z.object({ outcome: z.string() }).parse(await received.json()).outcome,
  )
  expect(
    await (await page.request.post('/api/webhooks/razorpay', delivery)).json(),
  ).toEqual({ outcome: 'replay' })
  expect(
    orderDetail.parse(
      await (await page.request.get(`/api/account/orders/${order.id}`)).json(),
    ).order,
  ).toMatchObject({ status: 'cancelled', paymentState: 'refund_due' })
  expect(
    invoiceList.parse(
      await (
        await page.request.get(`/api/invoices?orderId=${order.id}`)
      ).json(),
    ).invoices,
  ).toHaveLength(0)
  expect(await cart()).toEqual(before)
  const adminContext = await browser.newContext({
    baseURL: process.env.E2E_BASE_URL,
    extraHTTPHeaders: {
      'x-forwarded-for': `198.18.${randomInt(256)}.${randomInt(1, 255)}`,
    },
  })
  try {
    const admin = await adminContext.newPage()
    await signIn(admin, fixturesFor(info.project.name).adminEmail)
    const review = await admin.request.get(`/api/admin/orders/${order.id}`)
    expect(review.status()).toBe(200)
    expect(await review.json()).toMatchObject({
      order: {
        status: 'cancelled',
        needsRefund: true,
        paymentState: 'refund_due',
      },
    })
  } finally {
    await adminContext.close()
  }
})

test('RP05 HTTP confirmations enforce ownership and converge in either order or concurrently', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(240_000)
  await page.context().setExtraHTTPHeaders({
    'x-forwarded-for': `198.18.${randomInt(256)}.${randomInt(1, 255)}`,
  })
  const data = z
    .object({
      orderProducts: z.record(
        z.string(),
        z.object({ secondVariantId: z.string() }),
      ),
    })
    .parse(JSON.parse(process.env.E2E_FIXTURES!)).orderProducts[
    info.project.name
  ]!
  const otherContext = await browser.newContext({
    baseURL: process.env.E2E_BASE_URL,
    extraHTTPHeaders: {
      'x-forwarded-for': `198.18.${randomInt(256)}.${randomInt(1, 255)}`,
    },
  })
  try {
    await signIn(page)
    const other = await otherContext.newPage()
    await signIn(other)
    const addressResponse = await page.request.post('/api/account/addresses', {
      data: {
        fullName: 'Webhook safety buyer',
        phone: '+919812345678',
        line1: '14 Lake Road',
        city: 'Pune',
        stateCode: '27',
        pincode: '411001',
      },
    })
    expect(addressResponse.status()).toBe(201)
    const address = z
      .object({ address: z.object({ id: z.string() }) })
      .parse(await addressResponse.json()).address
    const gatewayCount = provider.orders.size
    for (const mode of ['browser_first', 'webhook_first', 'concurrent']) {
      expect(
        (
          await page.request.post('/api/cart/items', {
            data: { variantId: data.secondVariantId, quantity: 1 },
          })
        ).status(),
      ).toBe(200)
      const placed = await page.request.post('/api/checkout', {
        data: { addressId: address.id, paymentMethod: 'razorpay' },
      })
      expect(placed.status()).toBe(201)
      const { order, payment } = z
        .object({
          order: z.object({ id: z.string() }),
          payment: z.object({ razorpayOrderId: z.string() }),
        })
        .parse(await placed.json())
      const paid = provider.pay(payment.razorpayOrderId)
      const captured = provider.webhook('payment.captured', paid)
      const orderPaid = provider.webhook('order.paid', paid)
      const postEvent = (event: ReturnType<FakeRazorpay['webhook']>) =>
        page.request.post('/api/webhooks/razorpay', {
          maxRetries: 2,
          data: event.rawBody,
          headers: {
            'content-type': 'application/json',
            'x-razorpay-signature': event.signature,
            'x-razorpay-event-id': event.eventId,
          },
        })
      const callback = provider.checkoutReturn(paid)
      const stranger = await other.request.post('/api/checkout/payment', {
        data: callback,
      })
      expect(stranger.status()).toBe(404)
      expect(
        (
          await other.request.get(`/api/account/orders/${order.id}/payment`)
        ).status(),
      ).toBe(404)
      const unsigned = await page.request.post('/api/webhooks/razorpay', {
        data: '{',
        headers: { 'content-type': 'application/json' },
      })
      expect(unsigned.status()).toBe(400)
      expect(await unsigned.json()).toMatchObject({
        error: 'The webhook signature is not valid',
      })
      const pending = orderDetail.parse(
        await (
          await page.request.get(`/api/account/orders/${order.id}`)
        ).json(),
      ).order
      expect(pending).toMatchObject({
        status: 'pending_payment',
        paymentState: 'awaiting_payment',
      })
      expect(
        invoiceList.parse(
          await (
            await page.request.get(`/api/invoices?orderId=${order.id}`)
          ).json(),
        ).invoices,
      ).toHaveLength(0)
      const confirm = () =>
        page.request.post('/api/checkout/payment', { data: callback })
      const requests =
        mode === 'browser_first'
          ? [
              await confirm(),
              await postEvent(captured),
              await postEvent(captured),
              await postEvent(orderPaid),
            ]
          : mode === 'webhook_first'
            ? [
                await postEvent(captured),
                await postEvent(orderPaid),
                await postEvent(captured),
                await confirm(),
              ]
            : await Promise.all([
                confirm(),
                postEvent(captured),
                postEvent(captured),
                postEvent(orderPaid),
              ])
      expect(requests.map((response) => response.status())).toEqual([
        200, 200, 200, 200,
      ])
      const answers = await Promise.all(
        requests.map(async (response) =>
          z
            .object({
              outcome: z.string().optional(),
              status: z.string().optional(),
            })
            .parse(await response.json()),
        ),
      )
      expect(
        answers.filter((answer) => answer.status === 'confirmed'),
      ).toHaveLength(1)
      expect(
        answers.filter((answer) => answer.outcome === 'replay').length,
      ).toBeGreaterThanOrEqual(1)
      expect(
        answers.every(
          (answer) =>
            answer.status === 'confirmed' ||
            ['confirmed', 'already_confirmed', 'replay'].includes(
              answer.outcome ?? '',
            ),
        ),
      ).toBe(true)
      expect(await (await postEvent(captured)).json()).toEqual({
        outcome: 'replay',
      })
      const declined = provider.pay(payment.razorpayOrderId, {
        status: 'failed',
      })
      const delayed = await postEvent(
        provider.webhook('payment.failed', declined),
      )
      expect(delayed.status()).toBe(200)
      expect(await delayed.json()).toEqual({ outcome: 'failure_recorded' })
      expect(
        orderDetail.parse(
          await (
            await page.request.get(`/api/account/orders/${order.id}`)
          ).json(),
        ).order,
      ).toMatchObject({ status: 'confirmed', paymentState: 'paid' })
      expect(
        invoiceList.parse(
          await (
            await page.request.get(`/api/invoices?orderId=${order.id}`)
          ).json(),
        ).invoices,
      ).toHaveLength(1)
      expect(
        (
          await page.request.get(`/api/account/orders/${order.id}/payment`)
        ).status(),
      ).toBe(409)
    }
    expect(provider.orders.size).toBe(gatewayCount + 3)
  } finally {
    await otherContext.close()
  }
})

test('RP04 dismissal and unavailable checkout recover through a webhook after lost confirmation', async ({
  page,
  checkPage,
  expectedHttpErrors,
}, info) => {
  test.setTimeout(240_000)
  const data = z
    .object({
      orderProducts: z.record(
        z.string(),
        z.object({ firstVariantId: z.string() }),
      ),
    })
    .parse(JSON.parse(process.env.E2E_FIXTURES!)).orderProducts[
    info.project.name
  ]!
  const gatewayOrdersBefore = provider.orders.size
  const opened: { order_id: string; amount: number }[] = []
  let paid: ReturnType<FakeRazorpay['pay']> | undefined
  let scripts = 0
  await page.exposeFunction('openRecoveryPayment', (input: unknown) => {
    const options = z
      .object({ order_id: z.string(), amount: z.number() })
      .parse(input)
    opened.push(options)
    if (opened.length === 1) return null
    paid = provider.pay(options.order_id, { method: 'card' })
    const result = provider.checkoutReturn(paid)
    return {
      razorpay_order_id: result.razorpayOrderId,
      razorpay_payment_id: result.razorpayPaymentId,
      razorpay_signature: result.razorpaySignature,
    }
  })
  await page.route('https://checkout.razorpay.com/v1/checkout.js', (route) => {
    scripts++
    return route.fulfill({
      contentType: 'application/javascript',
      body:
        scripts === 2
          ? '/* Simulated unavailable checkout bundle: no constructor exported. */'
          : `window.Razorpay = class {
        constructor(options) { this.options = options }
        async open() {
          const o = this.options
          const result = await window.openRecoveryPayment({order_id:o.order_id,amount:o.amount})
          if (result) o.handler(result)
          else o.modal.ondismiss()
        }
      }`,
    })
  })
  await signIn(page)
  expect(
    (
      await page.request.post('/api/cart/items', {
        data: { variantId: data.firstVariantId, quantity: 1 },
      })
    ).status(),
  ).toBe(200)
  expect(
    (
      await page.request.post('/api/account/addresses', {
        data: {
          fullName: 'Recovery test buyer',
          phone: '+919812345678',
          line1: '14 Lake Road',
          city: 'Pune',
          stateCode: '27',
          pincode: '411001',
        },
      })
    ).status(),
  ).toBe(201)
  await page.goto('/checkout')
  const placedResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/checkout' &&
      response.request().method() === 'POST',
  )
  await page.getByRole('button', { name: /^Pay ₹/ }).click()
  const placed = await placedResponse
  expect(placed.status()).toBe(201)
  const order = z
    .object({ order: z.object({ id: z.string() }) })
    .parse(await placed.json()).order
  await expect(page).toHaveURL(
    new RegExp(`/account/orders/${order.id}\\?payment=closed$`),
  )
  await page.reload()
  const detail = async () =>
    orderDetail.parse(
      await (await page.request.get(`/api/account/orders/${order.id}`)).json(),
    ).order
  expect(await detail()).toMatchObject({
    status: 'pending_payment',
    paymentState: 'awaiting_payment',
  })
  await expect(
    page.getByText('Your order is waiting for payment', { exact: true }),
  ).toBeVisible()
  const payNow = page.getByRole('button', { name: 'Pay now', exact: true })
  await payNow.focus()
  await page.keyboard.press('Enter')
  const unavailable = page.getByText(
    'The payment window could not be opened. Check your connection and try again.',
    { exact: true },
  )
  await expect(unavailable).toBeVisible()
  await expect(page).toHaveURL(
    new RegExp(`/account/orders/${order.id}\\?payment=unavailable$`),
  )
  await expect(
    page.getByText('Your payment is not confirmed yet', { exact: true }),
  ).toBeVisible()
  await expect(
    page.getByText(/You closed the payment window before paying/),
  ).toHaveCount(0)
  await expect(payNow).toBeEnabled()
  expect(scripts).toBe(2)
  expect(opened).toHaveLength(1)
  expect(paid).toBeUndefined()
  expect(await detail()).toMatchObject({
    status: 'pending_payment',
    paymentState: 'awaiting_payment',
  })
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await checkPage()
    await page.screenshot({
      path: info.outputPath(`checkout-unavailable-${scheme}.png`),
      fullPage: true,
    })
  }
  // The provider captures, but the browser's confirmation never reaches EcoKart.
  const message =
    'We could not check your payment with Razorpay just now. If you paid, your order is confirmed as soon as Razorpay tells us.'
  expectedHttpErrors.push({ pathname: '/api/checkout/payment', status: 503 })
  await page.route(
    '**/api/checkout/payment',
    (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: message }),
      }),
    { times: 1 },
  )
  const lostConfirmation = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/checkout/payment' &&
      response.request().method() === 'POST',
  )
  await payNow.focus()
  await expect(payNow).toBeFocused()
  await page.keyboard.press('Enter')
  expect((await lostConfirmation).status()).toBe(503)
  await expect(page.getByText(message, { exact: true })).toBeVisible()
  await expect(page).toHaveURL(
    new RegExp(`/account/orders/${order.id}\\?payment=unchecked$`),
  )
  await expect(
    page.getByText('Your payment is not confirmed yet', { exact: true }),
  ).toBeVisible()
  await expect(
    page.getByText(/You closed the payment window before paying/),
  ).toHaveCount(0)
  await expect(payNow).toBeEnabled()
  expect(scripts).toBe(3)
  expect(opened).toHaveLength(2)
  expect(opened[1]).toEqual(opened[0])
  expect(paid?.status).toBe('captured')
  expect(await detail()).toMatchObject({
    status: 'pending_payment',
    paymentState: 'awaiting_payment',
  })
  expect(
    invoiceList.parse(
      await (
        await page.request.get(`/api/invoices?orderId=${order.id}`)
      ).json(),
    ).invoices,
  ).toHaveLength(0)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await checkPage()
    await page.screenshot({
      path: info.outputPath(`confirmation-unchecked-${scheme}.png`),
      fullPage: true,
    })
  }
  const event = provider.webhook('payment.captured', paid!)
  const delivery = {
    // Reusing the event id makes a connection-reset retry safe.
    maxRetries: 2,
    data: event.rawBody,
    headers: {
      'content-type': 'application/json',
      'x-razorpay-signature': event.signature,
      'x-razorpay-event-id': event.eventId,
    },
  }
  const received = await page.request.post('/api/webhooks/razorpay', delivery)
  expect(received.status()).toBe(200)
  expect(['confirmed', 'replay']).toContain(
    z.object({ outcome: z.string() }).parse(await received.json()).outcome,
  )
  expect(
    await (await page.request.post('/api/webhooks/razorpay', delivery)).json(),
  ).toEqual({ outcome: 'replay' })
  await page.reload()
  expect(await detail()).toMatchObject({
    status: 'confirmed',
    paymentState: 'paid',
  })
  await expect(payNow).toHaveCount(0)
  await expect(page.getByText(message, { exact: true })).toHaveCount(0)
  await expect(page.getByText('Paid online', { exact: true })).toBeVisible()
  expect(
    invoiceList.parse(
      await (
        await page.request.get(`/api/invoices?orderId=${order.id}`)
      ).json(),
    ).invoices,
  ).toHaveLength(1)
  expect(provider.orders.size).toBe(gatewayOrdersBefore + 1)
  expect(
    (
      await page.request.get(`/api/account/orders/${order.id}/payment`)
    ).status(),
  ).toBe(409)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await checkPage()
    await page.screenshot({
      path: info.outputPath(`webhook-recovered-${scheme}.png`),
      fullPage: true,
    })
  }
})

test('RP03 declined attempt stays pending and Pay now retries the same payment', async ({
  page,
  browser,
  checkPage,
}, info) => {
  test.setTimeout(240_000)
  const data = z
    .object({
      orderProducts: z.record(
        z.string(),
        z.object({
          firstVariantId: z.string(),
          sellerEmail: z.string(),
        }),
      ),
    })
    .parse(JSON.parse(process.env.E2E_FIXTURES!)).orderProducts[
    info.project.name
  ]!
  const gatewayOrdersBefore = provider.orders.size
  const opened: { order_id: string; amount: number }[] = []
  const attempts: ReturnType<FakeRazorpay['pay']>[] = []
  await page.exposeFunction('attemptTestPayment', async (input: unknown) => {
    const options = z
      .object({ order_id: z.string(), amount: z.number() })
      .parse(input)
    opened.push(options)
    const first = attempts.length === 0
    const attempt = provider.pay(options.order_id, {
      status: first ? 'failed' : 'captured',
      method: 'card',
    })
    attempts.push(attempt)
    if (first) {
      const event = provider.webhook('payment.failed', attempt)
      const response = await page.request.post('/api/webhooks/razorpay', {
        maxRetries: 2,
        data: event.rawBody,
        headers: {
          'content-type': 'application/json',
          'x-razorpay-signature': event.signature,
          'x-razorpay-event-id': event.eventId,
        },
      })
      expect(response.status()).toBe(200)
      expect(['failure_recorded', 'replay']).toContain(
        z.object({ outcome: z.string() }).parse(await response.json()).outcome,
      )
      return null
    }
    const result = provider.checkoutReturn(attempt)
    return {
      razorpay_order_id: result.razorpayOrderId,
      razorpay_payment_id: result.razorpayPaymentId,
      razorpay_signature: result.razorpaySignature,
    }
  })
  // A decline remains inside the provider window; closing it invokes EcoKart's dismissal callback.
  await page.route('https://checkout.razorpay.com/v1/checkout.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.Razorpay = class {
    constructor(options) { this.options = options }
    async open() {
      const o = this.options
      const result = await window.attemptTestPayment({order_id:o.order_id,amount:o.amount})
      if (result) o.handler(result)
      else o.modal.ondismiss()
    }
  }`,
    }),
  )
  const sellerContext = await browser.newContext({
    baseURL: process.env.E2E_BASE_URL,
    extraHTTPHeaders: {
      'x-forwarded-for': `198.18.${randomInt(256)}.${randomInt(1, 255)}`,
    },
  })
  try {
    const seller = await sellerContext.newPage()
    await signIn(seller, data.sellerEmail)
    await signIn(page)
    const added = await page.request.post('/api/cart/items', {
      data: { variantId: data.firstVariantId, quantity: 1 },
    })
    expect(added.status()).toBe(200)
    const product = z
      .object({
        cart: z.object({ lines: z.array(z.object({ productId: z.string() })) }),
      })
      .parse(await added.json()).cart.lines[0]!.productId
    const stock = async () => {
      const response = await seller.request.get(
        `/api/seller/products/${product}`,
      )
      expect(response.status()).toBe(200)
      return z
        .object({
          product: z.object({
            variants: z.array(z.object({ id: z.string(), stock: z.number() })),
          }),
        })
        .parse(await response.json())
        .product.variants.find((variant) => variant.id === data.firstVariantId)!
        .stock
    }
    const stockBefore = await stock()
    expect(
      (
        await page.request.post('/api/account/addresses', {
          data: {
            fullName: 'Retry test buyer',
            phone: '+919812345678',
            line1: '14 Lake Road',
            city: 'Pune',
            stateCode: '27',
            pincode: '411001',
          },
        })
      ).status(),
    ).toBe(201)
    await page.goto('/checkout')
    const placedResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/checkout' &&
        response.request().method() === 'POST',
    )
    await page.getByRole('button', { name: /^Pay ₹/ }).click()
    const placed = await placedResponse
    expect(placed.status()).toBe(201)
    const order = z
      .object({ order: z.object({ id: z.string() }) })
      .parse(await placed.json()).order
    await expect(page).toHaveURL(
      new RegExp(`/account/orders/${order.id}\\?payment=closed$`),
    )
    await expect(
      page.getByText('Your order is waiting for payment', { exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText('Thank you, your order is confirmed', { exact: true }),
    ).toHaveCount(0)
    const detail = async () =>
      orderDetail.parse(
        await (
          await page.request.get(`/api/account/orders/${order.id}`)
        ).json(),
      ).order
    expect(await detail()).toMatchObject({
      status: 'pending_payment',
      paymentState: 'awaiting_payment',
    })
    expect(
      invoiceList.parse(
        await (
          await page.request.get(`/api/invoices?orderId=${order.id}`)
        ).json(),
      ).invoices,
    ).toHaveLength(0)
    expect(await stock()).toBe(stockBefore - 1)
    const resume = await page.request.get(
      `/api/account/orders/${order.id}/payment`,
    )
    expect(resume.status()).toBe(200)
    expect(
      z
        .object({
          payment: z.object({
            razorpayOrderId: z.string(),
            amountPaise: z.number(),
          }),
        })
        .parse(await resume.json()).payment,
    ).toEqual({
      razorpayOrderId: opened[0]!.order_id,
      amountPaise: opened[0]!.amount,
    })
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await checkPage()
      await page.screenshot({
        path: info.outputPath(`declined-pending-${scheme}.png`),
        fullPage: true,
      })
    }
    const payNow = page.getByRole('button', { name: 'Pay now', exact: true })
    await payNow.focus()
    await expect(payNow).toBeFocused()
    const confirmation = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/checkout/payment' &&
        response.request().method() === 'POST',
    )
    await page.keyboard.press('Enter')
    expect((await confirmation).status()).toBe(200)
    await expect
      .poll(detail)
      .toMatchObject({ status: 'confirmed', paymentState: 'paid' })
    await expect(
      page.getByRole('button', { name: 'Pay now', exact: true }),
    ).toHaveCount(0)
    await expect(
      page.getByText('Your order is waiting for payment', { exact: true }),
    ).toHaveCount(0)
    await expect(page.getByText('Paid online', { exact: true })).toBeVisible()
    expect(opened).toHaveLength(2)
    expect(opened[1]).toEqual(opened[0])
    expect(attempts.map((attempt) => attempt.status)).toEqual([
      'failed',
      'captured',
    ])
    expect(attempts[0]!.id).not.toBe(attempts[1]!.id)
    expect(provider.orders.size).toBe(gatewayOrdersBefore + 1)
    expect(await stock()).toBe(stockBefore - 1)
    const invoices = invoiceList.parse(
      await (
        await page.request.get(`/api/invoices?orderId=${order.id}`)
      ).json(),
    ).invoices
    expect(invoices).toHaveLength(1)
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await checkPage()
      await page.screenshot({
        path: info.outputPath(`retry-confirmed-${scheme}.png`),
        fullPage: true,
      })
    }
  } finally {
    await sellerContext.close()
  }
})

test('RP02 simulated checkout confirms a two-seller order with private invoices', async ({
  page,
  browser,
  checkPage,
}, info) => {
  test.setTimeout(360_000)
  const data = z
    .object({
      orderProducts: z.record(
        z.string(),
        z.object({
          firstVariantId: z.string(),
          secondVariantId: z.string(),
          sellerEmail: z.string(),
          otherSellerEmail: z.string(),
        }),
      ),
    })
    .parse(JSON.parse(process.env.E2E_FIXTURES!)).orderProducts[
    info.project.name
  ]!
  const opened: { orderId: string; amount: number; currency: string }[] = []
  const paid: ReturnType<FakeRazorpay['pay']>[] = []
  await page.exposeFunction('captureTestPayment', (input: unknown) => {
    const options = z
      .object({
        order_id: z.string(),
        amount: z.number(),
        currency: z.string(),
        key: z.string(),
      })
      .parse(input)
    expect(options.key).toBe(provider.config.keyId)
    expect(provider.orders.get(options.order_id)?.amount).toBe(options.amount)
    opened.push({
      orderId: options.order_id,
      amount: options.amount,
      currency: options.currency,
    })
    const payment = provider.pay(options.order_id, { method: 'card' })
    paid.push(payment)
    const result = provider.checkoutReturn(payment)
    return {
      razorpay_order_id: result.razorpayOrderId,
      razorpay_payment_id: result.razorpayPaymentId,
      razorpay_signature: result.razorpaySignature,
    }
  })
  // Only the provider script is simulated. EcoKart routes and provider HTTP calls are real.
  await page.route('https://checkout.razorpay.com/v1/checkout.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.Razorpay = class {
      constructor(options) { this.options = options }
      async open() {
        const o = this.options
        const result = await window.captureTestPayment({order_id:o.order_id,amount:o.amount,currency:o.currency,key:o.key})
        o.handler(result)
      }
    }`,
    }),
  )
  await signIn(page)
  for (const variantId of [data.firstVariantId, data.secondVariantId]) {
    expect(
      (
        await page.request.post('/api/cart/items', {
          data: { variantId, quantity: 1 },
        })
      ).status(),
    ).toBe(200)
  }
  const cart = z
    .object({ cart: z.object({ totalPaise: z.number() }) })
    .parse(await (await page.request.get('/api/cart')).json()).cart
  expect(cart.totalPaise).toBe(100_000)
  expect(
    (
      await page.request.post('/api/account/addresses', {
        data: {
          fullName: 'Payment test buyer',
          phone: '+919812345678',
          line1: '14 Lake Road',
          city: 'Pune',
          stateCode: '27',
          pincode: '411001',
        },
      })
    ).status(),
  ).toBe(201)
  await page.goto('/checkout')
  await expect(page.getByRole('radio', { name: /Pay online/ })).toBeChecked()
  await page.emulateMedia({ colorScheme: 'light' })
  await checkPage()
  await page.screenshot({
    path: info.outputPath('checkout-light.png'),
    fullPage: true,
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  await checkPage()
  await page.screenshot({
    path: info.outputPath('checkout-dark.png'),
    fullPage: true,
  })
  const placedResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/checkout' &&
      response.request().method() === 'POST',
  )
  const confirmResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/checkout/payment' &&
      response.request().method() === 'POST',
  )
  const payButton = page.getByRole('button', { name: /^Pay ₹/ })
  await payButton.focus()
  await expect(payButton).toBeFocused()
  await page.keyboard.press('Enter')
  const placed = await placedResponse
  expect(placed.status()).toBe(201)
  const order = z
    .object({ order: z.object({ id: z.string(), totalPaise: z.number() }) })
    .parse(await placed.json()).order
  expect((await confirmResponse).status()).toBe(200)
  await expect(page).toHaveURL(
    new RegExp(`/account/orders/${order.id}\\?payment=confirmed$`),
  )
  expect(opened).toHaveLength(1)
  expect(opened[0]).toMatchObject({ amount: cart.totalPaise, currency: 'INR' })
  expect(order.totalPaise).toBe(cart.totalPaise)
  expect(paid).toHaveLength(1)
  const notification = provider.webhook('payment.captured', paid[0]!)
  const delivery = {
    maxRetries: 2,
    data: notification.rawBody,
    headers: {
      'content-type': 'application/json',
      'x-razorpay-signature': notification.signature,
      'x-razorpay-event-id': notification.eventId,
    },
  }
  const received = await page.request.post('/api/webhooks/razorpay', delivery)
  expect(received.status()).toBe(200)
  expect(['already_confirmed', 'replay']).toContain(
    z.object({ outcome: z.string() }).parse(await received.json()).outcome,
  )
  expect(
    await (await page.request.post('/api/webhooks/razorpay', delivery)).json(),
  ).toEqual({ outcome: 'replay' })
  const buyerOrder = orderDetail.parse(
    await (await page.request.get(`/api/account/orders/${order.id}`)).json(),
  ).order
  expect(buyerOrder).toMatchObject({
    status: 'confirmed',
    paymentState: 'paid',
  })
  expect(buyerOrder.lines).toHaveLength(2)
  await expect(
    page.getByRole('button', { name: 'Pay now', exact: true }),
  ).toHaveCount(0)
  await checkPage()
  await page.screenshot({
    path: info.outputPath('confirmed-dark.png'),
    fullPage: true,
  })
  await page.emulateMedia({ colorScheme: 'light' })
  await checkPage()
  await page.screenshot({
    path: info.outputPath('confirmed-light.png'),
    fullPage: true,
  })
  const invoices = invoiceList.parse(
    await (await page.request.get(`/api/invoices?orderId=${order.id}`)).json(),
  ).invoices
  expect(invoices).toHaveLength(2)
  for (const invoice of invoices) {
    await expect
      .poll(
        async () =>
          (
            await page.request.get(`/api/invoices/${invoice.id}/pdf`, {
              maxRedirects: 0,
            })
          ).status(),
        { timeout: 60_000 },
      )
      .toBe(302)
    const pdf = await page.request.get(`/api/invoices/${invoice.id}/pdf`)
    expect(pdf.status()).toBe(200)
    expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-')
  }
  const sellerLines: string[] = []
  const sellerInvoices: string[] = []
  for (const email of [data.sellerEmail, data.otherSellerEmail]) {
    const context = await browser.newContext({
      baseURL: process.env.E2E_BASE_URL,
      extraHTTPHeaders: {
        'x-forwarded-for': `198.18.${randomInt(256)}.${randomInt(1, 255)}`,
      },
    })
    try {
      const seller = await context.newPage()
      await signIn(seller, email)
      const detail = await seller.request.get(`/api/seller/orders/${order.id}`)
      expect(detail.status()).toBe(200)
      const ownLines = orderDetail.parse(await detail.json()).order.lines
      expect(ownLines).toHaveLength(1)
      sellerLines.push(ownLines[0]!.id)
      const own = invoiceList.parse(
        await (
          await seller.request.get(
            `/api/invoices?orderId=${order.id}&as=seller`,
          )
        ).json(),
      ).invoices
      expect(own).toHaveLength(1)
      sellerInvoices.push(own[0]!.id)
      for (const invoice of invoices) {
        expect(
          (
            await seller.request.get(
              `/api/invoices/${invoice.id}/pdf?as=seller`,
              { maxRedirects: 0 },
            )
          ).status(),
        ).toBe(invoice.id === own[0]!.id ? 302 : 404)
      }
    } finally {
      await context.close()
    }
  }
  expect(new Set(sellerLines).size).toBe(2)
  expect(new Set(sellerInvoices).size).toBe(2)
  const admin = await browser.newContext({
    baseURL: process.env.E2E_BASE_URL,
    extraHTTPHeaders: {
      'x-forwarded-for': `198.18.${randomInt(256)}.${randomInt(1, 255)}`,
    },
  })
  try {
    const adminPage = await admin.newPage()
    await signIn(adminPage, fixturesFor(info.project.name).adminEmail)
    const response = await adminPage.request.get(
      `/api/admin/orders/${order.id}`,
    )
    expect(response.status()).toBe(200)
    expect(orderDetail.parse(await response.json()).order.lines).toHaveLength(2)
  } finally {
    await admin.close()
  }
})
