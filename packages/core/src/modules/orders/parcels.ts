import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Transaction } from '../../db/client.ts'
import {
  orderItems,
  shipments,
  shipmentTrackingEvents,
} from '../../db/schema/index.ts'
import { courierOutcome } from '../../lib/shiprocket.ts'
import { recordOrderEvent, type OrderActor, type OrderRow } from './service.ts'
import {
  oneOf,
  SHIPMENT_STATUSES,
  type ParcelView,
  type SellerParcelView,
  type ShipmentView,
  type TrackingEventView,
} from './types.ts'

/*
 * How parcels look on order pages (design doc 6.4, backend spec step 21):
 * the shipment itself, the lines in it, and what the courier reported.
 */

export type ShipmentRow = typeof shipments.$inferSelect

export function shipmentViewOf(row: ShipmentRow): ShipmentView {
  const status = oneOf(SHIPMENT_STATUSES, row.status)
  if (!status) throw new Error(`Unexpected shipment status ${row.status}`)
  return {
    id: row.id,
    provider: row.provider === 'shiprocket' ? 'shiprocket' : 'manual',
    courierName: row.courierName,
    trackingNumber: row.trackingNumber,
    trackingUrl: row.trackingUrl,
    status,
    courierStatus: row.courierStatus,
    courierStatusAt: row.courierStatusAt,
    dispatchedAt: row.dispatchedAt,
    pickedUpAt: row.pickedUpAt,
    deliveredAt: row.deliveredAt,
  }
}

/**
 * The courier has not collected the parcel yet, so its booking can still be
 * cancelled. The latest report with a status code decides; Shiprocket's
 * words stand in before any report came.
 */
export function canCancelCourierBooking(
  row: Pick<ShipmentRow, 'provider' | 'status' | 'courierStatus'>,
  latestCode: number | null,
): boolean {
  return (
    row.provider === 'shiprocket' &&
    row.status === 'dispatched' &&
    courierOutcome({
      status: row.courierStatus ?? 'PICKUP SCHEDULED',
      statusCode: latestCode,
    }) === 'awaiting_pickup'
  )
}

/**
 * The parcels of an order, oldest first: only `sellerId`'s when given, and
 * for the buyer (`forBuyer`) only those carrying items, without bookings
 * that failed or were cancelled.
 */
export async function parcelsOf(
  tx: Transaction,
  orderId: string,
  options: { sellerId?: string; forBuyer?: boolean } = {},
): Promise<SellerParcelView[]> {
  const rows = await tx
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.orderId, orderId),
        options.sellerId ? eq(shipments.sellerId, options.sellerId) : undefined,
        options.forBuyer
          ? inArray(shipments.status, [
              'booking',
              'dispatched',
              'delivered',
              'returned',
            ])
          : undefined,
      ),
    )
    .orderBy(asc(shipments.createdAt), asc(shipments.id))
  if (rows.length === 0) return []
  const ids = rows.map((row) => row.id)
  const lines = await tx
    .select({ id: orderItems.id, shipmentId: orderItems.shipmentId })
    .from(orderItems)
    .where(inArray(orderItems.shipmentId, ids))
    .orderBy(asc(orderItems.lineNumber), asc(orderItems.id))
  const reports = await tx
    .select()
    .from(shipmentTrackingEvents)
    .where(inArray(shipmentTrackingEvents.shipmentId, ids))
    .orderBy(
      asc(shipmentTrackingEvents.shipmentId),
      sql`${shipmentTrackingEvents.happenedAt} asc nulls last`,
      asc(shipmentTrackingEvents.id),
    )
  const reportsOf = Map.groupBy(reports, (report) => report.shipmentId)
  const linesOf = Map.groupBy(lines, (line) => line.shipmentId)
  return rows.map((row) => {
    const own = reportsOf.get(row.id) ?? []
    const latestCode =
      own.findLast((report) => report.statusCode !== null)?.statusCode ?? null
    return {
      ...shipmentViewOf(row),
      sellerId: row.sellerId,
      lineIds: (linesOf.get(row.id) ?? []).map((line) => line.id),
      tracking: own.map((report): TrackingEventView => ({
        status: report.courierStatus,
        location: report.location,
        happenedAt: report.happenedAt,
      })),
      weightGrams: row.weightGrams,
      lengthCm: row.lengthCm,
      breadthCm: row.breadthCm,
      heightCm: row.heightCm,
      collectPaise: row.collectPaise,
      failureReason: row.failureReason,
      labelReady: row.labelStorageKey !== null,
      canCancelBooking: canCancelCourierBooking(row, latestCode),
      cancelledAt: row.cancelledAt,
      returnedAt: row.returnedAt,
    }
  })
}

/** The buyer's parcels: what a seller or administrator sees, less their notes. */
export async function buyerParcelsOf(
  tx: Transaction,
  orderId: string,
): Promise<ParcelView[]> {
  return (await parcelsOf(tx, orderId, { forBuyer: true })).map(
    ({
      id,
      provider,
      courierName,
      trackingNumber,
      trackingUrl,
      status,
      courierStatus,
      courierStatusAt,
      dispatchedAt,
      pickedUpAt,
      deliveredAt,
      lineIds,
      tracking,
    }) => ({
      id,
      provider,
      courierName,
      trackingNumber,
      trackingUrl,
      status,
      courierStatus,
      courierStatusAt,
      dispatchedAt,
      pickedUpAt,
      deliveredAt,
      lineIds,
      tracking,
    }),
  )
}

/**
 * The Shiprocket parcels of `orderIds` that wait for the courier: booked or
 * being booked, not yet collected. Their lines are ready to ship.
 */
export async function parcelsAwaitingPickup(
  tx: Transaction,
  orderIds: readonly string[],
): Promise<Set<string>> {
  if (orderIds.length === 0) return new Set()
  const rows = await tx
    .select({ id: shipments.id })
    .from(shipments)
    .where(
      and(
        inArray(shipments.orderId, [...orderIds]),
        eq(shipments.provider, 'shiprocket'),
        inArray(shipments.status, ['booking', 'dispatched']),
        isNull(shipments.pickedUpAt),
      ),
    )
  return new Set(rows.map((row) => row.id))
}

/**
 * Takes a parcel's lines back to waiting for dispatch, unlinked from it,
 * and closes the parcel: its booking failed, or was cancelled before the
 * courier collected it.
 */
export async function releaseParcel(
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

/** The latest status code the courier reported for a parcel. */
export async function latestStatusCode(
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

/**
 * The Shiprocket parcels of `orderIds` that can still be cancelled with
 * their order: booked, and not yet collected by the courier.
 */
export async function parcelsCancellableWithOrder(
  tx: Transaction,
  orderIds: readonly string[],
): Promise<Set<string>> {
  if (orderIds.length === 0) return new Set()
  const rows = await tx
    .select()
    .from(shipments)
    .where(
      and(
        inArray(shipments.orderId, [...orderIds]),
        eq(shipments.provider, 'shiprocket'),
        eq(shipments.status, 'dispatched'),
        isNull(shipments.pickedUpAt),
      ),
    )
  const cancellable = new Set<string>()
  for (const row of rows) {
    if (canCancelCourierBooking(row, await latestStatusCode(tx, row.id))) {
      cancellable.add(row.id)
    }
  }
  return cancellable
}
