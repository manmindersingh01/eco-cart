import { createHash } from 'node:crypto'
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  notInArray,
  or,
  sql,
} from 'drizzle-orm'
import { z } from 'zod'
import type { Database, Transaction } from '../../db/client.ts'
import { withContext, type RequestContext } from '../../db/context.ts'
import {
  courierPickupLocations,
  orderItems,
  orders,
  shipments,
  shipmentTrackingEvents,
} from '../../db/schema/index.ts'
import {
  ConflictError,
  ForbiddenError,
  NotConfiguredError,
  NotFoundError,
  NotSignedInError,
  ValidationError,
} from '../../errors.ts'
import { formatRupees } from '../../lib/money.ts'
import type { JobQueue, QueueDefinition } from '../../lib/queue.ts'
import {
  buyerMilestone,
  courierHasCollected,
  courierOutcome,
  readCourierWebhook,
  shiprocketPhone,
  shiprocketTrackingUrl,
  ShiprocketError,
  type CourierReport,
  type CourierScan,
  type PickupLocation,
  type Shiprocket,
  type ShiprocketOrder,
  type ShiprocketOrderRequest,
} from '../../lib/shiprocket.ts'
import { stateName } from '../../lib/states.ts'
import type { ObjectStorage } from '../../lib/storage.ts'
import { isUuid, parseInput } from '../../lib/validation.ts'
import { recordAuditEntry } from '../audit/service.ts'
import { giveBackStock, lockStock } from '../catalogue/stock.ts'
import type { PhotoAddresses } from '../catalogue/products.ts'
import { cancelInvoices } from '../invoices/service.ts'
import { reverseSales } from '../ledger/service.ts'
import {
  queueCourierProgressEmail,
  queueDispatchedEmail,
} from '../notifications/service.ts'
import { paymentsOfOrder } from '../payments/service.ts'
import {
  getPickupDetails,
  type SellerPickupDetails,
} from '../sellers/service.ts'
import { getSetting } from '../settings/service.ts'
import {
  cancelWholeOrder,
  completeIfDone,
  deliverParcel,
  shipped,
} from './fulfilment.ts'
import { canCancelCourierBooking, type ShipmentRow } from './parcels.ts'
import {
  changeLineStatus,
  lockOrder,
  orderLines,
  queueSellersCancelledEmails,
  recordOrderEvent,
  type OrderActor,
  type OrderItemRow,
  type OrderRow,
} from './service.ts'
import { courierBookingRequest, type SellerOrderView } from './types.ts'
import { getSellerOrder } from './views.ts'

/*
 * Courier booking with Shiprocket (design doc 6.4, backend spec step 21).
 *
 * A seller packs some of their lines of an order, weighs the parcel, and
 * asks for a pickup. The lines are dispatched at once, so nobody cancels
 * the order under the courier, and a worker job books the parcel: it
 * registers the seller's address as a pickup location the first time,
 * creates the Shiprocket order, lets Shiprocket assign the courier and the
 * AWB, schedules the pickup, and keeps a private copy of the label. Then
 * the buyer gets the dispatched email. A booking that cannot be made gives
 * the lines back to the seller's queue with Shiprocket's reason.
 *
 * Shiprocket then reports the parcel's progress to our webhook, and a job
 * asks it about parcels it has not heard of for a while. Delivered parcels
 * complete the order exactly as when a seller marks them; a parcel the
 * courier brings back undelivered (RTO) cancels its lines, gives their
 * stock back, and takes back what they earned the seller.
 *
 * Nothing here calls Shiprocket inside a database transaction: each step
 * commits what it learned before the next call, so a retry resumes where
 * the last attempt stopped.
 */

export const BOOK_COURIER_QUEUE = 'orders.book-courier'
export const REFRESH_TRACKING_QUEUE = 'orders.refresh-courier-tracking'

export const courierQueues: QueueDefinition[] = [
  {
    // About 20 minutes of retries in all (20 s doubling six times), so a
    // short Shiprocket outage does not fail a booking.
    name: BOOK_COURIER_QUEUE,
    options: {
      retryLimit: 6,
      retryDelay: 20,
      retryBackoff: true,
      expireInSeconds: 5 * 60,
      deleteAfterSeconds: 7 * 24 * 60 * 60,
    },
  },
  {
    // The next run does the same work, so a failed run is not retried.
    name: REFRESH_TRACKING_QUEUE,
    options: {
      retryLimit: 0,
      expireInSeconds: 25 * 60,
      deleteAfterSeconds: 24 * 60 * 60,
    },
  },
]

export const bookCourierJob = z.object({ shipmentId: z.uuid() })

const SYSTEM: RequestContext = { role: 'system' }
const SYSTEM_ACTOR: OrderActor = { role: 'system', userId: null }

const missingOrder = () => new NotFoundError('There is no order with that id')
const missingShipment = () =>
  new NotFoundError('There is no shipment with that id')

/** Where the label of a parcel is kept, privately. */
export const labelKey = (shipmentId: string) => `labels/${shipmentId}.pdf`

/** The parcel's id at Shiprocket: our order number and a piece of its own id. */
const shiprocketOrderId = (orderNumber: string, shipmentId: string) =>
  `${orderNumber}-${shipmentId.slice(0, 8)}`

/* Booking. */

/**
 * The seller asks Shiprocket to collect some of their lines of an order in
 * one parcel: `{ lineIds, weightGrams, lengthCm, breadthCm, heightCm }`.
 * Answers at once with the order, its new parcel `booking`; the worker
 * books it a few seconds later.
 */
export async function requestCourierBooking(
  db: Database,
  deps: { queue: JobQueue; photos: PhotoAddresses; courierBooking: boolean },
  context: RequestContext,
  orderId: string,
  input: unknown,
): Promise<SellerOrderView> {
  if (context.role !== 'seller') {
    throw new ForbiddenError('This needs a seller account')
  }
  if (!deps.courierBooking) {
    throw new NotConfiguredError(
      'Courier booking with Shiprocket is not switched on; record the parcel with your own courier instead',
    )
  }
  const request = parseInput(
    courierBookingRequest,
    input,
    'Those parcel details are not valid',
  )
  if (!isUuid(orderId)) throw missingOrder()
  const { sellerId, userId } = context

  await withContext(db, { role: 'system', userId }, async (tx) => {
    const order = await lockOrder(tx, orderId)
    const own = (await orderLines(tx, orderId)).filter(
      (line) => line.sellerId === sellerId,
    )
    if (own.length === 0) throw missingOrder()
    if (order.status !== 'confirmed') {
      throw new ConflictError(
        `Order ${order.orderNumber} is ${order.status === 'completed' ? 'already completed' : order.status === 'cancelled' ? 'cancelled' : 'still waiting for payment'}, so nothing in it can be dispatched`,
      )
    }
    const byId = new Map(own.map((line) => [line.id, line]))
    const parcel = request.lineIds.flatMap((id) => byId.get(id) ?? [])
    if (parcel.length !== request.lineIds.length) {
      throw new ValidationError('Those parcel details are not valid', [
        'lineIds must be your own lines of this order',
      ])
    }
    const notReady = parcel.filter((line) => line.status !== 'confirmed')
    if (notReady.length > 0) {
      throw new ConflictError(
        notReady
          .map((line) => `${line.title} is already ${line.status}`)
          .join('; '),
      )
    }
    if (!shiprocketPhone(order.shippingAddress.phone)) {
      throw new ConflictError(
        'The delivery phone is not an Indian mobile number, which the courier needs; record this parcel with your own courier instead',
      )
    }
    const seller = await getPickupDetails(tx, sellerId)
    const problem = seller ? pickupProblem(seller) : 'Your business is missing'
    if (problem) throw new ConflictError(problem)

    const [shipment] = await tx
      .insert(shipments)
      .values({
        orderId,
        sellerId,
        provider: 'shiprocket',
        courierName: 'Shiprocket',
        trackingNumber: null,
        status: 'booking',
        weightGrams: request.weightGrams,
        lengthCm: request.lengthCm,
        breadthCm: request.breadthCm,
        heightCm: request.heightCm,
        collectPaise: await amountToCollect(tx, order, parcel),
        createdBy: userId,
      })
      .returning({ id: shipments.id })
    await tx
      .update(orderItems)
      .set({ status: 'dispatched', shipmentId: shipment!.id })
      .where(
        inArray(
          orderItems.id,
          parcel.map((line) => line.id),
        ),
      )
    for (const line of parcel) {
      await recordOrderEvent(tx, {
        orderId,
        orderItemId: line.id,
        actorUserId: userId,
        actorRole: 'seller',
        eventType: 'dispatched',
        fromStatus: 'confirmed',
        toStatus: 'dispatched',
        note: 'Booking a Shiprocket pickup',
      })
    }
    await deps.queue.send(tx, BOOK_COURIER_QUEUE, { shipmentId: shipment!.id })
  })
  return withContext(db, context, (tx) =>
    getSellerOrder(tx, context, deps.photos, orderId),
  )
}

/** Why the courier could not collect from this seller, or null. */
function pickupProblem(seller: SellerPickupDetails): string | null {
  if (!shiprocketPhone(seller.supportPhone)) {
    return 'Your support phone must be an Indian mobile number for the courier to call; change it in your seller profile'
  }
  if (seller.line1.trim().length < 10) {
    return 'Your business address is too short for the courier: it needs the shop or building number and the street. Ask EcoKart to correct it.'
  }
  return null
}

/** What lines are worth after their share of the coupon. */
const worthOf = (lines: readonly OrderItemRow[]) =>
  lines.reduce(
    (total, line) => total + line.lineTotalPaise - line.discountSharePaise,
    0,
  )

/**
 * What the courier collects for this parcel: nothing for an order paid
 * online; for cash on delivery the lines' value after the coupon, and the
 * delivery charge on the first parcel booked, so the Shiprocket parcels of
 * one order add up to what the buyer owes.
 */
async function amountToCollect(
  tx: Transaction,
  order: OrderRow,
  parcel: OrderItemRow[],
): Promise<number> {
  if (order.paymentMethod !== 'cod') return 0
  return (
    worthOf(parcel) +
    ((await deliveryTaken(tx, order)) ? 0 : order.deliveryPaise)
  )
}

/**
 * True when a Shiprocket parcel of the order still in play already collects
 * the delivery charge: it collects more than its lines are worth. A booking
 * that failed or was cancelled gives the charge to the next one.
 */
async function deliveryTaken(
  tx: Transaction,
  order: OrderRow,
): Promise<boolean> {
  if (order.deliveryPaise === 0) return true
  const parcels = await tx
    .select({
      collectPaise: shipments.collectPaise,
      linesWorth: sql<string>`coalesce(sum(${orderItems.lineTotalPaise} - ${orderItems.discountSharePaise}), 0)`,
    })
    .from(shipments)
    .leftJoin(orderItems, eq(orderItems.shipmentId, shipments.id))
    .where(
      and(
        eq(shipments.orderId, order.id),
        eq(shipments.provider, 'shiprocket'),
        notInArray(shipments.status, ['booking_failed', 'cancelled']),
      ),
    )
    .groupBy(shipments.id, shipments.collectPaise)
  return parcels.some(
    (parcel) => (parcel.collectPaise ?? 0) > Number(parcel.linesWorth),
  )
}

export interface CourierJobDependencies {
  /** Connected as ecokart_worker. */
  db: Database
  /** Null while the worker's SHIPROCKET_* settings are blank. */
  shiprocket: Shiprocket | null
  storage: ObjectStorage
  queue: JobQueue
}

interface Booking {
  shipment: ShipmentRow
  order: OrderRow
  lines: OrderItemRow[]
  seller: SellerPickupDetails
  /** For buyers who signed in by phone and gave no email address. */
  fallbackEmail: string
}

async function readBooking(
  tx: Transaction,
  shipmentId: string,
): Promise<Booking | null> {
  const [shipment] = await tx
    .select()
    .from(shipments)
    .where(eq(shipments.id, shipmentId))
  if (!shipment || shipment.status !== 'booking') return null
  const lines = (await orderLines(tx, shipment.orderId)).filter(
    (line) => line.shipmentId === shipment.id,
  )
  // Read without the order's lock: nothing here changes the order, and the
  // calls to Shiprocket that follow must not hold it.
  const [order] = await tx
    .select()
    .from(orders)
    .where(eq(orders.id, shipment.orderId))
  const seller = await getPickupDetails(tx, shipment.sellerId)
  if (!order || !seller) return null
  const fallbackEmail = order.buyerEmail
    ? order.buyerEmail
    : (await getSetting(tx, 'company_details')).supportEmail
  return { shipment, order, lines, seller, fallbackEmail }
}

/** Saves what Shiprocket answered, while the parcel is still being booked. */
async function saveProgress(
  db: Database,
  shipmentId: string,
  values: Partial<
    Pick<
      ShipmentRow,
      | 'providerOrderId'
      | 'providerShipmentId'
      | 'trackingNumber'
      | 'courierName'
    >
  >,
): Promise<void> {
  await withContext(db, SYSTEM, (tx) =>
    tx
      .update(shipments)
      .set(values)
      .where(
        and(eq(shipments.id, shipmentId), eq(shipments.status, 'booking')),
      ),
  )
}

/**
 * Books one parcel with Shiprocket (the `orders.book-courier` job). Each
 * step saves its answer before the next, so a retry carries on from where
 * the last attempt stopped, and a parcel that is no longer being booked is
 * left alone. When Shiprocket refuses the parcel, or the last attempt
 * fails, the booking fails and the lines go back to the seller's queue.
 */
export async function bookCourier(
  deps: CourierJobDependencies,
  shipmentId: string,
  { lastAttempt = true }: { lastAttempt?: boolean } = {},
): Promise<void> {
  const booking = await withContext(deps.db, SYSTEM, (tx) =>
    readBooking(tx, shipmentId),
  )
  if (!booking) return
  const { order, lines, seller } = booking
  let shipment = booking.shipment
  const { shiprocket } = deps
  if (!shiprocket) {
    await failBooking(
      deps,
      shipment.id,
      'Courier booking is switched off in the worker, so EcoKart could not book this parcel. Record it with your own courier, or ask EcoKart to switch Shiprocket on.',
    )
    return
  }
  try {
    const pickupLocation = await ensurePickupLocation(
      deps.db,
      shiprocket,
      seller,
    )
    if (!shipment.providerShipmentId) {
      const address = order.shippingAddress
      const shippingChargesPaise = deliveryCarried(booking)
      const request = (pickup: string): ShiprocketOrderRequest => ({
        orderId: shiprocketOrderId(order.orderNumber, shipment.id),
        orderDate: order.placedAt,
        pickupLocation: pickup,
        customer: {
          name: address.fullName,
          address: address.line1,
          address2: [address.line2, address.landmark]
            .filter((part) => part && part.trim())
            .join(', '),
          city: address.city.slice(0, 30),
          state: stateName(address.stateCode) ?? address.stateCode,
          pincode: address.pincode,
          email: booking.fallbackEmail,
          phone: shiprocketPhone(address.phone) ?? address.phone,
        },
        lines: lines.map((line) => ({
          name: lineName(line),
          sku: line.sku,
          units: line.quantity,
          sellingPricePaise: line.unitPricePaise,
          gstRateBps: line.gstRateBps,
          hsn: line.hsnCode,
        })),
        cashOnDelivery: order.paymentMethod === 'cod',
        subTotalPaise: lines.reduce(
          (sum, line) => sum + line.lineTotalPaise,
          0,
        ),
        shippingChargesPaise,
        totalDiscountPaise: lines.reduce(
          (sum, line) => sum + line.discountSharePaise,
          0,
        ),
        weightGrams: shipment.weightGrams!,
        lengthCm: shipment.lengthCm!,
        breadthCm: shipment.breadthCm!,
        heightCm: shipment.heightCm!,
      })
      let created: ShiprocketOrder
      try {
        created = await shiprocket.createOrder(request(pickupLocation))
      } catch (error) {
        // Shiprocket no longer knows the address registered earlier, for
        // example because it was removed in its dashboard: register it
        // again, once.
        if (
          !(error instanceof ShiprocketError) ||
          !error.permanent ||
          !/pickup location/i.test(error.message)
        ) {
          throw error
        }
        created = await shiprocket.createOrder(
          request(
            await ensurePickupLocation(deps.db, shiprocket, seller, {
              again: true,
            }),
          ),
        )
      }
      await saveProgress(deps.db, shipment.id, {
        providerOrderId: created.orderId,
        providerShipmentId: created.shipmentId,
      })
      shipment = {
        ...shipment,
        providerOrderId: created.orderId,
        providerShipmentId: created.shipmentId,
      }
    }
    if (!shipment.trackingNumber) {
      const awb = await shiprocket.assignAwb(shipment.providerShipmentId!)
      await saveProgress(deps.db, shipment.id, {
        trackingNumber: awb.awb,
        courierName: awb.courierName,
      })
      shipment = {
        ...shipment,
        trackingNumber: awb.awb,
        courierName: awb.courierName,
      }
    }
    await shiprocket.schedulePickup(shipment.providerShipmentId!)
    const label = await shiprocket.downloadLabel(
      await shiprocket.generateLabel(shipment.providerShipmentId!),
    )
    await deps.storage.write(labelKey(shipment.id), label, {
      contentType: 'application/pdf',
      // The buyer's address is on it, so no shared cache may keep a copy.
      cacheControl: 'private, no-store',
    })
    await withContext(deps.db, SYSTEM, (tx) => finishBooking(tx, shipment))
  } catch (error) {
    const permanent = error instanceof ShiprocketError && error.permanent
    if (!permanent && !lastAttempt) throw error
    console.error(`Courier booking of parcel ${shipment.id} failed`, error)
    await failBooking(
      deps,
      shipment.id,
      permanent
        ? `Shiprocket could not book this parcel: ${(error as Error).message}`
        : 'The booking could not be finished in about 20 minutes, for example because Shiprocket could not be reached, so the parcel was not booked. Try again.',
    )
  }
}

/**
 * The delivery charge this parcel carries, settled when the seller asked
 * for the pickup, inside what the courier collects for cash on delivery.
 * A parcel paid online collects nothing, so it carries none.
 */
const deliveryCarried = ({ shipment, lines }: Booking): number =>
  Math.max(0, (shipment.collectPaise ?? 0) - worthOf(lines))

/** A line's name with its options, as the label shows it. */
const lineName = (line: OrderItemRow) => {
  const options = Object.values(line.options).join(', ')
  return (options ? `${line.title} (${options})` : line.title).slice(0, 200)
}

/**
 * The seller's address as a Shiprocket pickup location, registered once
 * per address: a seller who moves gets a new one, under a new nickname.
 */
async function ensurePickupLocation(
  db: Database,
  shiprocket: Shiprocket,
  seller: SellerPickupDetails,
  { again = false }: { again?: boolean } = {},
): Promise<string> {
  const addressHash = createHash('sha256')
    .update(
      JSON.stringify([
        seller.legalName,
        seller.line1,
        seller.city,
        seller.stateCode,
        seller.pincode,
        seller.supportPhone,
        seller.supportEmail,
      ]),
    )
    .digest('hex')
    .slice(0, 16)
  const [known] = await withContext(db, SYSTEM, (tx) =>
    tx
      .select({ locationName: courierPickupLocations.locationName })
      .from(courierPickupLocations)
      .where(
        and(
          eq(courierPickupLocations.provider, 'shiprocket'),
          eq(courierPickupLocations.sellerId, seller.id),
          eq(courierPickupLocations.addressHash, addressHash),
        ),
      ),
  )
  if (known && !again) return known.locationName

  // Letters, digits, and spaces, at most 36 characters, as Shiprocket asks.
  const name = `EK ${seller.id.slice(0, 8)} ${addressHash.slice(0, 6)}`
  const [address, address2] = splitAddress(seller.line1)
  const location: PickupLocation = {
    name,
    contactName: seller.legalName.slice(0, 100),
    email: seller.supportEmail,
    phone: shiprocketPhone(seller.supportPhone) ?? seller.supportPhone,
    address,
    address2,
    city: seller.city,
    state: stateName(seller.stateCode) ?? seller.stateCode,
    pincode: seller.pincode,
  }
  await shiprocket.addPickupLocation(location)
  await withContext(db, SYSTEM, (tx) =>
    tx
      .insert(courierPickupLocations)
      .values({
        sellerId: seller.id,
        provider: 'shiprocket',
        addressHash,
        locationName: name,
      })
      .onConflictDoNothing(),
  )
  return name
}

/** Shiprocket takes at most 80 characters in the first address line. */
function splitAddress(line: string): [string, string] {
  const text = line.trim().replaceAll(/\s+/g, ' ')
  if (text.length <= 80) return [text, '']
  const cut = text.lastIndexOf(' ', 80)
  const at = cut > 40 ? cut : 80
  return [text.slice(0, at).trim(), text.slice(at).trim().slice(0, 80)]
}

/**
 * The booked parcel waits for the courier, labelled. The buyer is told it
 * has shipped when the courier collects it (`applyCourierReport`).
 */
async function finishBooking(
  tx: Transaction,
  booked: ShipmentRow,
): Promise<void> {
  const order = await lockOrder(tx, booked.orderId)
  const [shipment] = await tx
    .select()
    .from(shipments)
    .where(eq(shipments.id, booked.id))
    .for('update')
  if (!shipment || shipment.status !== 'booking') return
  const awb = shipment.trackingNumber!
  await tx
    .update(shipments)
    .set({
      status: 'dispatched',
      trackingUrl: shiprocketTrackingUrl(awb),
      labelStorageKey: labelKey(shipment.id),
      courierStatus: 'PICKUP SCHEDULED',
      // Shiprocket's times have whole seconds, so the courier's first report
      // in the same second as the booking still counts as newer.
      courierStatusAt: sql`date_trunc('second', now())`,
      trackingCheckedAt: sql`now()`,
      dispatchedAt: sql`now()`,
      failureReason: null,
    })
    .where(eq(shipments.id, shipment.id))
  await tx
    .insert(shipmentTrackingEvents)
    .values({
      shipmentId: shipment.id,
      courierStatus: 'PICKUP SCHEDULED',
      statusCode: 3,
      happenedAt: sql`date_trunc('second', now())`,
      source: 'booking',
    })
    .onConflictDoNothing()
  const lines = await orderLines(tx, order.id)
  const parcel = lines.filter((line) => line.shipmentId === shipment.id)
  for (const line of parcel) {
    await recordOrderEvent(tx, {
      orderId: order.id,
      orderItemId: line.id,
      actorRole: 'system',
      eventType: 'courier_booked',
      note: `${shipment.courierName} ${awb}`,
    })
  }
}

/**
 * Tells the buyer a parcel has shipped, once the courier has collected it:
 * the "on its way" email with the tracking link, as for a seller's own
 * courier, which is sent when the seller records the parcel.
 */
async function queueShippedEmail(
  tx: Transaction,
  queue: JobQueue,
  order: OrderRow,
  shipment: ShipmentRow,
): Promise<void> {
  if (!order.buyerEmail || !shipment.trackingNumber) return
  const lines = await orderLines(tx, order.id)
  const parcel = lines.filter((line) => line.shipmentId === shipment.id)
  if (parcel.length === 0) return
  const others = lines.filter((line) => line.shipmentId !== shipment.id)
  await queueDispatchedEmail(
    tx,
    queue,
    { userId: order.userId, email: order.buyerEmail },
    {
      orderNumber: order.orderNumber,
      buyerName: order.buyerName,
      lines: parcel.map(shipped),
      courierName: shipment.courierName,
      trackingNumber: shipment.trackingNumber,
      trackingUrl: shipment.trackingUrl,
      wholeOrder: others.every((line) => line.status !== 'confirmed'),
      firstParcel: others.every(
        (line) => line.status === 'confirmed' || line.status === 'cancelled',
      ),
    },
  )
}

/**
 * Gives up on a booking: the lines go back to the seller's queue with
 * Shiprocket's reason, and an order already made at Shiprocket is
 * cancelled there, so no courier comes for a parcel nobody expects.
 */
async function failBooking(
  deps: CourierJobDependencies,
  shipmentId: string,
  reason: string,
): Promise<void> {
  const [latest] = await withContext(deps.db, SYSTEM, (tx) =>
    tx.select().from(shipments).where(eq(shipments.id, shipmentId)),
  )
  if (!latest || latest.status !== 'booking') return
  let cancelledThere = latest.providerOrderId === null
  if (latest.providerOrderId && deps.shiprocket) {
    try {
      await deps.shiprocket.cancelOrder(latest.providerOrderId)
      cancelledThere = true
    } catch (error) {
      console.error(
        `Could not cancel Shiprocket order ${latest.providerOrderId} of a failed booking`,
        error,
      )
    }
  }
  await withContext(deps.db, SYSTEM, async (tx) => {
    const order = await lockOrder(tx, latest.orderId)
    const [shipment] = await tx
      .select()
      .from(shipments)
      .where(eq(shipments.id, shipmentId))
      .for('update')
    if (!shipment || shipment.status !== 'booking') return
    await releaseParcel(tx, order, shipment, {
      status: 'booking_failed',
      eventType: 'courier_booking_failed',
      note: cancelledThere
        ? reason
        : `${reason} Shiprocket order ${shipment.providerOrderId} could not be cancelled; cancel it in the Shiprocket dashboard.`,
      actor: SYSTEM_ACTOR,
      failureReason: reason.slice(0, 500),
    })
  })
}

/**
 * Takes a parcel's lines back to waiting for dispatch, unlinked from it,
 * and closes the parcel: its booking failed, or was cancelled before the
 * courier collected it.
 */
async function releaseParcel(
  tx: Transaction,
  order: OrderRow,
  shipment: ShipmentRow,
  change: {
    status: 'booking_failed' | 'cancelled'
    eventType: string
    note: string
    actor: OrderActor
    failureReason?: string
  },
): Promise<void> {
  await tx
    .update(shipments)
    .set({
      status: change.status,
      ...(change.status === 'cancelled' ? { cancelledAt: sql`now()` } : {}),
      ...(change.failureReason ? { failureReason: change.failureReason } : {}),
    })
    .where(eq(shipments.id, shipment.id))
  const released = await tx
    .update(orderItems)
    .set({ status: 'confirmed', shipmentId: null })
    .where(
      and(
        eq(orderItems.shipmentId, shipment.id),
        eq(orderItems.status, 'dispatched'),
      ),
    )
    .returning({ id: orderItems.id })
  for (const line of released) {
    await recordOrderEvent(tx, {
      orderId: order.id,
      orderItemId: line.id,
      actorUserId: change.actor.userId,
      actorRole: change.actor.role,
      eventType: change.eventType,
      fromStatus: 'dispatched',
      toStatus: 'confirmed',
      note: change.note.slice(0, 1000),
    })
  }
}

/* Cancelling a booking. */

/**
 * The seller, or an administrator, cancels a Shiprocket pickup before the
 * courier has collected the parcel, for example to pack it again: the
 * order is cancelled at Shiprocket first, then the lines go back to the
 * seller's queue.
 */
export async function cancelCourierBooking(
  db: Database,
  deps: { shiprocket: Shiprocket | null },
  context: RequestContext,
  shipmentId: string,
  ip: string | null = null,
): Promise<{ orderId: string }> {
  if (context.role !== 'seller' && context.role !== 'admin') {
    throw new ForbiddenError(
      'Only the seller or an administrator can cancel a courier booking',
    )
  }
  if (!deps.shiprocket) {
    throw new NotConfiguredError(
      'Courier booking with Shiprocket is not switched on',
    )
  }
  if (!isUuid(shipmentId)) throw missingShipment()
  const actor: OrderActor = { role: context.role, userId: context.userId }

  const shipment = await withContext(
    db,
    { role: 'system', userId: context.userId },
    async (tx) => {
      const [row] = await tx
        .select()
        .from(shipments)
        .where(eq(shipments.id, shipmentId))
      if (
        !row ||
        (context.role === 'seller' && row.sellerId !== context.sellerId)
      ) {
        throw missingShipment()
      }
      const latestCode = await latestStatusCode(tx, row.id)
      if (!canCancelCourierBooking(row, latestCode)) {
        throw new ConflictError(
          row.provider !== 'shiprocket'
            ? 'Only a Shiprocket booking can be cancelled here'
            : row.status === 'booking'
              ? 'Shiprocket is still booking this parcel; wait a moment and try again'
              : 'The courier has already collected this parcel, so its booking can no longer be cancelled',
        )
      }
      return row
    },
  )
  // Outside any transaction: Shiprocket may be slow.
  try {
    await deps.shiprocket.cancelOrder(shipment.providerOrderId!)
  } catch (error) {
    if (error instanceof ShiprocketError && error.permanent) {
      throw new ConflictError(
        `Shiprocket would not cancel this booking: ${error.message}`,
      )
    }
    throw error
  }
  await withContext(
    db,
    { role: 'system', userId: context.userId },
    async (tx) => {
      const order = await lockOrder(tx, shipment.orderId)
      const [row] = await tx
        .select()
        .from(shipments)
        .where(eq(shipments.id, shipmentId))
        .for('update')
      if (!row || row.status !== 'dispatched') return
      await releaseParcel(tx, order, row, {
        status: 'cancelled',
        eventType: 'courier_booking_cancelled',
        note: `${row.courierName} ${row.trackingNumber ?? ''} booking cancelled by the ${context.role === 'admin' ? 'administrator' : 'seller'}`,
        actor,
      })
      if (context.role === 'admin') {
        await recordAuditEntry(tx, {
          actorUserId: context.userId,
          actorRole: 'admin',
          action: 'shipment.cancel_courier_booking',
          entityType: 'shipment',
          entityId: shipmentId,
          before: { status: 'dispatched', awb: row.trackingNumber },
          after: { status: 'cancelled', orderNumber: order.orderNumber },
          ip,
        })
      }
    },
  )
  return { orderId: shipment.orderId }
}

async function latestStatusCode(
  tx: Transaction,
  shipmentId: string,
): Promise<number | null> {
  const [row] = await tx
    .select({ statusCode: shipmentTrackingEvents.statusCode })
    .from(shipmentTrackingEvents)
    .where(
      and(
        eq(shipmentTrackingEvents.shipmentId, shipmentId),
        sql`${shipmentTrackingEvents.statusCode} is not null`,
      ),
    )
    .orderBy(
      sql`${shipmentTrackingEvents.happenedAt} desc nulls last`,
      desc(shipmentTrackingEvents.id),
    )
    .limit(1)
  return row?.statusCode ?? null
}

/** A short-lived link to the parcel's shipping label, for its seller or an administrator. */
export async function getShippingLabel(
  db: Database,
  storage: ObjectStorage,
  context: RequestContext,
  shipmentId: string,
): Promise<{ url: string }> {
  if (context.role !== 'seller' && context.role !== 'admin') {
    throw new ForbiddenError(
      'Only the seller or an administrator can download a shipping label',
    )
  }
  if (!isUuid(shipmentId)) throw missingShipment()
  const row = await withContext(db, context, async (tx) => {
    const [found] = await tx
      .select({
        labelStorageKey: shipments.labelStorageKey,
        trackingNumber: shipments.trackingNumber,
        status: shipments.status,
      })
      .from(shipments)
      .where(
        and(
          eq(shipments.id, shipmentId),
          context.role === 'seller'
            ? eq(shipments.sellerId, context.sellerId)
            : undefined,
        ),
      )
    return found
  })
  if (!row) throw missingShipment()
  if (!row.labelStorageKey || row.status !== 'dispatched') {
    throw new ConflictError(
      row.status === 'dispatched' || row.status === 'booking'
        ? 'This parcel has no shipping label yet'
        : 'This parcel has been dealt with, so its label is no longer needed',
    )
  }
  return {
    url: await storage.createDownloadUrl(row.labelStorageKey, {
      expiresInSeconds: 5 * 60,
      fileName: `label-${row.trackingNumber ?? shipmentId}.pdf`,
    }),
  }
}

/* What the courier reports. */

export type CourierReportResult =
  | 'unknown_parcel'
  | 'recorded'
  | 'delivered'
  | 'returned'
  | 'cancelled'
  | 'problem'

/**
 * Records a courier report about a Shiprocket parcel and acts on it: a
 * delivered parcel completes like one a seller marks, a parcel back with
 * the seller cancels its lines, one cancelled at Shiprocket goes back to
 * the seller's queue, and a lost or damaged one is flagged for the
 * administrators. Each report is kept once, however often it arrives,
 * and a report that changes nothing changes nothing.
 */
export async function applyCourierReport(
  db: Database,
  queue: JobQueue,
  report: CourierReport,
  source: 'webhook' | 'refresh',
): Promise<CourierReportResult> {
  return withContext(db, SYSTEM, async (tx) => {
    const [found] = await tx
      .select({ id: shipments.id, orderId: shipments.orderId })
      .from(shipments)
      .where(
        and(
          eq(shipments.provider, 'shiprocket'),
          eq(shipments.trackingNumber, report.awb),
        ),
      )
      .orderBy(desc(shipments.createdAt))
      .limit(1)
    if (!found) return 'unknown_parcel'
    const order = await lockOrder(tx, found.orderId)
    const [shipment] = await tx
      .select()
      .from(shipments)
      .where(eq(shipments.id, found.id))
      .for('update')

    const reports: CourierScan[] =
      report.scans.length > 0
        ? report.scans
        : [
            {
              status: report.status,
              statusCode: report.statusCode,
              location: null,
              happenedAt: report.happenedAt,
            },
          ]
    await tx
      .insert(shipmentTrackingEvents)
      .values(
        reports.map((scan) => ({
          shipmentId: shipment!.id,
          courierStatus: scan.status.slice(0, 100),
          statusCode: scan.statusCode,
          location: scan.location,
          happenedAt: scan.happenedAt,
          source,
        })),
      )
      .onConflictDoNothing()

    // A late report never overwrites a newer one.
    const newer =
      !shipment!.courierStatusAt ||
      !report.happenedAt ||
      report.happenedAt >= shipment!.courierStatusAt
    const changed = newer && shipment!.courierStatus !== report.status
    await tx
      .update(shipments)
      .set({
        trackingCheckedAt: sql`now()`,
        ...(newer
          ? {
              courierStatus: report.status.slice(0, 100),
              courierStatusAt: report.happenedAt ?? sql`now()`,
            }
          : {}),
      })
      .where(eq(shipments.id, shipment!.id))
    if (shipment!.status !== 'dispatched') return 'recorded'

    const outcome = courierOutcome(report)
    if (!shipment!.pickedUpAt && courierHasCollected(report)) {
      const [collected] = await tx
        .update(shipments)
        .set({ pickedUpAt: report.happenedAt ?? sql`now()` })
        .where(eq(shipments.id, shipment!.id))
        .returning()
      await recordOrderEvent(tx, {
        orderId: order.id,
        actorRole: 'system',
        eventType: 'picked_up',
        note: `${shipment!.courierName} ${shipment!.trackingNumber}`,
      })
      // A delivery reported first gets its own email instead.
      if (outcome !== 'delivered') {
        await queueShippedEmail(tx, queue, order, collected!)
      }
    }
    if (outcome === 'delivered') {
      await deliverParcel(tx, queue, order, shipment!, SYSTEM_ACTOR)
      return 'delivered'
    }
    if (outcome === 'returned') {
      await returnParcel(tx, queue, order, shipment!)
      return 'returned'
    }
    if (outcome === 'cancelled') {
      await releaseParcel(tx, order, shipment!, {
        status: 'cancelled',
        eventType: 'courier_booking_cancelled',
        note: `${shipment!.courierName} ${shipment!.trackingNumber} cancelled at Shiprocket`,
        actor: SYSTEM_ACTOR,
      })
      return 'cancelled'
    }
    if (outcome === 'problem' && changed) {
      await recordOrderEvent(tx, {
        orderId: order.id,
        actorRole: 'system',
        eventType: 'courier_problem',
        note: `${shipment!.courierName} ${shipment!.trackingNumber}: ${report.status}. Check the parcel with Shiprocket.`,
      })
      return 'problem'
    }
    const milestone = buyerMilestone(report)
    if (milestone && changed && order.buyerEmail) {
      const lines = (await orderLines(tx, order.id)).filter(
        (line) =>
          line.shipmentId === shipment!.id && line.status === 'dispatched',
      )
      if (lines.length > 0) {
        await queueCourierProgressEmail(
          tx,
          queue,
          { userId: order.userId, email: order.buyerEmail },
          milestone,
          {
            orderNumber: order.orderNumber,
            buyerName: order.buyerName,
            lines: lines.map(shipped),
            courierName: shipment!.courierName,
            trackingNumber: shipment!.trackingNumber!,
            trackingUrl: shipment!.trackingUrl,
            collectPaise: shipment!.collectPaise || null,
          },
        )
      }
    }
    return 'recorded'
  })
}

/**
 * The courier could not deliver the parcel and brought it back to the
 * seller (RTO). Its lines are cancelled, their stock comes back, and what
 * they earned the seller is taken back. When nothing else of the order is
 * left, the whole order is cancelled as if before dispatch, with its
 * invoices, its payment, and the buyer's email. Otherwise the order
 * carries on, and an administrator is told what the buyer is owed or what
 * cash was not collected.
 */
async function returnParcel(
  tx: Transaction,
  queue: JobQueue,
  order: OrderRow,
  shipment: ShipmentRow,
): Promise<void> {
  await tx
    .update(shipments)
    .set({ status: 'returned', returnedAt: sql`now()` })
    .where(eq(shipments.id, shipment.id))
  const lines = await orderLines(tx, order.id)
  const back = lines.filter(
    (line) => line.shipmentId === shipment.id && line.status === 'dispatched',
  )
  const note = `${shipment.courierName} ${shipment.trackingNumber} came back to the seller undelivered`
  const rest = lines.filter(
    (line) => !back.includes(line) && line.status !== 'cancelled',
  )

  if (rest.length === 0) {
    for (const line of back) {
      await recordOrderEvent(tx, {
        orderId: order.id,
        orderItemId: line.id,
        actorRole: 'system',
        eventType: 'returned_to_seller',
        fromStatus: 'dispatched',
        toStatus: 'cancelled',
        note,
      })
    }
    await cancelWholeOrder(tx, queue, order, lines, SYSTEM_ACTOR, {
      reason:
        'The courier could not deliver it and brought it back to the seller',
      invoiceReason:
        'Not delivered: the courier returned the parcel to the seller',
      ledgerWhy: 'not delivered: the parcel came back to the seller',
      returned: true,
    })
    return
  }

  await lockStock(
    tx,
    back.map((line) => line.variantId),
  )
  await giveBackStock(tx, back)
  for (const line of back) {
    await changeLineStatus(tx, {
      orderId: order.id,
      lineId: line.id,
      from: 'dispatched',
      to: 'cancelled',
      actor: SYSTEM_ACTOR,
      eventType: 'returned_to_seller',
      note,
    })
  }
  await reverseSales(tx, order.id, order.orderNumber, {
    lineIds: back.map((line) => line.id),
    why: 'not delivered: the parcel came back to the seller',
  })
  await queueSellersCancelledEmails(tx, queue, order, back, {
    kind: 'returned',
    reason: note,
  })
  const sellerLeft = rest.some((line) => line.sellerId === shipment.sellerId)
  if (!sellerLeft) {
    await cancelInvoices(tx, queue, {
      orderId: order.id,
      sellerId: shipment.sellerId,
      reason: 'Not delivered: the courier returned the parcel to the seller',
    })
  }
  const worth = back.reduce(
    (sum, line) => sum + line.lineTotalPaise - line.discountSharePaise,
    0,
  )
  if (order.paymentMethod === 'cod') {
    await recordOrderEvent(tx, {
      orderId: order.id,
      actorRole: 'system',
      eventType: 'payment_needs_review',
      note: `${formatRupees(shipment.collectPaise ?? worth)} of the cash on delivery was not collected: ${note}`,
    })
  } else {
    const paid = (await paymentsOfOrder(tx, order.id)).some(
      (payment) =>
        payment.provider === 'razorpay' && payment.status === 'captured',
    )
    if (paid) {
      await recordOrderEvent(tx, {
        orderId: order.id,
        actorRole: 'system',
        eventType: 'payment_needs_refund',
        note: `Refund ${formatRupees(worth)} to the buyer in the Razorpay dashboard: ${note}`,
      })
    }
  }
  await completeIfDone(tx, order, SYSTEM_ACTOR)
}

/* The webhook and the refresh job. */

/**
 * A tracking webhook delivery from Shiprocket (`POST /api/webhooks/courier`).
 * The token Shiprocket sends as x-api-key is checked before anything in the
 * body is read. Shiprocket wants 200 for every delivery it should not send
 * again, so a delivery about a parcel we do not know is answered as handled.
 */
export async function handleCourierWebhook(
  db: Database,
  deps: { queue: JobQueue; shiprocket: Shiprocket | null },
  delivery: { token: string | null; rawBody: string },
): Promise<CourierReportResult | 'ignored'> {
  if (!deps.shiprocket) {
    throw new NotConfiguredError(
      'Courier booking with Shiprocket is not switched on',
    )
  }
  if (!deps.shiprocket.webhookTokenIsValid(delivery.token)) {
    throw new NotSignedInError('The webhook token is not valid')
  }
  let body: unknown
  try {
    body = JSON.parse(delivery.rawBody)
  } catch {
    throw new ValidationError('The webhook body is not JSON')
  }
  const report = readCourierWebhook(body)
  if (!report) return 'ignored'
  return applyCourierReport(db, deps.queue, report, 'webhook')
}

/** Parcels one refresh asks about at most; the next run takes the rest. */
const REFRESH_BATCH = 100
/** A parcel is asked about again when nothing came for this long. */
const REFRESH_AFTER_MS = 3 * 60 * 60 * 1000

/**
 * Asks Shiprocket about parcels on their way that nothing was heard of for
 * three hours, so a lost webhook delivery never leaves a parcel undelivered
 * for good (the `orders.refresh-courier-tracking` job, every hour). Returns
 * how many reports changed a parcel.
 */
export async function refreshCourierTracking(
  deps: { db: Database; shiprocket: Shiprocket; queue: JobQueue },
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - REFRESH_AFTER_MS)
  const due = await withContext(deps.db, SYSTEM, (tx) =>
    tx
      .select({ id: shipments.id, awb: shipments.trackingNumber })
      .from(shipments)
      .where(
        and(
          eq(shipments.provider, 'shiprocket'),
          eq(shipments.status, 'dispatched'),
          or(
            isNull(shipments.trackingCheckedAt),
            lt(shipments.trackingCheckedAt, cutoff),
          ),
        ),
      )
      .orderBy(
        sql`${shipments.trackingCheckedAt} asc nulls first`,
        asc(shipments.id),
      )
      .limit(REFRESH_BATCH),
  )
  let changed = 0
  for (const parcel of due) {
    try {
      const report = parcel.awb ? await deps.shiprocket.track(parcel.awb) : null
      if (report) {
        const result = await applyCourierReport(
          deps.db,
          deps.queue,
          report,
          'refresh',
        )
        if (result !== 'recorded' && result !== 'unknown_parcel') changed += 1
      } else {
        await withContext(deps.db, SYSTEM, (tx) =>
          tx
            .update(shipments)
            .set({ trackingCheckedAt: sql`now()` })
            .where(eq(shipments.id, parcel.id)),
        )
      }
    } catch (error) {
      // One parcel's trouble must not stop the others.
      console.error(
        `Could not refresh the tracking of parcel ${parcel.id}`,
        error,
      )
    }
  }
  return changed
}
