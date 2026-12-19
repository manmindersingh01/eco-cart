import { randomBytes, randomInt } from 'node:crypto'
import { createServer } from 'node:http'
import { text } from 'node:stream/consumers'
import type { ShiprocketConfig } from '../lib/shiprocket.ts'
import { testPdf } from './files.ts'

/*
 * A stand-in for Shiprocket's API on a local port, for tests and local runs
 * (backend spec step 21). Shiprocket has no test environment: every call
 * with real credentials books real couriers. It answers the calls EcoKart
 * makes, checks the rules Shiprocket's reference documents (field types,
 * lengths, unique order ids, existing pickup nicknames), and plays the
 * courier: moving a parcel along and producing the webhook delivery
 * Shiprocket would send.
 */

export interface FakeShiprocketOrder {
  /** Shiprocket's own order id. */
  id: number
  shipmentId: number
  /** What EcoKart sent as order_id. */
  channelOrderId: string
  body: Record<string, unknown>
  /** What the courier collects: sub_total + shipping_charges - total_discount for COD. */
  collectRupees: number
  awb: string | null
  courierName: string | null
  pickupScheduled: boolean
  cancelled: boolean
  /** The latest shipment status code, and every scan so far. */
  statusCode: number
  scans: { date: string; status: string; code: number }[]
}

export interface FakeShiprocket {
  config: ShiprocketConfig
  pickupLocations: Map<string, Record<string, unknown>>
  orders: Map<number, FakeShiprocketOrder>
  /** How many times EcoKart signed in. */
  logins(): number
  /** The order with this AWB, or undefined. */
  orderOfAwb(awb: string): FakeShiprocketOrder | undefined
  /** Makes the next call to `path` answer `status` with `message`. */
  failNext(path: string, status: number, message?: string): void
  /** Makes the next AWB assignment fail the way Shiprocket reports it. */
  refuseNextAwb(message: string): void
  /** Ends every token, as if ten days had passed. */
  expireTokens(): void
  /**
   * The courier reports a new status for the parcel with this AWB, for
   * example 42 picked up, 18 in transit, 7 delivered, 10 RTO delivered.
   * Returns the webhook delivery Shiprocket would send, with its token.
   */
  move(
    awb: string,
    code: number,
    options?: { at?: Date },
  ): { rawBody: string; token: string }
  close(): Promise<void>
}

const STATUS_WORDS: Record<number, string> = {
  1: 'AWB ASSIGNED',
  3: 'PICKUP SCHEDULED',
  6: 'SHIPPED',
  7: 'DELIVERED',
  8: 'CANCELED',
  9: 'RTO INITIATED',
  10: 'RTO DELIVERED',
  12: 'LOST',
  17: 'OUT FOR DELIVERY',
  18: 'IN TRANSIT',
  19: 'OUT FOR PICKUP',
  21: 'UNDELIVERED',
  25: 'DAMAGED',
  42: 'PICKED UP',
  46: 'RTO IN TRANSIT',
}

/** 2026-12-19 14:05:09 in India time, as Shiprocket writes times. */
function indiaTime(date: Date): string {
  const india = new Date(date.getTime() + 330 * 60_000)
  return india.toISOString().slice(0, 19).replace('T', ' ')
}

/** 19 12 2026 14:05:09, the webhook's own format for the latest time. */
const webhookTime = (date: Date) => {
  const [day, time] = indiaTime(date).split(' ')
  const [y, m, d] = day!.split('-')
  return `${d} ${m} ${y} ${time}`
}

const firstOf = (value: unknown): unknown =>
  Array.isArray(value) ? value[0] : value

/** A JSON object's fields, or none for anything else. */
const fieldsOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {}

const isInteger = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value)
const isText = (value: unknown) =>
  typeof value === 'string' && value.trim() !== ''

/**
 * Starts the stand-in with new credentials on a free port, or, for a local
 * run (`pnpm demo:flow`), with the settings and the port a running web app
 * and worker were given.
 */
export async function startFakeShiprocket(
  fixed: {
    email: string
    password: string
    webhookToken: string
    port: number
  } | null = null,
): Promise<FakeShiprocket> {
  const email =
    fixed?.email ?? `api-${randomBytes(4).toString('hex')}@ecokart.test`
  const password = fixed?.password ?? `test-${randomBytes(8).toString('hex')}`
  const webhookToken =
    fixed?.webhookToken ??
    `test-webhook-token-${randomBytes(12).toString('hex')}`
  const tokens = new Set<string>()
  const pickupLocations = new Map<string, Record<string, unknown>>()
  const orders = new Map<number, FakeShiprocketOrder>()
  const failures = new Map<string, { status: number; message: string }>()
  let awbRefusal: string | null = null
  let loginCount = 0
  let nextId = 100_000 + randomInt(800_000)
  let origin = ''

  const orderOfShipment = (shipmentId: unknown) =>
    [...orders.values()].find(
      (order) => order.shipmentId === Number(shipmentId),
    )

  const server = createServer(async (request, response) => {
    const answer = (status: number, body?: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(body === undefined ? '' : JSON.stringify(body))
    }
    const invalid = (errors: Record<string, string[]>) =>
      answer(422, { message: 'Oops! Invalid Data.', errors, status_code: 422 })
    const url = new URL(request.url ?? '/', 'http://localhost')
    const path = url.pathname

    if (request.method === 'GET' && /^\/labels\/\d+\.pdf$/.test(path)) {
      response.writeHead(200, { 'content-type': 'application/pdf' })
      response.end(testPdf())
      return
    }
    const failure = failures.get(path)
    if (failure) {
      failures.delete(path)
      return answer(failure.status, {
        message: failure.message,
        status_code: failure.status,
      })
    }
    const raw = request.method === 'POST' ? await text(request) : ''
    let body: Record<string, unknown> = {}
    try {
      body = raw ? fieldsOf(JSON.parse(raw)) : {}
    } catch {
      return answer(500, {
        message: 'Invalid argument supplied for foreach()',
        status_code: 500,
      })
    }

    if (request.method === 'POST' && path === '/auth/login') {
      if (body.email !== email || body.password !== password) {
        return answer(400, {
          message: 'Invalid email and password combination',
          status_code: 400,
        })
      }
      loginCount += 1
      const token = randomBytes(24).toString('hex')
      tokens.add(token)
      return answer(200, {
        id: 1,
        email,
        first_name: 'API',
        last_name: 'User',
        company_id: 1,
        token,
      })
    }
    const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')
    if (!bearer || !tokens.has(bearer[1]!)) {
      return answer(401, { message: 'Token has expired', status_code: 401 })
    }

    if (request.method === 'POST' && path === '/settings/company/addpickup') {
      const errors: Record<string, string[]> = {}
      const name = body.pickup_location
      if (
        !isText(name) ||
        String(name).length > 36 ||
        !/^[A-Za-z0-9 ]+$/.test(String(name))
      ) {
        errors.pickup_location = [
          'The pickup location may have at most 36 letters, digits, and spaces.',
        ]
      } else if (pickupLocations.has(String(name))) {
        errors.pickup_location = ['Address nick name already exists']
      }
      for (const field of ['name', 'email', 'city', 'state', 'country']) {
        if (!isText(body[field]))
          errors[field] = [`The ${field} field is required.`]
      }
      if (!isInteger(body.phone) || !/^[6-9]\d{9}$/.test(String(body.phone))) {
        errors.phone = ['Not a valid mobile number']
      }
      if (
        !isText(body.address) ||
        String(body.address).length < 10 ||
        String(body.address).length > 80
      ) {
        errors.address = ['The address must be 10 to 80 characters.']
      }
      if (
        !isInteger(body.pin_code) ||
        !/^[1-9]\d{5}$/.test(String(body.pin_code))
      ) {
        errors.pin_code = ['The pin code must be 6 digits.']
      }
      if (Object.keys(errors).length > 0) return invalid(errors)
      nextId += 1
      pickupLocations.set(String(name), body)
      return answer(200, {
        success: true,
        address: {
          ...body,
          pickup_code: name,
          phone_verified: 0,
          status: 1,
          id: nextId,
        },
        pickup_id: nextId,
        company_name: 'EcoKart test',
        full_name: 'API',
      })
    }

    if (request.method === 'POST' && path === '/orders/create/adhoc') {
      const errors: Record<string, string[]> = {}
      const channelOrderId = body.order_id
      if (!isText(channelOrderId) || String(channelOrderId).length > 50) {
        errors.order_id = ['The order id field is required.']
      } else if (
        [...orders.values()].some(
          (order) => order.channelOrderId === channelOrderId,
        )
      ) {
        errors.order_id = ['Order Id already exists']
      }
      if (
        !isText(body.order_date) ||
        !/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(String(body.order_date))
      ) {
        errors.order_date = ['The order date is not a valid date.']
      }
      if (!pickupLocations.has(String(body.pickup_location))) {
        errors.pickup_location = ['Wrong Pickup location entered.']
      }
      for (const field of [
        'billing_customer_name',
        'billing_address',
        'billing_city',
        'billing_state',
        'billing_country',
        'billing_email',
      ]) {
        if (!isText(body[field]))
          errors[field] = [
            `The ${field.replaceAll('_', ' ')} field is required.`,
          ]
      }
      if (
        typeof body.billing_city === 'string' &&
        body.billing_city.length > 30
      ) {
        errors.billing_city = [
          'The billing city may not be greater than 30 characters.',
        ]
      }
      if (
        !isInteger(body.billing_phone) ||
        !/^[6-9]\d{9}$/.test(String(body.billing_phone))
      ) {
        errors.billing_phone = ['Phone number is in invalid format']
      }
      if (
        !isInteger(body.billing_pincode) ||
        !/^[1-9]\d{5}$/.test(String(body.billing_pincode))
      ) {
        errors.billing_pincode = ['The billing pincode must be 6 digits.']
      }
      if (body.shipping_is_billing !== true) {
        errors.shipping_is_billing = [
          'The fake Shiprocket only takes shipping_is_billing: true.',
        ]
      }
      if (body.payment_method !== 'COD' && body.payment_method !== 'Prepaid') {
        errors.payment_method = ['The selected payment method is invalid.']
      }
      for (const field of ['length', 'breadth', 'height']) {
        const size = body[field]
        if (typeof size !== 'number' || size <= 0.5) {
          errors[field] = [`The ${field} must be greater than 0.5.`]
        }
      }
      if (typeof body.weight !== 'number' || body.weight <= 0) {
        errors.weight = ['The weight must be greater than 0.']
      }
      const items = Array.isArray(body.order_items) ? body.order_items : []
      if (
        items.length === 0 ||
        !items.every(
          (item: Record<string, unknown>) =>
            isText(item.name) &&
            isText(item.sku) &&
            isInteger(item.units) &&
            typeof item.selling_price === 'number',
        )
      ) {
        errors.order_items = [
          'Each order item needs a name, sku, units, and selling price.',
        ]
      }
      const money = (field: string) => {
        const amount = body[field]
        return typeof amount === 'number' ? amount : 0
      }
      if (typeof body.sub_total !== 'number')
        errors.sub_total = ['The sub total field is required.']
      if (Object.keys(errors).length > 0) return invalid(errors)
      nextId += 2
      const order: FakeShiprocketOrder = {
        id: nextId,
        shipmentId: nextId + 1,
        channelOrderId: String(channelOrderId),
        body,
        collectRupees:
          body.payment_method === 'COD'
            ? Math.round(
                (money('sub_total') +
                  money('shipping_charges') -
                  money('total_discount')) *
                  100,
              ) / 100
            : 0,
        awb: null,
        courierName: null,
        pickupScheduled: false,
        cancelled: false,
        statusCode: 0,
        scans: [],
      }
      orders.set(order.id, order)
      return answer(200, {
        order_id: order.id,
        shipment_id: order.shipmentId,
        status: 'NEW',
        status_code: 1,
        onboarding_completed_now: 0,
        awb_code: null,
        courier_company_id: null,
        courier_name: null,
      })
    }

    if (request.method === 'POST' && path === '/courier/assign/awb') {
      const order = orderOfShipment(body.shipment_id)
      if (!order)
        return answer(400, { message: 'Invalid shipment id', status_code: 400 })
      if (awbRefusal !== null) {
        const message = awbRefusal
        awbRefusal = null
        return answer(200, {
          awb_assign_status: 0,
          response: { data: { awb_assign_error: message } },
        })
      }
      if (order.cancelled)
        return answer(400, {
          message: 'Shipment is cancelled',
          status_code: 400,
        })
      order.awb ??= String(19_000_000_000_000 + randomInt(1_000_000_000))
      order.courierName ??= 'Delhivery Surface'
      order.statusCode = 1
      order.scans.push({
        date: indiaTime(new Date()),
        status: 'AWB ASSIGNED',
        code: 1,
      })
      return answer(200, {
        awb_assign_status: 1,
        response: {
          data: {
            courier_company_id: 43,
            awb_code: order.awb,
            cod: order.body.payment_method === 'COD' ? 1 : 0,
            order_id: order.id,
            shipment_id: order.shipmentId,
            awb_code_status: 1,
            assigned_date_time: {
              date: indiaTime(new Date()),
              timezone_type: 3,
              timezone: 'Asia/Kolkata',
            },
            applied_weight: order.body.weight,
            courier_name: order.courierName,
          },
        },
      })
    }

    if (request.method === 'POST' && path === '/courier/generate/pickup') {
      const order = orderOfShipment(firstOf(body.shipment_id))
      if (!order || !order.awb)
        return answer(400, { message: 'Invalid shipment id', status_code: 400 })
      if (order.pickupScheduled)
        return answer(400, {
          message: 'Already in Pickup Queue.',
          status_code: 400,
        })
      order.pickupScheduled = true
      order.statusCode = 3
      order.scans.push({
        date: indiaTime(new Date()),
        status: 'PICKUP SCHEDULED',
        code: 3,
      })
      return answer(200, {
        pickup_status: 1,
        response: {
          pickup_scheduled_date: indiaTime(
            new Date(Date.now() + 24 * 60 * 60 * 1000),
          ),
          pickup_token_number: `Reference No: ${order.id}`,
          status: 3,
          data: `Pickup is confirmed by ${order.courierName} For AWB :- ${order.awb}`,
        },
      })
    }

    if (request.method === 'POST' && path === '/courier/generate/label') {
      if (!Array.isArray(body.shipment_id)) {
        return invalid({ shipment_id: ['The shipment id must be an array.'] })
      }
      const order = orderOfShipment(body.shipment_id[0])
      if (!order || !order.awb) {
        return answer(200, {
          label_created: 0,
          not_created: [],
          response: 'No valid shipment ids to print label',
        })
      }
      return answer(200, {
        label_created: 1,
        label_url: `${origin}/labels/${order.shipmentId}.pdf`,
        response: 'Label has been created and uploaded successfully!',
        not_created: [],
      })
    }

    if (request.method === 'POST' && path === '/orders/cancel') {
      const ids = Array.isArray(body.ids) ? body.ids : null
      if (!ids || ids.length === 0) {
        return invalid({ ids: ['The ids field is required.'] })
      }
      const found = ids.map((id) => orders.get(Number(id)))
      if (found.some((order) => !order)) {
        return answer(500, {
          message: 'Trying to get property of non-object',
          status_code: 500,
        })
      }
      if (
        found.some(
          (order) =>
            order!.statusCode !== 0 && ![1, 3].includes(order!.statusCode),
        )
      ) {
        return answer(400, {
          message: 'Order cannot be cancelled as it has already been picked up',
          status_code: 400,
        })
      }
      for (const order of found) {
        order!.cancelled = true
        order!.statusCode = 8
      }
      return answer(204)
    }

    const track = /^\/courier\/track\/awb\/(\w+)$/.exec(path)
    if (request.method === 'GET' && track) {
      const order = [...orders.values()].find((each) => each.awb === track[1])
      if (!order || order.scans.length === 0) {
        return answer(200, {
          tracking_data: {
            track_status: 0,
            error:
              'Aahh! There is no activities found in our DB. Please have some patience it will be updated soon.',
          },
        })
      }
      const latest = order.scans.at(-1)!
      return answer(200, {
        tracking_data: {
          track_status: 1,
          shipment_status: order.statusCode,
          shipment_track: [
            {
              awb_code: order.awb,
              shipment_id: order.shipmentId,
              order_id: order.id,
              current_status: latest.status
                .toLowerCase()
                .replace(/\b\w/g, (c) => c.toUpperCase()),
              courier_name: order.courierName,
            },
          ],
          shipment_track_activities: order.scans.toReversed().map((scan) => ({
            date: scan.date,
            status: 'X-SCAN',
            activity: scan.status,
            location: 'Mumbai Hub (Maharashtra)',
            'sr-status': String(scan.code),
            'sr-status-label': scan.status,
          })),
          track_url: `https://shiprocket.co/tracking/${order.awb}`,
        },
      })
    }

    return answer(404, { message: '404 Not Found', status_code: 404 })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(fixed?.port ?? 0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('The fake Shiprocket is not listening on a port')
  }
  origin = `http://127.0.0.1:${address.port}`

  return {
    config: { email, password, webhookToken, apiUrl: origin },
    pickupLocations,
    orders,
    logins: () => loginCount,
    orderOfAwb: (awb) =>
      [...orders.values()].find((order) => order.awb === awb),
    failNext(path, status, message = 'The fake Shiprocket was told to fail') {
      failures.set(path, { status, message })
    },
    refuseNextAwb(message) {
      awbRefusal = message
    },
    expireTokens() {
      tokens.clear()
    },
    move(awb, code, options = {}) {
      const order = [...orders.values()].find((each) => each.awb === awb)
      if (!order) throw new Error(`The fake Shiprocket has no parcel ${awb}`)
      const at = options.at ?? new Date()
      const words = STATUS_WORDS[code] ?? `STATUS ${code}`
      order.statusCode = code
      order.scans.push({ date: indiaTime(at), status: words, code })
      const rawBody = JSON.stringify({
        awb: order.awb,
        courier_name: order.courierName,
        current_status: words,
        // Counted in Shiprocket's other list, the order status codes, which
        // differ from the shipment codes; never a stand-in for them.
        current_status_id: code + 2,
        shipment_status: words,
        shipment_status_id: code,
        current_timestamp: webhookTime(at),
        order_id: `${order.id}_${order.shipmentId}`,
        sr_order_id: order.id,
        awb_assigned_date: order.scans[0]?.date ?? indiaTime(at),
        pickup_scheduled_date: indiaTime(at),
        etd: indiaTime(new Date(at.getTime() + 3 * 24 * 60 * 60 * 1000)),
        scans: order.scans.map((scan) => ({
          date: scan.date,
          status: 'X-SCAN',
          activity: scan.status,
          location: 'Mumbai Hub (Maharashtra)',
          'sr-status': String(scan.code),
          'sr-status-label': scan.status,
        })),
        is_return: 0,
        channel_id: 1,
        pod_status: 'OTP Based Delivery',
        pod: 'Not Available',
      })
      return { rawBody, token: webhookToken }
    },
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((closed) => (closed ? reject(closed) : resolve())),
      ),
  }
}
