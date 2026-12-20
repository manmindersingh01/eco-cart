import { inArray, sql } from 'drizzle-orm'
import type { Transaction } from '../../db/client.ts'
import { sellerLedgerEntries } from '../../db/schema/index.ts'
import { NotConfiguredError } from '../../errors.ts'
import { hasMatureDelivery } from '../orders/payout-eligibility.ts'
import { hasOpenReturn } from '../returns/payout-holds.ts'
import { getSetting } from '../settings/service.ts'

const DAY_MS = 86_400_000

/** Funds earned by the cutoff, reduced by current holds and debits. */
export async function eligiblePayoutBalances(
  tx: Transaction,
  cutoff: Date,
  sellerIds?: string[],
) {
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
    .where(sellerIds ? inArray(sellerId, sellerIds) : undefined)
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
  return tx
    .select({
      sellerId: lineFunds.sellerId,
      amountPaise: amount.as('eligible_paise'),
    })
    .from(lineFunds)
    .groupBy(lineFunds.sellerId)
    .having(sql`${amount} > 0`)
    .as('eligible_balances')
}
