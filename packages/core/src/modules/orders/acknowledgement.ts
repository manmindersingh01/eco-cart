import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm'
import type { Transaction } from '../../db/client.ts'
import type { RequestContext } from '../../db/context.ts'
import {
  orderAcknowledgements,
  orderItems,
  orders,
} from '../../db/schema/index.ts'
import { ConflictError, ForbiddenError, NotFoundError } from '../../errors.ts'
import { isUuid } from '../../lib/validation.ts'
import { recordOrderEvent } from './service.ts'

export async function orderAcknowledgementsFor(
  tx: Transaction,
  orderIds: string[],
) {
  if (!orderIds.length) return []
  return tx
    .select()
    .from(orderAcknowledgements)
    .where(inArray(orderAcknowledgements.orderId, orderIds))
}

export async function acknowledgeSellerOrder(
  tx: Transaction,
  context: RequestContext,
  orderId: string,
): Promise<Date> {
  if (context.role !== 'seller')
    throw new ForbiddenError('This needs a seller account')
  const missing = new NotFoundError('There is no order with that id')
  if (!isUuid(orderId)) throw missing
  const { sellerId, userId } = context
  const lines = await tx
    .select({
      id: orderItems.id,
      lineStatus: orderItems.status,
      orderStatus: orders.status,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(
      and(eq(orderItems.orderId, orderId), eq(orderItems.sellerId, sellerId)),
    )
    .orderBy(asc(orderItems.lineNumber), asc(orderItems.id))
  if (!lines.length) throw missing
  const read = async () => {
    const [row] = await tx
      .select({ date: orderAcknowledgements.createdAt })
      .from(orderAcknowledgements)
      .where(
        and(
          eq(orderAcknowledgements.orderId, orderId),
          eq(orderAcknowledgements.sellerId, sellerId),
        ),
      )
    return row?.date
  }
  const existing = await read()
  if (existing) return existing
  const active = lines.find((line) => line.lineStatus !== 'cancelled')
  if (!active || active.orderStatus !== 'confirmed') {
    throw new ConflictError('Only active, confirmed orders can be acknowledged')
  }

  // Inserting from the current eligible line avoids a stale write if it
  // becomes cancelled between the permission check and the insert.
  const [stored] = await tx
    .insert(orderAcknowledgements)
    .select(
      tx
        .select({
          orderId: orderItems.orderId,
          sellerId: orderItems.sellerId,
          actorUserId: sql<string>`${userId}::uuid`.as('actor_user_id'),
          createdAt: sql<Date>`now()`.as('created_at'),
        })
        .from(orderItems)
        .innerJoin(orders, eq(orders.id, orderItems.orderId))
        .where(
          and(
            eq(orderItems.id, active.id),
            eq(orderItems.sellerId, sellerId),
            ne(orderItems.status, 'cancelled'),
            eq(orders.status, 'confirmed'),
          ),
        ),
    )
    .onConflictDoNothing()
    .returning({ date: orderAcknowledgements.createdAt })
  if (!stored) {
    const date = await read()
    if (date) return date
    throw new ConflictError('This order is no longer available to acknowledge')
  }
  await recordOrderEvent(tx, {
    orderId,
    orderItemId: active.id,
    actorUserId: userId,
    actorRole: 'seller',
    eventType: 'seller_acknowledged',
  })
  return stored.date
}
