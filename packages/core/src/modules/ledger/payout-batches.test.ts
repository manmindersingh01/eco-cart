import { randomBytes } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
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
import { findBankAccount, setSellerBankAccount } from './bank-accounts.ts'
import {
  duePayoutRuns,
  getPayoutBatch,
  getPayoutSchedule,
  preparePayoutRun,
  retryPayoutRun,
} from './payout-batches.ts'
import { setPayoutCadence } from './payout-schedule.ts'
import {
  recordAdjustment,
  recordPayout,
  resolvePayoutBatchItem,
} from './payouts.ts'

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
  { paid = true, hold = false, manualCod = false } = {},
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
    .set({
      paidAt: paid ? old : null,
      paymentMethod: manualCod ? 'cod' : 'razorpay',
    })
    .where(eq(orders.id, order.id))
  await owner
    .update(orderItems)
    .set({ shipmentId: parcel!.id, status: 'delivered' })
    .where(eq(orderItems.id, line!.id))
  if (hold)
    await owner.insert(returnRequests).values({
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
  return { order, line: line! }
}

test('catches up once and reserves only the eligible balance across repeat and concurrent attempts', async () => {
  const sellerId = await sellerWithBank()
  const buyer = await createTestUser(owner, 'buyer')
  await sale(sellerId, buyer.id, old)
  await sale(sellerId, buyer.id, old, { hold: true })
  await sale(sellerId, buyer.id, cutoff)
  await sale(sellerId, buyer.id, old, { paid: false })
  await sale(sellerId, buyer.id, old, { manualCod: true })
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

test('rechecks holds, debits and bank changes, then reconciles a smaller transfer exactly once', async () => {
  const sellerId = await sellerWithBank()
  const buyer = await createTestUser(owner, 'buyer')
  await sale(sellerId, buyer.id, old)
  const held = await sale(sellerId, buyer.id, old)
  const runAt = new Date('2002-01-01T03:30:00Z')
  const laterAt = new Date('2002-01-02T03:30:00Z')
  async function prepare(cutoffAt: Date) {
    const [run] = await owner
      .insert(payoutRuns)
      .values({ cutoffAt, nextAttemptAt: cutoffAt })
      .returning()
    await worker.transaction((tx) => preparePayoutRun(tx, run!.id, cutoffAt))
    const batch = await withContext(web, admin, (tx) =>
      getPayoutBatch(tx, admin, run!.id),
    )
    return {
      runId: run!.id,
      item: batch.items.find((row) => row.sellerId === sellerId)!,
    }
  }
  const { runId, item } = await prepare(runAt)
  expect(item.availablePaise).toBe(90_000)
  const payload = {
    action: 'record',
    confirmed: true,
    amountPaise: 90_000,
    reference: 'TEST-PAID-01',
    bankVersion: item.bankVersion,
  }
  const record = (input = payload) =>
    withContext(web, admin, (tx) =>
      resolvePayoutBatchItem(tx, admin, runId, item.id, input),
    )
  const buyerContext = { role: 'buyer', userId: buyer.id } as const
  await expect(
    withContext(web, buyerContext, (tx) =>
      resolvePayoutBatchItem(tx, buyerContext, runId, item.id, payload),
    ),
  ).rejects.toThrow('Only administrators')
  await expect(
    withContext(web, admin, (tx) =>
      recordPayout(tx, admin, sellerId, {
        amountPaise: 100,
        reference: payload.reference,
      }),
    ),
  ).rejects.toThrow('payout reservation')
  await expect(record({ ...payload, confirmed: false })).rejects.toThrow(
    'Check the payout details',
  )

  await owner
    .insert(returnRequests)
    .values({
      orderId: held.order.id,
      orderItemId: held.line.id,
      sellerId,
      userId: buyer.id,
      quantity: 1,
      reasonCode: 'damaged',
      status: 'approved',
    })
  await withContext(web, admin, (tx) =>
    recordAdjustment(tx, admin, sellerId, {
      amountPaise: -1_000,
      reason: 'Correction after preparation',
    }),
  )
  await expect(record()).rejects.toThrow('amount available')
  await withContext(web, admin, (tx) =>
    setSellerBankAccount(tx, key, admin, sellerId, {
      accountHolder: 'New details',
      accountNumber: '51200123456789',
      ifsc: 'HDFC0001234',
    }),
  )
  await expect(record({ ...payload, amountPaise: 40_000 })).rejects.toThrow(
    'Bank details have changed',
  )
  const bank = await withContext(web, admin, (tx) =>
    findBankAccount(tx, sellerId),
  )
  const current = {
    ...payload,
    amountPaise: 40_000,
    bankVersion: bank!.version,
  }
  const [first, second] = await Promise.all([
    record(current),
    record({ ...current, reference: current.reference.toLowerCase() }),
  ])
  expect(first).toEqual(second)
  expect(first).toMatchObject({
    status: 'recorded',
    entry: { amountPaise: -40_000, reference: current.reference },
  })
  await expect(record({ ...current, reference: 'DIFFERENT' })).rejects.toThrow(
    'already been closed',
  )
  const ledger = await owner
    .select()
    .from(sellerLedgerEntries)
    .where(
      and(
        eq(sellerLedgerEntries.sellerId, sellerId),
        eq(sellerLedgerEntries.entryType, 'payout'),
      ),
    )
  expect(ledger).toHaveLength(1)
  const audit = await owner
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.entityId, sellerId),
        eq(auditLogs.action, 'seller.payout.record'),
      ),
    )
  expect(audit).toEqual([
    expect.objectContaining({
      after: expect.objectContaining({
        payoutRunId: runId,
        payoutBatchItemId: item.id,
      }),
    }),
  ])

  const next = await prepare(laterAt)
  expect(next.item.availablePaise).toBe(4_000)
  await expect(
    withContext(web, admin, (tx) =>
      resolvePayoutBatchItem(tx, admin, next.runId, next.item.id, {
        ...current,
        amountPaise: 4_000,
      }),
    ),
  ).rejects.toThrow('already recorded for this seller')
  const released = await withContext(web, admin, (tx) =>
    resolvePayoutBatchItem(tx, admin, next.runId, next.item.id, {
      action: 'release',
      reason: 'No transfer made',
    }),
  )
  expect(released).toEqual({ status: 'released' })
  expect(
    await owner
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, next.item.id)),
  ).toEqual([expect.objectContaining({ action: 'payout.reservation.release' })])
  const afterRelease = await prepare(new Date('2002-01-03T03:30:00Z'))
  expect(afterRelease.item.availablePaise).toBe(4_000)
  const payments = await owner
    .select()
    .from(sellerLedgerEntries)
    .where(
      and(
        eq(sellerLedgerEntries.sellerId, sellerId),
        eq(sellerLedgerEntries.entryType, 'payout'),
      ),
    )
  expect(payments).toHaveLength(1)
})
