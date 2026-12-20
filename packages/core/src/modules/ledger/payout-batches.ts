import {
  and,
  asc,
  desc,
  eq,
  gt,
  isNull,
  lte,
  notExists,
  sql,
} from 'drizzle-orm'
import type { Transaction } from '../../db/client.ts'
import type { RequestContext } from '../../db/context.ts'
import {
  payoutBatchItems,
  payoutRuns,
  payoutSchedule,
  sellerBankAccounts,
  sellerLedgerEntries,
} from '../../db/schema/index.ts'
import { ConflictError, NotFoundError, ValidationError } from '../../errors.ts'
import {
  afterCursor,
  exactTime,
  newestFirstCursor,
  toPage,
} from '../../lib/pagination.ts'
import { isUuid } from '../../lib/validation.ts'
import { recordAuditEntry } from '../audit/service.ts'
import { getSellerLabels } from '../sellers/service.ts'
import { eligiblePayoutBalances } from './payout-eligibility.ts'
import { assertAdministrator } from './access.ts'
import { readPayoutSchedule } from './payout-schedule.ts'

const DAY_MS = 86_400_000
const RETRY_DELAY_MS = 5 * 60_000

/** Create at most one catch-up run and find preparations due for an attempt. */
export async function duePayoutRuns(
  tx: Transaction,
  now: Date,
): Promise<string[]> {
  const schedule = await readPayoutSchedule(tx, 'update')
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

/** Reserve a seller once across all outstanding batches. */
async function reservePayouts(
  tx: Transaction,
  runId: string,
  cutoff: Date,
): Promise<void> {
  const eligible = await eligiblePayoutBalances(tx, cutoff)
  const balances = tx
    .select({
      runId: sql<string>`${runId}::uuid`,
      sellerId: eligible.sellerId,
      amountPaise: sql<number>`${eligible.amountPaise}::bigint`,
    })
    .from(eligible)
    .innerJoin(
      sellerBankAccounts,
      eq(sellerBankAccounts.sellerId, eligible.sellerId),
    )
    .where(
      notExists(
        tx
          .select({ id: payoutBatchItems.id })
          .from(payoutBatchItems)
          .where(
            and(
              eq(payoutBatchItems.sellerId, eligible.sellerId),
              isNull(payoutBatchItems.releasedAt),
            ),
          ),
      ),
    )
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
  await readPayoutSchedule(tx, 'update')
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

export async function findOpenPayoutReservation(
  tx: Transaction,
  context: RequestContext,
  sellerId: string,
) {
  assertAdministrator(context, 'view payout reservations')
  const [reservation] = await tx
    .select({ id: payoutBatchItems.id, runId: payoutBatchItems.runId })
    .from(payoutBatchItems)
    .where(
      and(
        eq(payoutBatchItems.sellerId, sellerId),
        isNull(payoutBatchItems.releasedAt),
      ),
    )
  return reservation ?? null
}

export async function getPayoutBatch(
  tx: Transaction,
  context: RequestContext,
  runId: string,
  cursor?: string,
) {
  assertAdministrator(context, 'view payout batches')
  if (!isUuid(runId))
    throw new NotFoundError('There is no payout batch with that id')
  if (cursor && !isUuid(cursor))
    throw new ValidationError('That page cursor is not valid')
  const [run] = await tx
    .select()
    .from(payoutRuns)
    .where(and(eq(payoutRuns.id, runId), eq(payoutRuns.status, 'prepared')))
  if (!run)
    throw new NotFoundError('There is no prepared payout batch with that id')

  const limit = 10
  const rows = await tx
    .select({
      id: payoutBatchItems.id,
      sellerId: payoutBatchItems.sellerId,
      amountPaise: payoutBatchItems.amountPaise,
      releasedAt: payoutBatchItems.releasedAt,
      releaseReason: payoutBatchItems.releaseReason,
      payout: {
        reference: sellerLedgerEntries.reference,
        amountPaise: sellerLedgerEntries.amountPaise,
      },
      bank: {
        last4: sellerBankAccounts.accountNumberLast4,
        ifsc: sellerBankAccounts.ifsc,
      },
      bankVersion: exactTime(sellerBankAccounts.updatedAt),
    })
    .from(payoutBatchItems)
    .leftJoin(
      sellerLedgerEntries,
      eq(sellerLedgerEntries.id, payoutBatchItems.payoutEntryId),
    )
    .leftJoin(
      sellerBankAccounts,
      eq(sellerBankAccounts.sellerId, payoutBatchItems.sellerId),
    )
    .where(
      and(
        eq(payoutBatchItems.runId, runId),
        cursor ? gt(payoutBatchItems.sellerId, cursor) : undefined,
      ),
    )
    .orderBy(asc(payoutBatchItems.sellerId))
    .limit(limit + 1)

  const visible = rows.slice(0, limit)
  const labels = await getSellerLabels(
    tx,
    visible.map((row) => row.sellerId),
  )
  const eligible = await eligiblePayoutBalances(
    tx,
    run.cutoffAt,
    visible.filter((row) => !row.releasedAt).map((row) => row.sellerId),
  )
  const funds = new Map(
    (await tx.select().from(eligible)).map((row) => [
      row.sellerId,
      Number(row.amountPaise),
    ]),
  )
  return {
    cutoffAt: run.cutoffAt,
    ...toPage(
      rows,
      limit,
      (row) => ({
        ...row,
        sellerName: labels.get(row.sellerId)?.displayName ?? 'Seller',
        availablePaise: row.bank
          ? Math.min(row.amountPaise, funds.get(row.sellerId) ?? 0)
          : 0,
      }),
      (row) => row.sellerId,
    ),
  }
}
