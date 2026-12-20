import { and, eq, exists, inArray, lt, lte } from 'drizzle-orm'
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
        ),
      ),
  )
}
