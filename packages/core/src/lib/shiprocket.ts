import { createHash, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { parseEnv, secretString } from './config.ts'

/*
 * Shiprocket, the courier aggregator (design doc 6.4, backend spec step 21),
 * through plain fetch. EcoKart holds one Shiprocket account: each seller's
 * address is registered as a pickup location, each parcel becomes a
 * Shiprocket order, Shiprocket assigns the courier and the AWB (the
 * tracking number) by the account's courier rules, schedules the pickup,
 * makes the label, and reports the parcel's progress to our webhook.
 */

export const SHIPROCKET_API_URL = 'https://apiv2.shiprocket.in/v1/external'

export interface ShiprocketConfig {
  /** The API user made in Shiprocket's dashboard (Settings, API). */
  email: string
  password: string
  /** Typed into Shiprocket's webhook settings; it sends it as x-api-key. */
  webhookToken: string
  /** Shiprocket's API, or a stand-in server in tests and local runs. */
  apiUrl: string
}

const blankAsMissing = (value: unknown) => (value === '' ? undefined : value)
const optional = <S extends z.ZodType>(schema: S) =>
  z.preprocess(blankAsMissing, schema.optional())

const isProduction = (env: NodeJS.ProcessEnv) => env.NODE_ENV === 'production'

/**
 * The Shiprocket settings, or null when none is set, which leaves sellers
 * recording parcels sent with their own courier. Setting only some of them
 * stops the program, so a deploy with a missing value never loses courier
 * booking without anyone noticing.
 */
export function loadShiprocketConfig(
  env: NodeJS.ProcessEnv = process.env,
): ShiprocketConfig | null {
  const values = parseEnv(
    z
      .object({
        SHIPROCKET_EMAIL: optional(
          z.email({ error: 'must be the email address of the API user' }),
        ),
        SHIPROCKET_PASSWORD: optional(secretString(env, 8)),
        SHIPROCKET_WEBHOOK_TOKEN: optional(
          secretString(env, 24).regex(
            /^[A-Za-z0-9_-]+$/,
            'must be letters, digits, - and _ only',
          ),
        ),
        SHIPROCKET_API_URL: optional(
          z
            .url({ error: `must be an address like ${SHIPROCKET_API_URL}` })
            .refine(
              (value) => !isProduction(env) || value === SHIPROCKET_API_URL,
              `must be ${SHIPROCKET_API_URL} in production`,
            ),
        ),
      })
      .refine(
        (config) => {
          const set = [
            config.SHIPROCKET_EMAIL,
            config.SHIPROCKET_PASSWORD,
            config.SHIPROCKET_WEBHOOK_TOKEN,
          ].filter((value) => value !== undefined)
          return set.length === 0 || set.length === 3
        },
        {
          path: ['SHIPROCKET_EMAIL'],
          message:
            'SHIPROCKET_EMAIL, SHIPROCKET_PASSWORD, and SHIPROCKET_WEBHOOK_TOKEN must be set together, or none of them',
        },
      ),
    env,
  )
  if (
    !values.SHIPROCKET_EMAIL ||
    !values.SHIPROCKET_PASSWORD ||
    !values.SHIPROCKET_WEBHOOK_TOKEN
  ) {
    return null
  }
  return {
    email: values.SHIPROCKET_EMAIL,
    password: values.SHIPROCKET_PASSWORD,
    webhookToken: values.SHIPROCKET_WEBHOOK_TOKEN,
    apiUrl: (values.SHIPROCKET_API_URL ?? SHIPROCKET_API_URL).replace(
      /\/$/,
      '',
    ),
  }
}

/** A seller's address as a Shiprocket pickup location. */
export interface PickupLocation {
  /** The nickname Shiprocket files it under, unique in the account. */
  name: string
  contactName: string
  email: string
  /** Ten digits, without +91. */
  phone: string
  address: string
  address2: string
  city: string
  /** The state's name, such as Maharashtra. */
  state: string
  pincode: string
}

export interface ShiprocketOrderLine {
  name: string
  sku: string
  units: number
  /** Tax inclusive, in paise. */
  sellingPricePaise: number
  /** The GST rate in basis points, 1800 for 18%. */
  gstRateBps: number
  hsn: string
}

/** One parcel as a Shiprocket order. */
export interface ShiprocketOrderRequest {
  /** Our reference, unique in the account, at most 50 characters. */
  orderId: string
  /** When the buyer placed the order. */
  orderDate: Date
  pickupLocation: string
  customer: {
    name: string
    address: string
    address2: string
    city: string
    state: string
    pincode: string
    email: string
    /** Ten digits, without +91. */
    phone: string
  }
  lines: ShiprocketOrderLine[]
  cashOnDelivery: boolean
  /** The lines at their prices before the coupon. */
  subTotalPaise: number
  /** Delivery charge the buyer paid, carried by this parcel. */
  shippingChargesPaise: number
  /**
   * The coupon's share of this parcel. Shiprocket's total, which the courier
   * collects for cash on delivery, is sub_total + shipping_charges -
   * total_discount.
   */
  totalDiscountPaise: number
  weightGrams: number
  lengthCm: number
  breadthCm: number
  heightCm: number
}

export interface ShiprocketOrder {
  orderId: string
  shipmentId: string
}

export interface ShiprocketAwb {
  awb: string
  courierName: string
}

/** One thing the courier reported, as Shiprocket passes it on. */
export interface CourierScan {
  status: string
  /** Shiprocket's shipment status code, such as 18 for in transit. */
  statusCode: number | null
  location: string | null
  happenedAt: Date | null
}

/** Where a parcel stands, from the tracking API or the webhook. */
export interface CourierReport {
  awb: string
  /** Shiprocket's own status words, upper case, such as IN TRANSIT. */
  status: string
  /** Shiprocket's shipment status code, which is steadier than its words. */
  statusCode: number | null
  happenedAt: Date | null
  courierName: string | null
  scans: CourierScan[]
}

/**
 * Shiprocket answered with an error, or could not be reached. A permanent
 * error (Shiprocket refused what we sent, for example a pincode no courier
 * serves) fails at once; any other is tried again.
 */
export class ShiprocketError extends Error {
  override name = 'ShiprocketError'
  readonly status: number | null
  readonly permanent: boolean
  constructor(
    message: string,
    {
      status = null,
      permanent = false,
    }: { status?: number | null; permanent?: boolean } = {},
  ) {
    super(message)
    this.status = status
    this.permanent = permanent
  }
}

export interface Shiprocket {
  /** Registers a pickup address; one that is already there is fine. */
  addPickupLocation(location: PickupLocation): Promise<void>
  createOrder(order: ShiprocketOrderRequest): Promise<ShiprocketOrder>
  /** Shiprocket picks the courier by the account's rules and assigns an AWB. */
  assignAwb(shipmentId: string): Promise<ShiprocketAwb>
  /** Asks the courier to collect the parcel; one already asked is fine. */
  schedulePickup(shipmentId: string): Promise<void>
  /** Makes the shipping label and returns where Shiprocket stores it. */
  generateLabel(shipmentId: string): Promise<string>
  /** Downloads a label from the address `generateLabel` returned. */
  downloadLabel(url: string): Promise<Buffer>
  /** Cancels a parcel the courier has not collected yet. */
  cancelOrder(orderId: string): Promise<void>
  /** Where a parcel stands now, or null when Shiprocket has no news yet. */
  track(awb: string): Promise<CourierReport | null>
  /** The x-api-key header of a webhook delivery, checked in constant time. */
  webhookTokenIsValid(token: string | null): boolean
}

/** The public tracking page for an AWB. */
export const shiprocketTrackingUrl = (awb: string) =>
  `https://shiprocket.co/tracking/${encodeURIComponent(awb)}`

/** Rupees with two decimals, as Shiprocket's amounts are written. */
const rupees = (paise: number) => Math.round(paise) / 100

const toKg = (grams: number) => Math.round(grams) / 1000

/** "2026-12-19 14:05" in India time, the format Shiprocket's order date takes. */
function indiaDateTime(date: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`
}

/**
 * Shiprocket's times are India time without a zone, written either as
 * 2026-12-19 14:05:09 or as 19 12 2026 14:05:09; null when unreadable.
 */
export function parseIndiaTime(value: unknown): Date | null {
  if (typeof value !== 'string') return null
  const iso = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(
    value.trim(),
  )
  const dayFirst =
    /^(\d{2})[ -/](\d{2})[ -/](\d{4})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(
      value.trim(),
    )
  const [year, month, day, hour, minute, second] = iso
    ? [iso[1], iso[2], iso[3], iso[4], iso[5], iso[6]]
    : dayFirst
      ? [
          dayFirst[3],
          dayFirst[2],
          dayFirst[1],
          dayFirst[4],
          dayFirst[5],
          dayFirst[6],
        ]
      : []
  if (!year) return null
  const date = new Date(
    `${year}-${month}-${day}T${hour}:${minute}:${second ?? '00'}+05:30`,
  )
  return Number.isNaN(date.getTime()) ? null : date
}

/*
 * Shiprocket's shipment status codes (its API reference, "Shipment status
 * codes"), used by the webhook's shipment_status_id, by tracking answers,
 * and by each scan's sr-status. Its words change case from one answer to
 * the next, so the code decides, and the words only stand in when a code
 * is missing.
 */
const CODES_OF_WORDS: Readonly<Record<string, number>> = {
  'AWB ASSIGNED': 1,
  'LABEL GENERATED': 2,
  'PICKUP SCHEDULED': 3,
  'PICKUP GENERATED': 3,
  'PICKUP QUEUED': 4,
  'MANIFEST GENERATED': 5,
  SHIPPED: 6,
  DELIVERED: 7,
  CANCELED: 8,
  CANCELLED: 8,
  'RTO INITIATED': 9,
  'RTO DELIVERED': 10,
  PENDING: 11,
  LOST: 12,
  'PICKUP ERROR': 13,
  'RTO ACKNOWLEDGED': 14,
  'PICKUP RESCHEDULED': 15,
  'OUT FOR DELIVERY': 17,
  'IN TRANSIT': 18,
  'OUT FOR PICKUP': 19,
  'PICKUP EXCEPTION': 20,
  UNDELIVERED: 21,
  DELAYED: 22,
  'PARTIAL DELIVERED': 23,
  DESTROYED: 24,
  DAMAGED: 25,
  'PICKUP BOOKED': 27,
  'PICKED UP': 42,
  'DISPOSED OFF': 44,
  'CANCELLED BEFORE DISPATCHED': 45,
  'RTO IN TRANSIT': 46,
  'SHIPMENT BOOKED': 52,
  UNTRACEABLE: 76,
}

/**
 * What a courier report means for the parcel: still waiting for the courier
 * to collect it (so the booking can be cancelled), on its way, delivered,
 * back with the seller, cancelled, or a problem an administrator must look
 * at (lost, damaged, destroyed, only partly delivered).
 */
export type CourierOutcome =
  | 'awaiting_pickup'
  | 'in_transit'
  | 'delivered'
  | 'returned'
  | 'cancelled'
  | 'problem'

const AWAITING_PICKUP = new Set([1, 2, 3, 4, 5, 11, 13, 15, 20, 27, 52])
const PROBLEMS = new Set([12, 23, 24, 25, 44, 76])

export function courierOutcome(report: {
  status: string
  statusCode: number | null
}): CourierOutcome {
  const code = report.statusCode ?? CODES_OF_WORDS[report.status] ?? null
  if (code === 7) return 'delivered'
  // RTO delivered, then acknowledged by the seller.
  if (code === 10 || code === 14) return 'returned'
  if (code === 8 || code === 45) return 'cancelled'
  if (code !== null && PROBLEMS.has(code)) return 'problem'
  if (code !== null && AWAITING_PICKUP.has(code)) return 'awaiting_pickup'
  return 'in_transit'
}

/**
 * The two reports the buyer is emailed about, as on other marketplaces: out
 * for delivery (17), and a delivery that failed and will be tried again
 * (21, undelivered). Null for every other report.
 */
export function buyerMilestone(report: {
  status: string
  statusCode: number | null
}): 'out_for_delivery' | 'delivery_attempted' | null {
  const code = report.statusCode ?? CODES_OF_WORDS[report.status] ?? null
  return code === 17
    ? 'out_for_delivery'
    : code === 21
      ? 'delivery_attempted'
      : null
}

/**
 * The courier has collected the parcel: any report after the pickup, but
 * not "out for pickup" (19), when the courier is still on the way to it.
 */
export function courierHasCollected(report: {
  status: string
  statusCode: number | null
}): boolean {
  const code = report.statusCode ?? CODES_OF_WORDS[report.status] ?? null
  const outcome = courierOutcome(report)
  return code !== 19 && outcome !== 'awaiting_pickup' && outcome !== 'cancelled'
}

/** Shiprocket's code for status words, when it sent words alone. */
export const statusCodeOfWords = (status: string): number | null =>
  CODES_OF_WORDS[status] ?? null

const statusWords = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== ''
    ? value
        .trim()
        .replaceAll(/[\s_]+/g, ' ')
        .toUpperCase()
    : null

const statusNumber = (value: unknown): number | null => {
  const number = typeof value === 'string' ? Number(value) : value
  return typeof number === 'number' && Number.isInteger(number) ? number : null
}

const scanShape = z
  .object({
    date: z.unknown().optional(),
    activity: z.unknown().optional(),
    location: z.unknown().optional(),
    'sr-status': z.unknown().optional(),
    'sr-status-label': z.unknown().optional(),
  })
  .loose()

/** The scans of a webhook delivery or tracking answer, oldest first. */
function readScans(value: unknown): CourierScan[] {
  const parsed = z.array(scanShape).safeParse(value)
  if (!parsed.success) return []
  return parsed.data
    .flatMap((scan): CourierScan[] => {
      const status =
        statusWords(scan['sr-status-label']) ?? statusWords(scan.activity)
      if (!status || status === 'NA') return []
      return [
        {
          status,
          statusCode:
            statusNumber(scan['sr-status']) ?? statusCodeOfWords(status),
          location:
            typeof scan.location === 'string' && scan.location.trim()
              ? scan.location.trim().slice(0, 200)
              : null,
          happenedAt: parseIndiaTime(scan.date),
        },
      ]
    })
    .toSorted(
      (a, b) => (a.happenedAt?.getTime() ?? 0) - (b.happenedAt?.getTime() ?? 0),
    )
}

const webhookShape = z
  .object({
    awb: z.union([z.string(), z.number()]),
    courier_name: z.unknown().optional(),
    current_status: z.unknown().optional(),
    shipment_status: z.unknown().optional(),
    shipment_status_id: z.unknown().optional(),
    current_timestamp: z.unknown().optional(),
    scans: z.unknown().optional(),
  })
  .loose()

/**
 * A tracking webhook delivery as a report, or null when it is not one (for
 * example the test delivery Shiprocket sends when the webhook is saved).
 */
export function readCourierWebhook(body: unknown): CourierReport | null {
  const parsed = webhookShape.safeParse(body)
  if (!parsed.success) return null
  const delivery = parsed.data
  const awb = String(delivery.awb).trim()
  const status =
    statusWords(delivery.shipment_status) ??
    statusWords(delivery.current_status)
  if (!awb || !status) return null
  return {
    awb,
    status,
    // current_status_id counts in Shiprocket's other list, the order
    // status codes, so it is never read as a shipment code.
    statusCode:
      statusNumber(delivery.shipment_status_id) ?? statusCodeOfWords(status),
    happenedAt: parseIndiaTime(delivery.current_timestamp),
    courierName:
      typeof delivery.courier_name === 'string' && delivery.courier_name.trim()
        ? delivery.courier_name.trim()
        : null,
    scans: readScans(delivery.scans),
  }
}

/** Each call gives up after this long, so a slow Shiprocket never hangs. */
const TIMEOUT_MS = 15_000
/** Shiprocket's tokens last 10 days; a new one is taken a day before. */
const TOKEN_LIFETIME_MS = 9 * 24 * 60 * 60 * 1000

const loginShape = z.object({ token: z.string().min(1) }).loose()
const createdShape = z
  .object({
    order_id: z.union([z.number(), z.string()]),
    shipment_id: z.union([z.number(), z.string()]),
  })
  .loose()
const awbShape = z
  .object({
    awb_assign_status: z.number().optional(),
    response: z
      .object({
        data: z
          .object({
            awb_code: z.union([z.string(), z.number()]).optional(),
            courier_name: z.string().optional(),
            awb_assign_error: z.string().optional(),
          })
          .loose(),
      })
      .loose()
      .optional(),
    message: z.string().optional(),
  })
  .loose()
const labelShape = z
  .object({
    label_created: z.number().optional(),
    label_url: z.string().optional(),
    response: z.unknown().optional(),
  })
  .loose()
const trackingShape = z
  .object({
    tracking_data: z
      .object({
        track_status: z.number().optional(),
        shipment_status: z.unknown().optional(),
        shipment_track: z
          .array(
            z
              .object({
                current_status: z.unknown().optional(),
                courier_name: z.unknown().optional(),
              })
              .loose(),
          )
          .optional(),
        shipment_track_activities: z.unknown().optional(),
        error: z.string().optional(),
      })
      .loose(),
  })
  .loose()

/** The most useful words in an error answer from Shiprocket. */
function errorMessage(body: unknown, status: number): string {
  const parsed = z
    .object({
      message: z.unknown().optional(),
      errors: z.record(z.string(), z.unknown()).optional(),
    })
    .loose()
    .safeParse(body)
  if (parsed.success) {
    const details = Object.values(parsed.data.errors ?? {})
      .flat()
      .filter((value): value is string => typeof value === 'string')
    if (details.length > 0) return details.join('; ')
    if (typeof parsed.data.message === 'string' && parsed.data.message.trim()) {
      return parsed.data.message.trim()
    }
  }
  return `Shiprocket answered ${status}`
}

/** Shiprocket refused what we sent; trying again would not help. */
const isPermanent = (status: number) =>
  status === 400 || status === 404 || status === 409 || status === 422

/** Ten digits for Shiprocket from an Indian number in E.164. */
export function shiprocketPhone(e164: string): string | null {
  const match = /^\+91([6-9]\d{9})$/.exec(e164)
  return match ? match[1]! : null
}

/**
 * Compares in constant time, so the answer time reveals nothing. Hashing
 * first gives both sides the same length, which timingSafeEqual needs.
 */
function sameSecret(expected: string, given: string): boolean {
  return timingSafeEqual(
    createHash('sha256').update(expected).digest(),
    createHash('sha256').update(given).digest(),
  )
}

export function createShiprocket(
  config: ShiprocketConfig,
  fetchImpl: typeof fetch = fetch,
): Shiprocket {
  let session: { token: string; until: number } | null = null
  let signingIn: Promise<string> | null = null

  async function send(
    path: string,
    init: { method: 'GET' | 'POST'; body?: unknown; token?: string },
  ): Promise<{ status: number; body: unknown }> {
    let response: Response
    try {
      response = await fetchImpl(`${config.apiUrl}${path}`, {
        method: init.method,
        headers: {
          'content-type': 'application/json',
          ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (error) {
      throw new ShiprocketError(
        `Shiprocket could not be reached: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    const body: unknown = await response.json().catch(() => null)
    return { status: response.status, body }
  }

  async function signIn(): Promise<string> {
    const answer = await send('/auth/login', {
      method: 'POST',
      body: { email: config.email, password: config.password },
    })
    const parsed = loginShape.safeParse(answer.body)
    if (answer.status !== 200 || !parsed.success) {
      // A wrong password is a setting to fix, so it is retried, not final.
      throw new ShiprocketError(
        `EcoKart could not sign in to Shiprocket: ${errorMessage(answer.body, answer.status)}`,
        { status: answer.status },
      )
    }
    session = {
      token: parsed.data.token,
      until: Date.now() + TOKEN_LIFETIME_MS,
    }
    return parsed.data.token
  }

  async function token(fresh = false): Promise<string> {
    if (!fresh && session && session.until > Date.now()) return session.token
    // Calls made while signing in share the one sign-in.
    signingIn ??= signIn().finally(() => {
      signingIn = null
    })
    return signingIn
  }

  /** Calls the API, signing in again once if the token has expired. */
  async function call(
    path: string,
    init: { method: 'GET' | 'POST'; body?: unknown } = { method: 'GET' },
  ): Promise<unknown> {
    let answer = await send(path, { ...init, token: await token() })
    if (answer.status === 401) {
      session = null
      answer = await send(path, { ...init, token: await token(true) })
    }
    if (answer.status < 200 || answer.status >= 300) {
      throw new ShiprocketError(errorMessage(answer.body, answer.status), {
        status: answer.status,
        permanent: isPermanent(answer.status),
      })
    }
    return answer.body
  }

  return {
    async addPickupLocation(location) {
      try {
        await call('/settings/company/addpickup', {
          method: 'POST',
          body: {
            pickup_location: location.name,
            name: location.contactName,
            email: location.email,
            phone: Number(location.phone),
            address: location.address,
            address_2: location.address2,
            city: location.city,
            state: location.state,
            country: 'India',
            pin_code: Number(location.pincode),
          },
        })
      } catch (error) {
        // Registered by an earlier attempt whose answer was lost.
        if (
          error instanceof ShiprocketError &&
          error.permanent &&
          /already exists/i.test(error.message)
        ) {
          return
        }
        throw error
      }
    },

    async createOrder(order) {
      const created = createdShape.safeParse(
        await call('/orders/create/adhoc', {
          method: 'POST',
          body: {
            order_id: order.orderId,
            order_date: indiaDateTime(order.orderDate),
            pickup_location: order.pickupLocation,
            billing_customer_name: order.customer.name,
            billing_last_name: '',
            billing_address: order.customer.address,
            billing_address_2: order.customer.address2,
            billing_city: order.customer.city,
            billing_pincode: Number(order.customer.pincode),
            billing_state: order.customer.state,
            billing_country: 'India',
            billing_email: order.customer.email,
            billing_phone: Number(order.customer.phone),
            shipping_is_billing: true,
            // The coupon goes in total_discount once, not again per line.
            order_items: order.lines.map((line) => ({
              name: line.name,
              sku: line.sku,
              units: line.units,
              selling_price: rupees(line.sellingPricePaise),
              discount: 0,
              tax: line.gstRateBps / 100,
              // Shiprocket reads it as a number, which would drop the
              // leading zero of a code such as 0401, so those are left out.
              ...(/^[1-9]\d+$/.test(line.hsn) ? { hsn: Number(line.hsn) } : {}),
            })),
            payment_method: order.cashOnDelivery ? 'COD' : 'Prepaid',
            shipping_charges: rupees(order.shippingChargesPaise),
            giftwrap_charges: 0,
            transaction_charges: 0,
            total_discount: rupees(order.totalDiscountPaise),
            sub_total: rupees(order.subTotalPaise),
            length: order.lengthCm,
            breadth: order.breadthCm,
            height: order.heightCm,
            weight: toKg(order.weightGrams),
          },
        }),
      )
      if (!created.success) {
        throw new ShiprocketError(
          'Shiprocket did not say which order it created',
        )
      }
      return {
        orderId: String(created.data.order_id),
        shipmentId: String(created.data.shipment_id),
      }
    },

    async assignAwb(shipmentId) {
      const answer = awbShape.safeParse(
        await call('/courier/assign/awb', {
          method: 'POST',
          body: { shipment_id: shipmentId },
        }),
      )
      const data = answer.success ? answer.data.response?.data : undefined
      const awb =
        data?.awb_code === undefined ? '' : String(data.awb_code).trim()
      if (!answer.success || answer.data.awb_assign_status !== 1 || !awb) {
        // Shiprocket says why no courier took it, for example a pincode no
        // courier serves or too little money in the wallet.
        throw new ShiprocketError(
          data?.awb_assign_error ??
            (answer.success ? answer.data.message : undefined) ??
            'Shiprocket could not assign a courier to this parcel',
          { permanent: true },
        )
      }
      return { awb, courierName: data?.courier_name?.trim() || 'Courier' }
    },

    async schedulePickup(shipmentId) {
      try {
        await call('/courier/generate/pickup', {
          method: 'POST',
          body: { shipment_id: [shipmentId] },
        })
      } catch (error) {
        // Asked for by an earlier attempt whose answer was lost.
        if (
          error instanceof ShiprocketError &&
          error.permanent &&
          /already|queue/i.test(error.message)
        ) {
          return
        }
        throw error
      }
    },

    async generateLabel(shipmentId) {
      const answer = labelShape.safeParse(
        await call('/courier/generate/label', {
          method: 'POST',
          body: { shipment_id: [shipmentId] },
        }),
      )
      const url = answer.success ? answer.data.label_url : undefined
      if (!url || !/^https?:\/\//.test(url)) {
        throw new ShiprocketError('Shiprocket did not make the shipping label')
      }
      return url
    },

    async downloadLabel(url) {
      // Shiprocket keeps labels on its own HTTPS storage; a stand-in server
      // serves them from its own address.
      if (
        !url.startsWith('https://') &&
        new URL(url).origin !== new URL(config.apiUrl).origin
      ) {
        throw new ShiprocketError(
          'Shiprocket gave a label address EcoKart does not download from',
          { permanent: true },
        )
      }
      let response: Response
      try {
        response = await fetchImpl(url, {
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch (error) {
        throw new ShiprocketError(
          `The shipping label could not be downloaded: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      if (!response.ok) {
        throw new ShiprocketError(
          `The shipping label could not be downloaded: ${response.status}`,
        )
      }
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
        throw new ShiprocketError('The shipping label is not a PDF')
      }
      return bytes
    },

    async cancelOrder(orderId) {
      // Answers 204 with no body when it worked.
      await call('/orders/cancel', {
        method: 'POST',
        body: { ids: [Number(orderId)] },
      })
    },

    async track(awb) {
      const answer = trackingShape.safeParse(
        await call(`/courier/track/awb/${encodeURIComponent(awb)}`),
      )
      if (!answer.success) return null
      const data = answer.data.tracking_data
      const latest = data.shipment_track?.[0]
      const scans = readScans(data.shipment_track_activities)
      const lastScan = scans.at(-1)
      const status =
        statusWords(latest?.current_status) ?? lastScan?.status ?? null
      if (!status || data.track_status === 0) return null
      return {
        awb,
        status,
        statusCode:
          statusNumber(data.shipment_status) ??
          statusCodeOfWords(status) ??
          lastScan?.statusCode ??
          null,
        happenedAt: lastScan?.happenedAt ?? null,
        courierName:
          typeof latest?.courier_name === 'string' ? latest.courier_name : null,
        scans,
      }
    },

    webhookTokenIsValid(given) {
      return given !== null && sameSecret(config.webhookToken, given)
    },
  }
}
