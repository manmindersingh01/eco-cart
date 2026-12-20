import { createDatabase, createPool, requireEnv, schema } from '@ecokart/core'
import { createTestUser } from '@ecokart/core/testing'
import { afterAll, expect, test } from 'vitest'
import { closePool } from '@/lib/db'
import { closeJobQueue } from '@/lib/queue'
import { signInWithEmail } from '@/testing/sign-in'
import { POST } from './route'

const ownerPool = createPool(
  requireEnv('MIGRATION_DATABASE_URL'),
  'payout-retry-route-test',
)
const owner = createDatabase(ownerPool)

afterAll(async () => {
  await closeJobQueue()
  await closePool()
  await ownerPool.end()
})

test('only an administrator can retry a failed payout run, once per failure', async () => {
  const [run] = await owner
    .insert(schema.payoutRuns)
    .values({
      cutoffAt: new Date('2001-01-01T03:30:00Z'),
      status: 'failed',
      attempts: 2,
    })
    .returning()
  const id = run!.id
  const retry = (cookie?: string) =>
    POST(
      new Request(`http://localhost:3210/api/admin/payouts/runs/${id}/retry`, {
        method: 'POST',
        headers: cookie ? { cookie } : {},
      }),
      { params: Promise.resolve({ id }) },
    )

  const buyer = await createTestUser(owner, 'buyer')
  const admin = await createTestUser(owner, 'admin')
  expect((await retry()).status).toBe(401)
  expect((await retry(await signInWithEmail(owner, buyer.email))).status).toBe(
    403,
  )
  const cookie = await signInWithEmail(owner, admin.email)
  const accepted = await retry(cookie)
  expect(accepted.status).toBe(202)
  expect(await accepted.json()).toEqual({ status: 'pending' })
  expect((await retry(cookie)).status).toBe(409)
})
