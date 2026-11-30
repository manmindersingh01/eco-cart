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
    data: notification.rawBody,
    headers: {
      'content-type': 'application/json',
      'x-razorpay-signature': notification.signature,
      'x-razorpay-event-id': notification.eventId,
    },
  }
  const received = await page.request.post('/api/webhooks/razorpay', delivery)
  expect(received.status()).toBe(200)
  expect(await received.json()).toEqual({ outcome: 'already_confirmed' })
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
