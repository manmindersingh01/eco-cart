import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Transaction } from '../../db/client.ts'
import {
  orderItems,
  shipments,
  shipmentTrackingEvents,
} from '../../db/schema/index.ts'
import { courierOutcome } from '../../lib/shiprocket.ts'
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
