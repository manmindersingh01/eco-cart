import type { PgBoss } from 'pg-boss'
import type { Database } from '../../db/client.ts'
import type { QueueDefinition } from '../../lib/queue.ts'
import { duePayoutRuns, preparePayoutRun } from './payout-batches.ts'

export const PREPARE_PAYOUTS_QUEUE = 'ledger.prepare-payouts'

export const payoutQueues: QueueDefinition[] = [
  {
    name: PREPARE_PAYOUTS_QUEUE,
    options: {
      retryLimit: 0,
      expireInSeconds: 180,
      deleteAfterSeconds: 7 * 86_400,
    },
  },
]

export async function registerPayoutJobs(
  boss: PgBoss,
  db: Database,
): Promise<void> {
  await boss.schedule(PREPARE_PAYOUTS_QUEUE, '* * * * *', null, {
    tz: 'Asia/Kolkata',
    missed: 'once',
  })
  await boss.work(PREPARE_PAYOUTS_QUEUE, async () => {
    const ids = await db.transaction((tx) => duePayoutRuns(tx, new Date()))
    for (const id of ids) {
      await db.transaction((tx) => preparePayoutRun(tx, id, new Date()))
    }
  })
}
