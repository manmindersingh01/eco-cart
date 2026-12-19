import type { PgBoss } from 'pg-boss'
import type { Database } from '../../db/client.ts'
import { jobQueueOf } from '../../lib/queue.ts'
import type { Shiprocket } from '../../lib/shiprocket.ts'
import type { ObjectStorage } from '../../lib/storage.ts'
import {
  BOOK_COURIER_QUEUE,
  bookCourier,
  bookCourierJob,
  REFRESH_TRACKING_QUEUE,
  refreshCourierTracking,
} from './courier.ts'

/*
 * The worker's courier jobs (backend spec step 21): booking each parcel
 * with Shiprocket, and every hour asking Shiprocket about parcels nothing
 * was heard of for a while. Both are registered even while Shiprocket is
 * switched off, so a booking queued by a web app that has the keys fails
 * with a clear reason instead of waiting for ever.
 */

export async function registerCourierJobs(
  boss: PgBoss,
  deps: {
    /** Connected as ecokart_worker. */
    db: Database
    /** Null while the SHIPROCKET_* settings are blank. */
    shiprocket: Shiprocket | null
    storage: ObjectStorage
  },
): Promise<void> {
  const queue = jobQueueOf(boss)
  await boss.work(
    BOOK_COURIER_QUEUE,
    { includeMetadata: true },
    async ([job]) => {
      if (!job) return
      const { shipmentId } = bookCourierJob.parse(job.data)
      await bookCourier(
        {
          db: deps.db,
          shiprocket: deps.shiprocket,
          storage: deps.storage,
          queue,
        },
        shipmentId,
        { lastAttempt: job.retryCount >= job.retryLimit },
      )
    },
  )
  await boss.work(REFRESH_TRACKING_QUEUE, async () => {
    if (!deps.shiprocket) return
    const changed = await refreshCourierTracking({
      db: deps.db,
      shiprocket: deps.shiprocket,
      queue,
    })
    if (changed > 0)
      console.info(`Courier tracking refreshed: ${changed} parcels moved on`)
  })
  await boss.schedule(REFRESH_TRACKING_QUEUE, '23 * * * *')
}
