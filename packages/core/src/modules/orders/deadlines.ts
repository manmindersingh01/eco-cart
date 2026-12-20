import { and, asc, eq, exists, lt } from 'drizzle-orm'
import type { Database } from '../../db/client.ts'
import { withContext } from '../../db/context.ts'
import { orderItems, orders } from '../../db/schema/index.ts'
import type { JobQueue, QueueDefinition } from '../../lib/queue.ts'
import { getSetting } from '../settings/service.ts'
import { cancelLines, cancelWholeOrder } from './fulfilment.ts'
import { lockOrder, orderLines, type OrderActor } from './service.ts'

/*
 * Dispatch deadlines (design doc 6.4, decided 20 December 2026): a
 * confirmed order gives its sellers `dispatch_days` to mark their lines
 * ready to ship or dispatch them. Lines still waiting
 * `late_dispatch_cancel_days` after that are cancelled, as on other
 * marketplaces: the whole order when nothing in it was dispatched, or only
 * the late seller's lines when another seller's parcel is on its way.
 */

export const CANCEL_LATE_DISPATCH_QUEUE = 'orders.cancel-late-dispatch'

export const deadlineQueues: QueueDefinition[] = [
  {
    // The next run half an hour later does the same work, so a failed run
    // is not retried.
    name: CANCEL_LATE_DISPATCH_QUEUE,
    options: {
      retryLimit: 0,
      expireInSeconds: 25 * 60,
      deleteAfterSeconds: 24 * 60 * 60,
    },
  },
]

/** Orders one run looks at, at most; the next run takes the rest. */
const BATCH = 100

const SYSTEM_ACTOR: OrderActor = { role: 'system', userId: null }

const indiaDay = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
})

/** The day a dispatch-by moment ends: the end of 22 Dec is 22 Dec. */
export const dispatchDay = (dispatchBy: Date) =>
  indiaDay.format(new Date(dispatchBy.getTime() - 1))

/**
 * Cancels what was not dispatched in time, one order per transaction after
 * taking its lock, so a seller marking the order ready to ship at the same
 * moment either wins or finds the lines cancelled. Returns the numbers of
 * the orders it changed.
 */
export async function cancelLateDispatches(
  db: Database,
  queue: JobQueue,
  now: Date = new Date(),
): Promise<string[]> {
  const system = { role: 'system' as const }
  const graceDays = await withContext(db, system, (tx) =>
    getSetting(tx, 'late_dispatch_cancel_days'),
  )
  const cutoff = new Date(now.getTime() - graceDays * 24 * 60 * 60 * 1000)
  const due = await withContext(db, system, (tx) =>
    tx
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.status, 'confirmed'),
          lt(orders.dispatchBy, cutoff),
          exists(
            tx
              .select({ id: orderItems.id })
              .from(orderItems)
              .where(
                and(
                  eq(orderItems.orderId, orders.id),
                  eq(orderItems.status, 'confirmed'),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(orders.dispatchBy), asc(orders.id))
      .limit(BATCH),
  )
  const changed: string[] = []
  for (const { id } of due) {
    const done = await withContext(db, system, async (tx) => {
      const order = await lockOrder(tx, id)
      if (
        order.status !== 'confirmed' ||
        !order.dispatchBy ||
        order.dispatchBy >= cutoff
      ) {
        return false
      }
      const lines = await orderLines(tx, id)
      const late = lines.filter((line) => line.status === 'confirmed')
      if (late.length === 0) return false
      const reason = `The seller did not dispatch it by ${dispatchDay(order.dispatchBy)}`
      const open = lines.filter((line) => line.status !== 'cancelled')
      if (late.length === open.length) {
        await cancelWholeOrder(tx, queue, order, lines, SYSTEM_ACTOR, {
          reason,
          invoiceReason: `Cancelled by EcoKart: ${reason}`,
          ledgerWhy: 'cancelled: not dispatched in time',
        })
      } else {
        await cancelLines(tx, queue, order, late, {
          eventType: 'not_dispatched_in_time',
          note: reason,
          reason,
          sellerKind: 'cancelled',
          ledgerWhy: 'cancelled: not dispatched in time',
          invoiceReason: `Cancelled by EcoKart: ${reason}`,
        })
      }
      return true
    })
    if (done) {
      const [row] = await withContext(db, system, (tx) =>
        tx
          .select({ orderNumber: orders.orderNumber })
          .from(orders)
          .where(eq(orders.id, id)),
      )
      changed.push(row!.orderNumber)
    }
  }
  return changed
}
