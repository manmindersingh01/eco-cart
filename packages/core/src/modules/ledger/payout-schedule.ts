import { eq, sql } from 'drizzle-orm'
import type { Transaction } from '../../db/client.ts'
import { payoutSchedule } from '../../db/schema/index.ts'
import type { SettingValue } from '../settings/definitions.ts'

export async function readPayoutSchedule(
  tx: Transaction,
  lock?: 'update' | 'share',
) {
  const query = tx.select().from(payoutSchedule).where(eq(payoutSchedule.id, 1))
  const [schedule] = await (lock ? query.for(lock) : query)
  if (!schedule) throw new Error('The payout schedule row is missing')
  return schedule
}

/** Called only after verified settings approval, in the same transaction. */
export async function setPayoutCadence(
  tx: Transaction,
  days: SettingValue<'payout_interval_days'>,
  now = new Date(),
): Promise<void> {
  const schedule = await readPayoutSchedule(tx, 'update')
  if (schedule.intervalDays === days) return
  await tx
    .update(payoutSchedule)
    .set({
      intervalDays: days,
      nextRunAt: sql`(date_trunc('day', ${now.toISOString()}::timestamptz AT TIME ZONE 'Asia/Kolkata') + make_interval(days => ${days}, hours => 9)) AT TIME ZONE 'Asia/Kolkata'`,
    })
    .where(eq(payoutSchedule.id, 1))
}
