import { and, asc, eq, exists, inArray, lt, lte, or } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { Transaction } from '../../db/client.ts'
import { orderItems, orders, shipments } from '../../db/schema/index.ts'

/** The buyer paid by cutoff, and the line had time to clear its return window. */
export function hasMatureDelivery(
  tx: Transaction,
  lineId: AnyPgColumn,
  cutoff: Date,
  deliveredBy: Date,
) {
  return exists(
    tx
      .select({ id: orderItems.id })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(shipments, eq(shipments.id, orderItems.shipmentId))
      .where(
        and(
          eq(orderItems.id, lineId),
          inArray(orderItems.status, ['delivered', 'returned']),
          lte(orders.paidAt, cutoff),
          lt(shipments.deliveredAt, deliveredBy),
          or(
            eq(orders.paymentMethod, 'razorpay'),
            eq(shipments.provider, 'shiprocket'),
          ),
        ),
      ),
  )
}

/** Returns and cancellation use the same order rows as their write locks. */
export async function lockPayoutOrders(tx: Transaction, orderIds: string[]) {
  if (!orderIds.length) return
  await tx
    .select({ id: orders.id })
    .from(orders)
    .where(inArray(orders.id, orderIds))
    .orderBy(asc(orders.id))
    .for('update')
}
