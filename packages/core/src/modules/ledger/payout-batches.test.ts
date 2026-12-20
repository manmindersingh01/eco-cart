import { randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { createDatabase } from '../../db/client.ts'
import { withContext } from '../../db/context.ts'
import { createPool } from '../../db/pool.ts'
import {
  auditLogs,
  orderItems,
  orders,
  payoutBatchItems,
  payoutRuns,
  payoutSchedule,
  platformSettings,
  returnRequests,
  sellerLedgerEntries,
  shipments,
} from '../../db/schema/index.ts'
import { requireEnv } from '../../env.ts'
import {
  addTestLedgerEntries,
  createTestCategory,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestUser,
} from '../../testing/fixtures.ts'
import { setSellerBankAccount } from './bank-accounts.ts'
import {
  duePayoutRuns,
  getPayoutSchedule,
  preparePayoutRun,
  retryPayoutRun,
} from './payout-batches.ts'
import { setPayoutCadence } from './payout-schedule.ts'

const ownerPool = createPool(
  requireEnv('MIGRATION_DATABASE_URL'),
  'payout-test-owner',
)
const webPool = createPool(requireEnv('DATABASE_URL'), 'payout-test-web')
const workerPool = createPool(
  requireEnv('WORKER_DATABASE_URL'),
  'payout-test-worker',
)
const owner = createDatabase(ownerPool)
const web = createDatabase(webPool)
const worker = createDatabase(workerPool)
const key = randomBytes(32)
// Earlier than other ledger fixtures in the shared core test database.
const cutoff = new Date('2001-11-20T03:30:00Z')
const old = new Date('2001-07-01T03:30:00Z')
let admin: { role: 'admin'; userId: string }

beforeAll(async () => {
  admin = { role: 'admin', userId: (await createTestUser(owner, 'admin')).id }
  await owner
    .insert(platformSettings)
    .values({ key: 'return_window_days', value: 7 })
    .onConflictDoNothing()
})

afterAll(async () => {
  await Promise.all([ownerPool.end(), webPool.end(), workerPool.end()])
})

test.each([1, 5, 7] as const)(
  'starts a changed %i-day cadence at 09:00 India time',
  async (days) => {
    await owner.update(payoutSchedule).set({ intervalDays: days === 5 ? 1 : 5 })
    // It is already 21 November in India.
    const changedAt = new Date('2026-11-20T20:00:00Z')
    await withContext(web, admin, (tx) => setPayoutCadence(tx, days, changedAt))
    const schedule = await withContext(web, admin, (tx) =>
      getPayoutSchedule(tx, admin),
    )
    expect(schedule.intervalDays).toBe(days)
    expect(schedule.nextRunAt.toISOString()).toBe(
      `2026-11-${21 + days}T03:30:00.000Z`,
    )
    await withContext(web, admin, (tx) =>
      setPayoutCadence(tx, days, new Date('2026-12-01')),
    )
    const same = await withContext(web, admin, (tx) =>
      getPayoutSchedule(tx, admin),
    )
    expect(same.nextRunAt).toEqual(schedule.nextRunAt)
  },
)

async function sellerWithBank() {
  const { seller } = await createTestSeller(owner)
  await withContext(web, admin, (tx) =>
    setSellerBankAccount(tx, key, admin, seller.id, {
      accountHolder: seller.legalName,
      accountNumber: '50100123456789',
      ifsc: 'HDFC0001234',
    }),
  )
  return seller.id
}

async function sale(
  sellerId: string,
  buyerId: string,
  deliveredAt: Date,
  { paid = true, hold = false } = {},
) {
  const category = await createTestCategory(owner)
  const { product, variant } = await createTestProduct(owner, {
    sellerId,
    categoryId: category.id,
  })
  const {
    order,
    items: [line],
  } = await createTestOrder(owner, {
    buyerId,
    lines: [{ sellerId, productId: product.id, variantId: variant.id }],
  })
  const [parcel] = await owner
    .insert(shipments)
    .values({
      sellerId,
      orderId: order.id,
      courierName: 'Test courier',
      trackingNumber: 'PAYOUT-TEST',
      status: 'delivered',
      deliveredAt,
      createdBy: admin.userId,
    })
    .returning()
  await owner
    .update(orders)
    .set({ paidAt: paid ? old : null })
    .where(eq(orders.id, order.id))
  await owner
    .update(orderItems)
    .set({ shipmentId: parcel!.id, status: 'delivered' })
    .where(eq(orderItems.id, line!.id))
  if (hold)
    await owner
      .insert(returnRequests)
      .values({
        orderId: order.id,
        orderItemId: line!.id,
        sellerId,
        userId: buyerId,
        quantity: 1,
        reasonCode: 'damaged',
        status: 'approved',
      })
  const common = {
    orderId: order.id,
    orderItemId: line!.id,
    sellerId,
    description: 'Payout test',
    createdAt: old,
  }
  await owner.insert(sellerLedgerEntries).values([
    { ...common, entryType: 'sale', amountPaise: 50_000 },
    { ...common, entryType: 'commission', amountPaise: -5_000 },
  ])
}

test('catches up once and reserves only the eligible balance across repeat and concurrent attempts', async () => {
  const sellerId = await sellerWithBank()
  const buyer = await createTestUser(owner, 'buyer')
  await sale(sellerId, buyer.id, old)
  await sale(sellerId, buyer.id, old, { hold: true })
  await sale(sellerId, buyer.id, cutoff)
  await sale(sellerId, buyer.id, old, { paid: false })
  const negativeSeller = await sellerWithBank()
  const { seller: noBank } = await createTestSeller(owner)
  await addTestLedgerEntries(owner, sellerId, [
    {
      entryType: 'adjustment',
      amountPaise: -1_000,
      createdAt: new Date('2001-11-21'),
    },
    {
      entryType: 'adjustment',
      amountPaise: 2_000,
      createdAt: new Date('2001-11-21'),
    },
  ])
  await addTestLedgerEntries(owner, negativeSeller, [
    { entryType: 'adjustment', amountPaise: -1, createdAt: old },
  ])
  await addTestLedgerEntries(owner, noBank.id, [
    { entryType: 'adjustment', amountPaise: 900, createdAt: old },
  ])

  await owner
    .update(payoutSchedule)
    .set({ intervalDays: 5, nextRunAt: new Date('2001-11-10T03:30:00Z') })
  const now = new Date('2001-11-21T03:30:00Z')
  const due = () => worker.transaction((tx) => duePayoutRuns(tx, now))
  const [[id], repeated] = await Promise.all([due(), due()])
  expect(repeated).toEqual([id])
  const prepare = () =>
    worker.transaction((tx) => preparePayoutRun(tx, id!, now))
  await Promise.all([prepare(), prepare()])
  const schedule = await withContext(web, admin, (tx) =>
    getPayoutSchedule(tx, admin),
  )
  expect(schedule.nextRunAt.toISOString()).toBe('2001-11-25T03:30:00.000Z')
  expect(schedule.items).toEqual([
    expect.objectContaining({
      id,
      cutoffAt: cutoff,
      status: 'prepared',
      attempts: 1,
      sellerCount: 1,
    }),
  ])
  const reservations = await owner
    .select()
    .from(payoutBatchItems)
    .where(eq(payoutBatchItems.runId, id!))
  expect(reservations).toEqual([
    expect.objectContaining({ sellerId, amountPaise: 44_000 }),
  ])
  const [nextId] = await worker.transaction((tx) =>
    duePayoutRuns(tx, schedule.nextRunAt),
  )
  await worker.transaction((tx) =>
    preparePayoutRun(tx, nextId!, schedule.nextRunAt),
  )
  expect(
    await owner
      .select()
      .from(payoutBatchItems)
      .where(eq(payoutBatchItems.runId, nextId!)),
  ).toEqual([])
})

test('records one automatic retry, keeps a failed run, and retries the same run once manually', async () => {
  const sellerId = await sellerWithBank()
  await addTestLedgerEntries(owner, sellerId, [
    { entryType: 'adjustment', amountPaise: 2_000, createdAt: old },
  ])
  const now = new Date('2001-12-01T03:30:00Z')
  const [run] = await owner
    .insert(payoutRuns)
    .values({ cutoffAt: now, nextAttemptAt: now })
    .returning()
  const read = async () =>
    (await owner.select().from(payoutRuns).where(eq(payoutRuns.id, run!.id)))[0]
  // The web role may read the run and seller balance but cannot reserve funds.
  const denied = (at: Date) =>
    withContext(web, admin, (tx) => preparePayoutRun(tx, run!.id, at))
  const expectedError = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await denied(now)
    expect(await read()).toMatchObject({
      attempts: 1,
      status: 'pending',
      nextAttemptAt: new Date('2001-12-01T03:35:00Z'),
    })
    await denied(now)
    expect((await read())?.attempts).toBe(1)
    await denied(new Date('2001-12-01T03:35:00Z'))
    expect(await read()).toMatchObject({
      attempts: 2,
      status: 'failed',
      nextAttemptAt: null,
    })
    expect(expectedError).toHaveBeenCalledTimes(2)
  } finally {
    expectedError.mockRestore()
  }
  const buyer = { role: 'buyer', userId: admin.userId } as const
  await expect(
    withContext(web, buyer, (tx) => getPayoutSchedule(tx, buyer)),
  ).rejects.toThrow('Only administrators')
  await expect(
    withContext(web, buyer, (tx) => retryPayoutRun(tx, buyer, run!.id)),
  ).rejects.toThrow('Only administrators')
  const retry = () =>
    withContext(web, admin, (tx) => retryPayoutRun(tx, admin, run!.id))
  const results = await Promise.allSettled([retry(), retry()])
  expect(results.map(({ status }) => status).toSorted()).toEqual([
    'fulfilled',
    'rejected',
  ])
  const audit = await owner
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.entityId, run!.id))
  expect(audit).toEqual([
    expect.objectContaining({
      action: 'payout.run.retry',
      actorUserId: admin.userId,
    }),
  ])
  const retryAt = (await read())!.nextAttemptAt!
  await worker.transaction((tx) => preparePayoutRun(tx, run!.id, retryAt))
  expect(await read()).toMatchObject({ attempts: 3, status: 'prepared' })
  expect(
    await owner
      .select()
      .from(payoutBatchItems)
      .where(eq(payoutBatchItems.runId, run!.id)),
  ).toEqual([expect.objectContaining({ sellerId, amountPaise: 2_000 })])
})
