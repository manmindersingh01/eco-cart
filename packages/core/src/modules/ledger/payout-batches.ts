import { and, asc, desc, eq, isNull, lte, notExists, sql } from 'drizzle-orm'
import type { Transaction } from '../../db/client.ts'
import type { RequestContext } from '../../db/context.ts'
import {
  payoutBatchItems,
  payoutRuns,
  payoutSchedule,
  sellerBankAccounts,
  sellerLedgerEntries,
} from '../../db/schema/index.ts'
import {
  ConflictError,
  NotConfiguredError,
  NotFoundError,
} from '../../errors.ts'
import {
  afterCursor,
  exactTime,
  newestFirstCursor,
  toPage,
} from '../../lib/pagination.ts'
import { isUuid } from '../../lib/validation.ts'
import { recordAuditEntry } from '../audit/service.ts'
import { hasMatureDelivery } from '../orders/payout-eligibility.ts'
import { hasOpenReturn } from '../returns/payout-holds.ts'
import { getSetting } from '../settings/service.ts'
import { assertAdministrator } from './access.ts'
import { readPayoutSchedule } from './payout-schedule.ts'

const DAY_MS = 86_400_000
const RETRY_DELAY_MS = 5 * 60_000

/** Create at most one catch-up run and find preparations due for an attempt. */
export async function duePayoutRuns(
  tx: Transaction,
  now: Date,
): Promise<string[]> {
  const schedule = await readPayoutSchedule(tx, true)
  if (schedule.nextRunAt <= now) {
    const intervalMs = schedule.intervalDays * DAY_MS
    const firstDue = schedule.nextRunAt.getTime()
    const cutoff =
      firstDue +
      Math.floor((now.getTime() - firstDue) / intervalMs) * intervalMs
    await tx
      .insert(payoutRuns)
      .values({ cutoffAt: new Date(cutoff), nextAttemptAt: now })
      .onConflictDoNothing({ target: payoutRuns.cutoffAt })
    await tx
      .update(payoutSchedule)
      .set({ nextRunAt: new Date(cutoff + intervalMs) })
      .where(eq(payoutSchedule.id, 1))
  }
  const rows = await tx
    .select({ id: payoutRuns.id })
    .from(payoutRuns)
    .where(
      and(eq(payoutRuns.status, 'pending'), lte(payoutRuns.nextAttemptAt, now)),
    )
    .orderBy(asc(payoutRuns.nextAttemptAt), asc(payoutRuns.id))
    .limit(10)
  return rows.map(({ id }) => id)
}

/** Balance available as of the cutoff, reduced by current holds and debits. */
async function reservePayouts(
  tx: Transaction,
  runId: string,
  cutoff: Date,
): Promise<void> {
  let returnDays: number | undefined
  try {
    returnDays = await getSetting(tx, 'return_window_days')
  } catch (error) {
    if (!(error instanceof NotConfiguredError)) throw error
  }
  const { amountPaise, createdAt, entryType, orderItemId, sellerId } =
    sellerLedgerEntries
  const cutoffValue = sql`${cutoff.toISOString()}::timestamptz`
  const lineFunds = tx
    .select({
      sellerId,
      lineId: orderItemId,
      amount: sql<string>`case when ${orderItemId} is null then
      sum(case when ${amountPaise} < 0 or (${entryType} = 'adjustment' and ${createdAt} <= ${cutoffValue}) then ${amountPaise} else 0 end)
      else least(sum(${amountPaise}), coalesce(sum(${amountPaise}) filter (where ${createdAt} <= ${cutoffValue}), 0)) end`.as(
        'amount',
      ),
    })
    .from(sellerLedgerEntries)
    .groupBy(sellerId, orderItemId)
    .as('line_funds')

  const mature =
    returnDays === undefined
      ? sql`false`
      : hasMatureDelivery(
          tx,
          lineFunds.lineId,
          cutoff,
          new Date(cutoff.getTime() - returnDays * DAY_MS),
        )
  const amount = sql<string>`sum(case when ${lineFunds.lineId} is null or ${lineFunds.amount} <= 0
    or (${mature} and not ${hasOpenReturn(tx, lineFunds.lineId)})
    then ${lineFunds.amount} else 0 end)`
  const balances = tx
    .select({
      runId: sql<string>`${runId}::uuid`,
      sellerId: lineFunds.sellerId,
      amountPaise: sql<number>`${amount}::bigint`,
    })
    .from(lineFunds)
    .innerJoin(
      sellerBankAccounts,
      eq(sellerBankAccounts.sellerId, lineFunds.sellerId),
    )
    .where(
      notExists(
        tx
          .select({ id: payoutBatchItems.id })
          .from(payoutBatchItems)
          .where(
            and(
              eq(payoutBatchItems.sellerId, lineFunds.sellerId),
              isNull(payoutBatchItems.releasedAt),
            ),
          ),
      ),
    )
    .groupBy(lineFunds.sellerId)
    .having(sql`${amount} > 0`)

  // Keep the select and insert in one statement so eligibility and ledger
  // changes are read from the same database snapshot.
  await tx.execute(
    sql`insert into ${payoutBatchItems} (run_id, seller_id, amount_paise) ${balances}`,
  )
}

export async function preparePayoutRun(
  tx: Transaction,
  id: string,
  now: Date,
): Promise<void> {
  // Serialise allocation across both workers and different cutoffs.
  await readPayoutSchedule(tx, true)
  const [run] = await tx
    .select()
    .from(payoutRuns)
    .where(eq(payoutRuns.id, id))
    .for('update')
  if (
    run?.status !== 'pending' ||
    !run.nextAttemptAt ||
    run.nextAttemptAt > now
  )
    return
  const attempts = run.attempts + 1
  try {
    // A SQL error aborts the savepoint, leaving the outer transaction free to
    // record the failed attempt and hand the run back to the minute job.
    await tx.transaction(async (attempt) => {
      await reservePayouts(attempt, id, run.cutoffAt)
      await attempt
        .update(payoutRuns)
        .set({
          status: 'prepared',
          attempts,
          nextAttemptAt: null,
          preparedAt: now,
        })
        .where(eq(payoutRuns.id, id))
    })
  } catch (error) {
    console.error(
      `Payout batch ${id} could not be prepared`,
      error instanceof Error ? error.name : 'Unknown error',
    )
    await tx
      .update(payoutRuns)
      .set({
        attempts,
        status: attempts === 1 ? 'pending' : 'failed',
        nextAttemptAt:
          attempts === 1 ? new Date(now.getTime() + RETRY_DELAY_MS) : null,
      })
      .where(eq(payoutRuns.id, id))
  }
}

export async function retryPayoutRun(
  tx: Transaction,
  context: RequestContext,
  id: string,
  ip?: string | null,
): Promise<void> {
  assertAdministrator(context, 'retry payout batches')
  if (!isUuid(id))
    throw new NotFoundError('There is no payout run with that id')
  const [run] = await tx
    .select()
    .from(payoutRuns)
    .where(eq(payoutRuns.id, id))
    .for('update')
  if (!run) throw new NotFoundError('There is no payout run with that id')
  if (run.status !== 'failed')
    throw new ConflictError('Only failed payout runs can be retried')
  await tx
    .update(payoutRuns)
    .set({ status: 'pending', nextAttemptAt: new Date() })
    .where(eq(payoutRuns.id, id))
  await recordAuditEntry(tx, {
    actorUserId: context.userId ?? null,
    actorRole: context.role,
    action: 'payout.run.retry',
    entityType: 'payout_run',
    entityId: id,
    before: { status: run.status, attempts: run.attempts },
    after: { status: 'pending' },
    ip,
  })
}

export async function getPayoutSchedule(
  tx: Transaction,
  context: RequestContext,
  cursor?: string,
) {
  assertAdministrator(context, 'view the payout schedule')
  const schedule = await readPayoutSchedule(tx)
  const limit = 5
  const count = tx
    .select({ value: sql<number>`count(*)::integer` })
    .from(payoutBatchItems)
    .where(eq(payoutBatchItems.runId, payoutRuns.id))
  const rows = await tx
    .select({
      id: payoutRuns.id,
      cutoffAt: payoutRuns.cutoffAt,
      status: payoutRuns.status,
      attempts: payoutRuns.attempts,
      nextAttemptAt: payoutRuns.nextAttemptAt,
      sellerCount: sql<number>`(${count})`,
      cursorTime: exactTime(payoutRuns.cutoffAt),
    })
    .from(payoutRuns)
    .where(
      cursor
        ? afterCursor(cursor, payoutRuns.cutoffAt, payoutRuns.id)
        : undefined,
    )
    .orderBy(desc(payoutRuns.cutoffAt), desc(payoutRuns.id))
    .limit(limit + 1)
  const history = toPage(
    rows,
    limit,
    ({ cursorTime: _cursor, ...run }) => run,
    newestFirstCursor,
  )
  return {
    intervalDays: schedule.intervalDays,
    nextRunAt: schedule.nextRunAt,
    ...history,
  }
}
