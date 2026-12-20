import { and, eq, inArray, sql } from 'drizzle-orm'
import type { Database, Transaction } from '../../db/client.ts'
import { withContext, type RequestContext } from '../../db/context.ts'
import { orderItems, orders, shipments } from '../../db/schema/index.ts'
import {
  ConflictError,
  ForbiddenError,
  NotConfiguredError,
  NotFoundError,
  ValidationError,
} from '../../errors.ts'
import { formatRupees } from '../../lib/money.ts'
import type { JobQueue } from '../../lib/queue.ts'
import { ShiprocketError, type Shiprocket } from '../../lib/shiprocket.ts'
import { isUuid, parseInput } from '../../lib/validation.ts'
import { recordAuditEntry } from '../audit/service.ts'
import type { PhotoAddresses } from '../catalogue/products.ts'
import { cancelInvoices } from '../invoices/service.ts'
import { giveBackStock, lockStock } from '../catalogue/stock.ts'
import { reverseSales } from '../ledger/service.ts'
import {
  queueCancelledEmail,
  queueDeliveredEmail,
  queueDispatchedEmail,
  queueRefundRecordedEmail,
} from '../notifications/service.ts'
import {
  captureCashPayment,
  failPayment,
  paymentsOfOrder,
  recordRefund,
  refundedSoFar,
} from '../payments/service.ts'
import { refundRecord } from '../returns/types.ts'
import {
  parcelsCancellableWithOrder,
  releaseParcel,
  shipmentViewOf,
  type ShipmentRow,
} from './parcels.ts'
import {
  lockOrder,
  markOrderCancelled,
  changeLineStatus,
  orderLines,
  queueSellersCancelledEmails,
  recordOrderEvent,
  type OrderActor,
  type OrderItemRow,
  type OrderRow,
} from './service.ts'
import {
  adminCancellation,
  buyerCancellation,
  dispatchRequest,
  type AdminOrderView,
  type BuyerOrderView,
  type SellerOrderView,
  type ShipmentView,
} from './types.ts'
import {
  canBeCancelled,
  getAdminOrder,
  getBuyerOrder,
  getSellerOrder,
} from './views.ts'

/*
 * What happens to an order after checkout (design doc 6.4, backend spec
 * step 13): sellers dispatch their lines and mark them delivered, and the
 * buyer or an administrator cancels an order before anything is dispatched.
 *
 * Each change runs as `system`, after the checks here, because it touches
 * several parties' data at once (the buyer's order, the seller's lines,
 * stock, the ledger, invoices, and payments). Each takes the order's row
 * lock first, so a dispatch and a cancellation of the same order take
 * turns: whichever comes second sees what the first did.
 */

interface Deps {
  queue: JobQueue
  photos: PhotoAddresses
  /**
   * Cancels the pickups of an order cancelled while it is ready to ship;
   * null or left out while courier booking is switched off.
   */
  shiprocket?: Shiprocket | null
}

const STATUS_WORDS: Record<string, string> = {
  pending_payment: 'still waiting for payment',
  cancelled: 'cancelled',
  completed: 'already completed',
}

const missingOrder = () => new NotFoundError('There is no order with that id')
const missingShipment = () =>
  new NotFoundError('There is no shipment with that id')

const systemFor = (context: RequestContext): RequestContext => ({
  role: 'system',
  userId: 'userId' in context ? context.userId : undefined,
})

/** A line as the buyer's emails list it. */
export const shipped = (line: OrderItemRow) => ({
  title: line.title,
  options: line.options,
  quantity: line.quantity,
})

/* Dispatch. */

/**
 * The seller sends some of their lines of an order in one parcel:
 * `{ lineIds, courierName, trackingNumber, trackingUrl }`. Writes the
 * shipment, marks the lines dispatched, and emails the buyer.
 */
export async function dispatchLines(
  db: Database,
  deps: Deps,
  context: RequestContext,
  orderId: string,
  input: unknown,
): Promise<SellerOrderView> {
  if (context.role !== 'seller') {
    throw new ForbiddenError('This needs a seller account')
  }
  const request = parseInput(
    dispatchRequest,
    input,
    'Those dispatch details are not valid',
  )
  if (!isUuid(orderId)) throw missingOrder()
  const { sellerId, userId } = context

  await withContext(db, systemFor(context), async (tx) => {
    const order = await lockOrder(tx, orderId)
    const lines = await orderLines(tx, orderId)
    const own = lines.filter((line) => line.sellerId === sellerId)
    if (own.length === 0) {
      throw missingOrder()
    }
    if (order.status !== 'confirmed') {
      throw new ConflictError(
        `Order ${order.orderNumber} is ${STATUS_WORDS[order.status] ?? order.status}, so nothing in it can be dispatched`,
      )
    }
    const byId = new Map(own.map((line) => [line.id, line]))
    const parcel = request.lineIds.flatMap((id) => byId.get(id) ?? [])
    if (parcel.length !== request.lineIds.length) {
      throw new ValidationError('Those dispatch details are not valid', [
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

    const [shipment] = await tx
      .insert(shipments)
      .values({
        orderId,
        sellerId,
        courierName: request.courierName,
        trackingNumber: request.trackingNumber,
        trackingUrl: request.trackingUrl,
        createdBy: userId,
      })
      .returning()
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
        note: `${request.courierName} ${request.trackingNumber}`,
      })
    }
    if (order.buyerEmail) {
      const sent = new Set(parcel.map((line) => line.id))
      await queueDispatchedEmail(
        tx,
        deps.queue,
        { userId: order.userId, email: order.buyerEmail },
        {
          orderNumber: order.orderNumber,
          buyerName: order.buyerName,
          lines: parcel.map(shipped),
          courierName: request.courierName,
          trackingNumber: request.trackingNumber,
          trackingUrl: request.trackingUrl,
          wholeOrder: lines.every(
            (line) => line.status !== 'confirmed' || sent.has(line.id),
          ),
          firstParcel: lines.every(
            (line) =>
              line.status === 'confirmed' || line.status === 'cancelled',
          ),
        },
      )
    }
  })
  return withContext(db, context, (tx) =>
    getSellerOrder(tx, context, deps.photos, orderId),
  )
}

/* Delivery. */

/**
 * Marks a parcel delivered, by its seller or an administrator. When every
 * line of the order is then delivered (or cancelled), the order is
 * completed, and for cash on delivery the cash is recorded as collected:
 * for an order from several sellers, once the last parcel arrives. Marking
 * a delivered parcel again changes nothing. A parcel booked with Shiprocket
 * is marked delivered when the courier reports it, so only an
 * administrator may mark one by hand, for example when a report is lost.
 */
export async function markShipmentDelivered(
  db: Database,
  deps: { queue: JobQueue },
  context: RequestContext,
  shipmentId: string,
  ip: string | null = null,
): Promise<ShipmentView> {
  if (context.role !== 'seller' && context.role !== 'admin') {
    throw new ForbiddenError(
      'Only the seller or an administrator can mark a parcel delivered',
    )
  }
  if (!isUuid(shipmentId)) throw missingShipment()

  return withContext(db, systemFor(context), async (tx) => {
    const [found] = await tx
      .select({ orderId: shipments.orderId, sellerId: shipments.sellerId })
      .from(shipments)
      .where(eq(shipments.id, shipmentId))
    if (
      !found ||
      (context.role === 'seller' && found.sellerId !== context.sellerId)
    ) {
      throw missingShipment()
    }
    const order = await lockOrder(tx, found.orderId)
    const [parcel] = await tx
      .select()
      .from(shipments)
      .where(eq(shipments.id, shipmentId))
      .for('update')
    if (parcel!.status === 'delivered') return shipmentViewOf(parcel!)
    if (parcel!.status !== 'dispatched') {
      throw new ConflictError(
        `This parcel is ${SHIPMENT_WORDS[parcel!.status] ?? parcel!.status}, so it cannot be marked delivered`,
      )
    }
    if (parcel!.provider === 'shiprocket' && context.role === 'seller') {
      throw new ConflictError(
        'Shiprocket marks this parcel delivered when the courier reports it',
      )
    }
    const delivered = await deliverParcel(tx, deps.queue, order, parcel!, {
      role: context.role,
      userId: context.userId,
    })
    if (context.role === 'admin') {
      await recordAuditEntry(tx, {
        actorUserId: context.userId,
        actorRole: 'admin',
        action: 'shipment.mark_delivered',
        entityType: 'shipment',
        entityId: shipmentId,
        before: { status: 'dispatched' },
        after: { status: 'delivered', orderNumber: order.orderNumber },
        ip,
      })
    }
    return shipmentViewOf(delivered)
  })
}

const SHIPMENT_WORDS: Record<string, string> = {
  booking: 'still being booked with Shiprocket',
  booking_failed: 'a booking that failed',
  cancelled: 'cancelled',
  returned: 'back with the seller',
}

/**
 * Marks a dispatched parcel of a locked order delivered, with its lines,
 * emails the buyer, and completes the order once nothing in it is still on
 * its way. Used by the seller or administrator marking it, and by the
 * courier's report.
 */
export async function deliverParcel(
  tx: Transaction,
  queue: JobQueue,
  order: OrderRow,
  parcel: ShipmentRow,
  actor: OrderActor,
): Promise<ShipmentRow> {
  const [delivered] = await tx
    .update(shipments)
    .set({ status: 'delivered', deliveredAt: sql`now()` })
    .where(eq(shipments.id, parcel.id))
    .returning()
  const lines = await tx
    .update(orderItems)
    .set({ status: 'delivered' })
    .where(
      and(
        eq(orderItems.shipmentId, parcel.id),
        eq(orderItems.status, 'dispatched'),
      ),
    )
    .returning()
  for (const line of lines) {
    await recordOrderEvent(tx, {
      orderId: order.id,
      orderItemId: line.id,
      actorUserId: actor.userId,
      actorRole: actor.role,
      eventType: 'delivered',
      fromStatus: 'dispatched',
      toStatus: 'delivered',
    })
  }
  if (order.buyerEmail && lines.length > 0) {
    await queueDeliveredEmail(
      tx,
      queue,
      { userId: order.userId, email: order.buyerEmail },
      {
        orderNumber: order.orderNumber,
        buyerName: order.buyerName,
        lines: lines
          .toSorted((a, b) => a.lineNumber - b.lineNumber)
          .map(shipped),
      },
    )
  }
  await completeIfDone(tx, order, actor)
  return delivered!
}

const DONE: readonly string[] = [
  'delivered',
  'cancelled',
  'return_requested',
  'returned',
]

/** Completes a confirmed order whose every line has arrived or was cancelled. */
export async function completeIfDone(
  tx: Transaction,
  order: OrderRow,
  actor: OrderActor,
): Promise<void> {
  if (order.status !== 'confirmed') return
  const lines = await orderLines(tx, order.id)
  if (!lines.every((line) => DONE.includes(line.status))) return
  const cash = order.paymentMethod === 'cod'
  await tx
    .update(orders)
    .set({
      status: 'completed',
      completedAt: sql`now()`,
      ...(cash ? { paidAt: sql`now()` } : {}),
    })
    .where(eq(orders.id, order.id))
  if (cash && (await captureCashPayment(tx, order.id))) {
    await recordOrderEvent(tx, {
      orderId: order.id,
      actorUserId: actor.userId,
      actorRole: actor.role,
      eventType: 'paid',
      note: 'Cash collected on delivery',
    })
  }
  await recordOrderEvent(tx, {
    orderId: order.id,
    actorUserId: actor.userId,
    actorRole: actor.role,
    eventType: 'completed',
    fromStatus: 'confirmed',
    toStatus: 'completed',
  })
}

/* Cancellation. */

/**
 * Cancels a locked order before dispatch (design doc 6.4): gives stock and
 * coupon use back, reverses the sellers' ledger entries, cancels the
 * invoices (their numbers stay used), and settles the payment: an unpaid
 * one is closed, and a paid online one is flagged for the administrator to
 * refund in the Razorpay dashboard. Then emails the buyer.
 */
async function cancelBeforeDispatch(
  tx: Transaction,
  queue: JobQueue,
  order: OrderRow,
  actor: OrderActor,
  reason: string,
): Promise<void> {
  if (order.status === 'cancelled') {
    throw new ConflictError(`Order ${order.orderNumber} is already cancelled`)
  }
  const lines = await orderLines(tx, order.id)
  if (!canBeCancelled(order.status, lines)) {
    const booking = await tx
      .select({ id: shipments.id })
      .from(shipments)
      .where(
        and(eq(shipments.orderId, order.id), eq(shipments.status, 'booking')),
      )
      .limit(1)
    throw new ConflictError(
      order.status === 'completed'
        ? `Order ${order.orderNumber} is already completed, so it cannot be cancelled`
        : booking.length > 0
          ? `The seller is booking the courier for order ${order.orderNumber} right now; try again in a minute`
          : `Part of order ${order.orderNumber} has already shipped, so it cannot be cancelled now`,
    )
  }
  await cancelWholeOrder(tx, queue, order, lines, actor, {
    reason,
    invoiceReason:
      actor.role === 'buyer'
        ? 'Cancelled by the buyer before dispatch'
        : `Cancelled by EcoKart before dispatch: ${reason}`,
  })
}

/**
 * Cancels a locked order and settles everything it set in motion, after
 * the caller checked that it may be cancelled: before dispatch, or when the
 * courier brought back the last parcel undelivered (`returned`).
 * `ledgerWhy` and `invoiceReason` say what happened in the ledger and on
 * the invoices. The buyer is emailed, and so is each seller who was told
 * about the order, about their own lines.
 */
export async function cancelWholeOrder(
  tx: Transaction,
  queue: JobQueue,
  order: OrderRow,
  lines: OrderItemRow[],
  actor: OrderActor,
  {
    reason,
    invoiceReason,
    ledgerWhy,
    returned = false,
  }: {
    reason: string
    invoiceReason: string
    ledgerWhy?: string
    returned?: boolean
  },
): Promise<void> {
  // Sellers hear of an order once it is confirmed, so only then of its end.
  if (order.status === 'confirmed') {
    await queueSellersCancelledEmails(
      tx,
      queue,
      order,
      lines.filter((line) => line.status !== 'cancelled'),
      { kind: returned ? 'returned' : 'cancelled', reason },
    )
  }
  await markOrderCancelled(tx, order, lines, actor, reason)
  await reverseSales(tx, order.id, order.orderNumber, { why: ledgerWhy })
  await cancelInvoices(tx, queue, {
    orderId: order.id,
    reason: invoiceReason.slice(0, 500),
  })

  const paid = (await paymentsOfOrder(tx, order.id)).find(
    (payment) =>
      payment.provider === 'razorpay' && payment.status === 'captured',
  )
  if (paid) {
    await recordOrderEvent(tx, {
      orderId: order.id,
      actorUserId: actor.userId,
      actorRole: actor.role,
      eventType: 'payment_needs_refund',
      note: `Cancelled after payment ${paid.providerPaymentId ?? paid.id}; refund it in the Razorpay dashboard`,
    })
  } else {
    await failPayment(tx, order.id, 'The order was cancelled')
  }

  if (order.buyerEmail) {
    await queueCancelledEmail(
      tx,
      queue,
      { userId: order.userId, email: order.buyerEmail },
      {
        orderNumber: order.orderNumber,
        buyerName: order.buyerName,
        placedAt: order.placedAt.toISOString(),
        cancelledBy: actor.role === 'buyer' ? 'buyer' : 'ecokart',
        reason,
        lines: lines.map(shipped),
        money: paid
          ? { kind: 'refund', amountPaise: paid.amountPaise }
          : { kind: 'nothing_charged' },
      },
    )
  }
}

/**
 * Before an order is cancelled, cancels at Shiprocket the pickups of its
 * parcels the courier has not collected, outside any transaction, and
 * returns their ids for the cancellation to release. Refuses, changing
 * nothing, an order that cannot be cancelled, and one whose courier
 * collected a parcel in the meantime.
 */
async function cancelPickupsOf(
  db: Database,
  deps: Deps,
  context: RequestContext,
  orderId: string,
  actor: OrderActor,
  mayAct: (tx: Transaction) => Promise<void> = async () => {},
): Promise<string[]> {
  const parcels = await withContext(db, systemFor(context), async (tx) => {
    await mayAct(tx)
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId))
    if (!order) throw missingOrder()
    const cancellable = await parcelsCancellableWithOrder(tx, [orderId])
    if (
      cancellable.size === 0 ||
      !canBeCancelled(order.status, await orderLines(tx, orderId), cancellable)
    ) {
      // Nothing to cancel at Shiprocket; the cancellation says why not.
      return []
    }
    return tx
      .select()
      .from(shipments)
      .where(inArray(shipments.id, [...cancellable]))
  })
  if (parcels.length === 0) return []
  if (!deps.shiprocket) {
    throw new NotConfiguredError(
      'Courier booking with Shiprocket is switched off here, so the pickup of this order cannot be cancelled; ask EcoKart',
    )
  }
  const done: string[] = []
  for (const parcel of parcels) {
    try {
      await deps.shiprocket.cancelOrder(parcel.providerOrderId!)
      done.push(parcel.id)
    } catch (error) {
      // Pickups already cancelled go back to the seller, who books again.
      await withContext(db, systemFor(context), async (tx) => {
        const order = await lockOrder(tx, orderId)
        await releasePickups(tx, order, done, actor)
      })
      if (error instanceof ShiprocketError && error.permanent) {
        throw new ConflictError(
          'The courier has already collected part of this order, so it can no longer be cancelled',
        )
      }
      throw error
    }
  }
  return done
}

/** Takes the lines of pickups cancelled at Shiprocket back to waiting. */
async function releasePickups(
  tx: Transaction,
  order: OrderRow,
  shipmentIds: readonly string[],
  actor: OrderActor,
): Promise<void> {
  for (const id of shipmentIds) {
    const [parcel] = await tx
      .select()
      .from(shipments)
      .where(eq(shipments.id, id))
      .for('update')
    if (parcel?.status !== 'dispatched') continue
    await releaseParcel(tx, order, parcel, {
      status: 'cancelled',
      eventType: 'courier_booking_cancelled',
      note: `${parcel.courierName} ${parcel.trackingNumber ?? ''} pickup cancelled with the order`,
      actor,
    })
  }
}

/**
 * Cancels some lines of a locked order that carries on with the rest: a
 * parcel the courier brought back undelivered, or a seller's lines not
 * dispatched in time. Their stock comes back, what they earned their seller
 * is taken back, a seller with nothing left in the order has their invoice
 * cancelled, the sellers and the buyer are emailed, and an administrator is
 * told what the buyer is owed for an online payment, or how much less cash
 * the courier collects (`uncollectedPaise` when it is not just the lines'
 * worth). The order completes once nothing else is on its way.
 */
export async function cancelLines(
  tx: Transaction,
  queue: JobQueue,
  order: OrderRow,
  lines: OrderItemRow[],
  change: {
    eventType: string
    note: string
    reason: string
    sellerKind: 'cancelled' | 'returned'
    ledgerWhy: string
    invoiceReason: string
    uncollectedPaise?: number
  },
): Promise<void> {
  if (lines.length === 0) return
  const actor: OrderActor = { role: 'system', userId: null }
  await lockStock(
    tx,
    lines.map((line) => line.variantId),
  )
  await giveBackStock(tx, lines)
  for (const line of lines) {
    await changeLineStatus(tx, {
      orderId: order.id,
      lineId: line.id,
      from: line.status,
      to: 'cancelled',
      actor,
      eventType: change.eventType,
      note: change.note,
    })
  }
  await reverseSales(tx, order.id, order.orderNumber, {
    lineIds: lines.map((line) => line.id),
    why: change.ledgerWhy,
  })
  await queueSellersCancelledEmails(tx, queue, order, lines, {
    kind: change.sellerKind,
    reason: change.reason,
  })
  const after = await orderLines(tx, order.id)
  for (const sellerId of new Set(lines.map((line) => line.sellerId))) {
    if (
      after
        .filter((line) => line.sellerId === sellerId)
        .every((line) => line.status === 'cancelled')
    ) {
      await cancelInvoices(tx, queue, {
        orderId: order.id,
        sellerId,
        reason: change.invoiceReason,
      })
    }
  }
  const worth = lines.reduce(
    (sum, line) => sum + line.lineTotalPaise - line.discountSharePaise,
    0,
  )
  const paid = (await paymentsOfOrder(tx, order.id)).some(
    (payment) =>
      payment.provider === 'razorpay' && payment.status === 'captured',
  )
  if (order.paymentMethod === 'cod') {
    await recordOrderEvent(tx, {
      orderId: order.id,
      actorRole: 'system',
      eventType: 'payment_needs_review',
      note: `${formatRupees(change.uncollectedPaise ?? worth)} of the cash on delivery will not be collected: ${change.note}`,
    })
  } else if (paid) {
    await recordOrderEvent(tx, {
      orderId: order.id,
      actorRole: 'system',
      eventType: 'payment_needs_refund',
      note: `Refund ${formatRupees(worth)} to the buyer in the Razorpay dashboard: ${change.note}`,
    })
  }
  if (order.buyerEmail) {
    await queueCancelledEmail(
      tx,
      queue,
      { userId: order.userId, email: order.buyerEmail },
      {
        orderNumber: order.orderNumber,
        buyerName: order.buyerName,
        placedAt: order.placedAt.toISOString(),
        cancelledBy: 'ecokart',
        reason: change.reason,
        lines: lines.map(shipped),
        partial: true,
        money: paid
          ? { kind: 'refund', amountPaise: worth }
          : { kind: 'nothing_charged' },
      },
    )
  }
  await completeIfDone(tx, order, actor)
}

/**
 * The buyer cancels their own order until the courier has collected
 * anything in it: `{ "reason"?: "Ordered the wrong size" }`.
 */
export async function cancelOwnOrder(
  db: Database,
  deps: Deps,
  context: RequestContext,
  orderId: string,
  input: unknown,
): Promise<BuyerOrderView> {
  if (context.role !== 'buyer') {
    throw new ForbiddenError('This needs a buyer account')
  }
  const { reason } = parseInput(
    buyerCancellation,
    input ?? {},
    'Those cancellation details are not valid',
  )
  if (!isUuid(orderId)) throw missingOrder()
  const actor: OrderActor = { role: 'buyer', userId: context.userId }
  // Checked before anything else, so a guess at another buyer's order id
  // says nothing and waits for nothing.
  const mustOwn = async (tx: Transaction) => {
    const [own] = await tx
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, context.userId)))
    if (!own) throw missingOrder()
  }
  const cancelledPickups = await cancelPickupsOf(
    db,
    deps,
    context,
    orderId,
    actor,
    mustOwn,
  )
  await withContext(db, systemFor(context), async (tx) => {
    await mustOwn(tx)
    const order = await lockOrder(tx, orderId)
    await releasePickups(tx, order, cancelledPickups, actor)
    await cancelBeforeDispatch(
      tx,
      deps.queue,
      order,
      actor,
      reason ?? 'Cancelled by the buyer',
    )
  })
  return withContext(db, context, (tx) =>
    getBuyerOrder(tx, context, deps.photos, orderId),
  )
}

/**
 * An administrator cancels an order on the buyer's behalf until the
 * courier has collected anything in it, for example when the seller cannot
 * supply it: `{ "reason": "..." }`.
 */
export async function cancelOrderAsAdmin(
  db: Database,
  deps: Deps,
  context: RequestContext,
  orderId: string,
  input: unknown,
  ip: string | null = null,
): Promise<AdminOrderView> {
  if (context.role !== 'admin') {
    throw new ForbiddenError('Only administrators can cancel orders for buyers')
  }
  const { reason } = parseInput(
    adminCancellation,
    input,
    'Those cancellation details are not valid',
  )
  if (!isUuid(orderId)) throw missingOrder()
  const actor: OrderActor = { role: 'admin', userId: context.userId }
  const cancelledPickups = await cancelPickupsOf(
    db,
    deps,
    context,
    orderId,
    actor,
  )
  await withContext(db, systemFor(context), async (tx) => {
    const order = await lockOrder(tx, orderId)
    await releasePickups(tx, order, cancelledPickups, actor)
    await cancelBeforeDispatch(tx, deps.queue, order, actor, reason)
    await recordAuditEntry(tx, {
      actorUserId: context.userId,
      actorRole: 'admin',
      action: 'order.cancel',
      entityType: 'order',
      entityId: orderId,
      before: { status: order.status },
      after: { status: 'cancelled', reason },
      ip,
    })
  })
  return withContext(db, context, (tx) =>
    getAdminOrder(tx, context, deps.photos, orderId),
  )
}

/* Refunds of cancelled orders (backend spec step 15). */

/**
 * The administrator records the refund of a paid online order that was
 * cancelled before dispatch, once they have made it in the Razorpay
 * dashboard: the whole payment, through the gateway or by bank transfer.
 * The sellers' ledger was already reversed when the order was cancelled.
 */
export async function recordCancellationRefund(
  db: Database,
  deps: Deps,
  context: RequestContext,
  orderId: string,
  input: unknown,
  ip: string | null = null,
): Promise<AdminOrderView> {
  if (context.role !== 'admin') {
    throw new ForbiddenError('Only administrators can record refunds')
  }
  const refund = parseInput(
    refundRecord,
    input,
    'That refund cannot be recorded',
  )
  if (!isUuid(orderId)) throw missingOrder()
  await withContext(db, systemFor(context), async (tx) => {
    const order = await lockOrder(tx, orderId)
    const paid = (await paymentsOfOrder(tx, order.id)).find(
      (payment) =>
        payment.provider === 'razorpay' && payment.status === 'captured',
    )
    if (order.status !== 'cancelled' || !paid) {
      throw new ConflictError(
        `Order ${order.orderNumber} has no refund due; refunds of returned items are recorded on the return`,
      )
    }
    const due = paid.amountPaise - (await refundedSoFar(tx, order.id))
    if (refund.amountPaise !== due) {
      throw new ValidationError('That refund cannot be recorded', [
        `amountPaise must be the ${formatRupees(due)} the buyer paid`,
      ])
    }
    await recordRefund(tx, {
      orderId: order.id,
      returnRequestId: null,
      amountPaise: refund.amountPaise,
      method: refund.method,
      providerRefundId:
        refund.method === 'gateway' ? refund.razorpayRefundId : null,
      note: refund.note ?? null,
      recordedBy: context.userId,
    })
    await recordOrderEvent(tx, {
      orderId: order.id,
      actorUserId: context.userId,
      actorRole: 'admin',
      eventType: 'refund_recorded',
      note: `${formatRupees(refund.amountPaise)} by ${refund.method === 'gateway' ? 'Razorpay' : 'bank transfer'}`,
    })
    if (order.buyerEmail) {
      await queueRefundRecordedEmail(
        tx,
        deps.queue,
        { userId: order.userId, email: order.buyerEmail },
        {
          orderNumber: order.orderNumber,
          buyerName: order.buyerName,
          amountPaise: refund.amountPaise,
          method: refund.method,
          lines: [],
        },
      )
    }
    await recordAuditEntry(tx, {
      actorUserId: context.userId,
      actorRole: 'admin',
      action: 'order.refund',
      entityType: 'order',
      entityId: order.id,
      after: { amountPaise: refund.amountPaise, method: refund.method },
      ip,
    })
  })
  return withContext(db, context, (tx) =>
    getAdminOrder(tx, context, deps.photos, orderId),
  )
}
