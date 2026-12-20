import { and, eq, isNotNull, lte } from 'drizzle-orm'
import { z } from 'zod'
import type { Transaction } from '../../db/client.ts'
import type { RequestContext } from '../../db/context.ts'
import {
  payoutBatchItems,
  payoutRuns,
  sellerLedgerEntries,
} from '../../db/schema/index.ts'
import { ConflictError, NotFoundError, ValidationError } from '../../errors.ts'
import { formatRupees } from '../../lib/money.ts'
import { uniqueViolation } from '../../lib/postgres.ts'
import { isUuid, parseInput, strictObject, text } from '../../lib/validation.ts'
import { recordAuditEntry } from '../audit/service.ts'
import { lockPayoutOrders } from '../orders/payout-eligibility.ts'
import {
  assertAdministrator,
  assertSellerExists,
  type Administrator,
} from './access.ts'
import { findBankAccount } from './bank-accounts.ts'
import { balanceOf, toEntryView } from './entries.ts'
import { findOpenPayoutReservation } from './payout-batches.ts'
import { eligiblePayoutBalances } from './payout-eligibility.ts'
import { readPayoutSchedule } from './payout-schedule.ts'
import { adjustmentInput, payoutInput, type LedgerEntryView } from './types.ts'

/*
 * Payouts and adjustments (design doc 5.9). An administrator pays a seller
 * by bank transfer outside EcoKart, then records it here with the bank's
 * reference; a mistake anywhere in the ledger is fixed with an adjustment.
 * Both are appended to the ledger and audited.
 */

const PAY = 'record payouts'
const batchPayoutInput = payoutInput.extend({
  action: z.literal('record'),
  confirmed: z.literal(true),
  bankVersion: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
})
const resolveInput = z.discriminatedUnion('action', [
  batchPayoutInput,
  strictObject({ action: z.literal('release'), reason: text(500) }),
])

export interface RecordedEntry {
  entry: LedgerEntryView
  /** The seller's balance after this entry. */
  balancePaise: number
}

/**
 * Records a bank transfer to the seller:
 * `{ amountPaise, reference }`. It must not be more than the seller's
 * balance, and goes to the bank account on file, whose row it locks first:
 * two payouts to one seller then run one after the other, so they cannot
 * both spend the same balance.
 */
export async function recordPayout(
  tx: Transaction,
  context: RequestContext,
  sellerId: string,
  input: unknown,
  ip?: string | null,
): Promise<RecordedEntry> {
  assertAdministrator(context, PAY)
  const payout = parseInput(
    payoutInput,
    input,
    'That payout cannot be recorded',
  )
  await assertSellerExists(tx, sellerId)
  const account = await findBankAccount(tx, sellerId, { lock: true })
  if (!account) {
    throw new ConflictError(
      'Enter the seller’s bank account before recording a payout',
    )
  }
  // A preparation cannot reserve this balance between the check and write.
  await readPayoutSchedule(tx, 'share')
  const reservation = await findOpenPayoutReservation(tx, context, sellerId)
  if (reservation)
    throw new ConflictError(
      'This seller has a payout reservation. Record the transfer from Admin Payouts.',
    )
  return appendPayout(tx, context, sellerId, payout, account, ip)
}

async function appendPayout(
  tx: Transaction,
  context: Administrator,
  sellerId: string,
  payout: z.output<typeof payoutInput>,
  account: { accountNumberLast4: string; ifsc: string },
  ip?: string | null,
  reservation?: { runId: string; itemId: string },
): Promise<RecordedEntry> {
  const duplicate = new ConflictError(
    `A payout with reference ${payout.reference} is already recorded for this seller`,
  )
  const [earlier] = await tx
    .select({ id: sellerLedgerEntries.id })
    .from(sellerLedgerEntries)
    .where(
      and(
        eq(sellerLedgerEntries.sellerId, sellerId),
        eq(sellerLedgerEntries.entryType, 'payout'),
        eq(sellerLedgerEntries.reference, payout.reference),
      ),
    )
  if (earlier) throw duplicate
  const balance = await balanceOf(tx, sellerId)
  if (payout.amountPaise > balance) {
    throw new ValidationError('That payout cannot be recorded', [
      `amountPaise must be at most the seller’s balance of ${formatRupees(Math.max(balance, 0))}`,
    ])
  }

  let row: typeof sellerLedgerEntries.$inferSelect | undefined
  try {
    ;[row] = await tx
      .insert(sellerLedgerEntries)
      .values({
        sellerId,
        entryType: 'payout',
        amountPaise: -payout.amountPaise,
        description: `Payout to account ending ${account.accountNumberLast4} (${account.ifsc})`,
        reference: payout.reference,
        createdBy: context.userId ?? null,
      })
      .returning()
  } catch (error) {
    // The lock makes this unreachable; the index is the backstop.
    if (
      uniqueViolation(error) === 'seller_ledger_entries_payout_reference_idx'
    ) {
      throw duplicate
    }
    throw error
  }
  const entry = toEntryView(row!)
  const balancePaise = balance - payout.amountPaise
  await recordAuditEntry(tx, {
    actorUserId: context.userId ?? null,
    actorRole: context.role,
    action: 'seller.payout.record',
    entityType: 'seller',
    entityId: sellerId,
    after: {
      entryId: entry.id,
      amountPaise: payout.amountPaise,
      reference: payout.reference,
      accountNumberLast4: account.accountNumberLast4,
      ifsc: account.ifsc,
      balancePaise,
      ...(reservation
        ? {
            payoutRunId: reservation.runId,
            payoutBatchItemId: reservation.itemId,
          }
        : {}),
    },
    ip,
  })
  return { entry, balancePaise }
}

export async function resolvePayoutBatchItem(
  tx: Transaction,
  context: RequestContext,
  runId: string,
  itemId: string,
  input: unknown,
  ip?: string | null,
) {
  assertAdministrator(context, 'reconcile payout batches')
  if (!isUuid(runId) || !isUuid(itemId))
    throw new NotFoundError('There is no payout reservation with that id')
  const resolution = parseInput(resolveInput, input, 'Check the payout details')
  const target = and(
    eq(payoutBatchItems.id, itemId),
    eq(payoutBatchItems.runId, runId),
  )
  const [item] = await tx
    .select({
      sellerId: payoutBatchItems.sellerId,
      cutoffAt: payoutRuns.cutoffAt,
    })
    .from(payoutBatchItems)
    .innerJoin(payoutRuns, eq(payoutRuns.id, payoutBatchItems.runId))
    .where(and(target, eq(payoutRuns.status, 'prepared')))
  if (!item)
    throw new NotFoundError(
      'There is no prepared payout reservation with that id',
    )
  const account =
    resolution.action === 'record'
      ? await findBankAccount(tx, item.sellerId, { lock: true })
      : null
  await readPayoutSchedule(tx, 'share')
  const [reservation] = await tx
    .select()
    .from(payoutBatchItems)
    .where(target)
    .for('update')
  if (!reservation)
    throw new NotFoundError('There is no payout reservation with that id')
  if (reservation.releasedAt) {
    if (resolution.action === 'record' && reservation.payoutEntryId !== null) {
      const [entry] = await tx
        .select()
        .from(sellerLedgerEntries)
        .where(eq(sellerLedgerEntries.id, reservation.payoutEntryId))
      if (
        entry?.reference === resolution.reference &&
        entry.amountPaise === -resolution.amountPaise
      ) {
        return { status: 'recorded' as const, entry: toEntryView(entry) }
      }
    }
    throw new ConflictError(
      'This payout reservation has already been closed. Refresh the batch to see its status.',
    )
  }

  if (resolution.action === 'release') {
    await tx
      .update(payoutBatchItems)
      .set({ releasedAt: new Date(), releaseReason: resolution.reason })
      .where(target)
    await recordAuditEntry(tx, {
      actorUserId: context.userId ?? null,
      actorRole: context.role,
      action: 'payout.reservation.release',
      entityType: 'payout_batch_item',
      entityId: itemId,
      after: {
        runId,
        sellerId: item.sellerId,
        amountPaise: reservation.amountPaise,
        reason: resolution.reason,
      },
      ip,
    })
    return { status: 'released' as const }
  }

  if (!account || account.version !== resolution.bankVersion) {
    throw new ConflictError(
      'Bank details have changed or are missing. Refresh the batch and verify the transfer destination.',
    )
  }
  const orderIds = await tx
    .selectDistinct({ id: sellerLedgerEntries.orderId })
    .from(sellerLedgerEntries)
    .where(
      and(
        eq(sellerLedgerEntries.sellerId, item.sellerId),
        lte(sellerLedgerEntries.createdAt, item.cutoffAt),
        isNotNull(sellerLedgerEntries.orderId),
      ),
    )
  await lockPayoutOrders(
    tx,
    orderIds.flatMap(({ id }) => (id ? [id] : [])),
  )
  const eligible = await eligiblePayoutBalances(tx, item.cutoffAt, [
    item.sellerId,
  ])
  const [funds] = await tx.select().from(eligible)
  const maximum = Math.min(
    reservation.amountPaise,
    Number(funds?.amountPaise ?? 0),
  )
  if (resolution.amountPaise > maximum) {
    throw new ConflictError(
      `The amount available for this reservation is ${formatRupees(maximum)}. Refresh the batch and check the transfer amount.`,
    )
  }
  const { entry } = await appendPayout(
    tx,
    context,
    item.sellerId,
    resolution,
    account,
    ip,
    { runId, itemId },
  )
  await tx
    .update(payoutBatchItems)
    .set({ releasedAt: new Date(), payoutEntryId: entry.id })
    .where(target)
  return { status: 'recorded' as const, entry }
}

/**
 * Corrects the seller's balance with a reason the seller sees:
 * `{ amountPaise, reason }`, positive to pay them more and negative to take
 * money back, for example a payout recorded with the wrong amount.
 */
export async function recordAdjustment(
  tx: Transaction,
  context: RequestContext,
  sellerId: string,
  input: unknown,
  ip?: string | null,
): Promise<RecordedEntry> {
  assertAdministrator(context, 'adjust seller balances')
  const adjustment = parseInput(
    adjustmentInput,
    input,
    'That adjustment cannot be recorded',
  )
  await assertSellerExists(tx, sellerId)
  // A negative correction must not change the balance during a payout check.
  await findBankAccount(tx, sellerId, { lock: true })
  const [row] = await tx
    .insert(sellerLedgerEntries)
    .values({
      sellerId,
      entryType: 'adjustment',
      amountPaise: adjustment.amountPaise,
      description: adjustment.reason,
      createdBy: context.userId ?? null,
    })
    .returning()
  const entry = toEntryView(row!)
  const balancePaise = await balanceOf(tx, sellerId)
  await recordAuditEntry(tx, {
    actorUserId: context.userId ?? null,
    actorRole: context.role,
    action: 'seller.ledger.adjust',
    entityType: 'seller',
    entityId: sellerId,
    after: {
      entryId: entry.id,
      amountPaise: adjustment.amountPaise,
      reason: adjustment.reason,
      balancePaise,
    },
    ip,
  })
  return { entry, balancePaise }
}
