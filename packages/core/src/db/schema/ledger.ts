import { sql } from 'drizzle-orm'
import {
  bigint,
  bigserial,
  char,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { users } from './auth.ts'
import {
  createdAt,
  paise,
  timestamptz,
  updatedAt,
  uuidPrimaryKey,
} from './columns.ts'
import { orderItems, orders, returnRequests } from './orders.ts'
import {
  currentSellerId,
  fullAccess,
  webInsert,
  webSelect,
  webUpdate,
  workerPolicy,
} from './rls.ts'
import { sellers } from './sellers.ts'

/**
 * Append-only seller money ledger; a seller's balance is the sum of their
 * entries (design doc 5.9). Mistakes are fixed with an `adjustment` entry.
 * A trigger rejects UPDATE and DELETE for every database user.
 */
export const sellerLedgerEntries = pgTable(
  'seller_ledger_entries',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => sellers.id),
    orderId: uuid('order_id').references(() => orders.id),
    orderItemId: uuid('order_item_id').references(() => orderItems.id),
    returnRequestId: uuid('return_request_id').references(
      () => returnRequests.id,
    ),
    entryType: text('entry_type').notNull(),
    // Signed: money owed to the seller is positive, money taken back negative.
    amountPaise: paise('amount_paise').notNull(),
    description: text('description').notNull(),
    // Bank transfer reference for payouts.
    reference: text('reference'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('seller_ledger_entries_seller_id_created_at_idx').on(
      t.sellerId,
      t.createdAt,
      t.id,
    ),
    check(
      'seller_ledger_entries_entry_type_check',
      sql`entry_type in ('sale', 'commission', 'refund_reversal', 'commission_reversal', 'payout', 'adjustment')`,
    ),
    check(
      'seller_ledger_entries_sign_check',
      sql`case entry_type
        when 'sale' then amount_paise > 0
        when 'commission_reversal' then amount_paise > 0
        when 'commission' then amount_paise < 0
        when 'refund_reversal' then amount_paise < 0
        when 'payout' then amount_paise < 0
        else amount_paise <> 0
      end`,
    ),
    // A payout carries the bank's transfer reference, and recording the same
    // transfer twice (a double click) is refused.
    check(
      'seller_ledger_entries_payout_reference_check',
      sql`entry_type <> 'payout' or reference is not null`,
    ),
    uniqueIndex('seller_ledger_entries_payout_reference_idx')
      .on(t.sellerId, t.reference)
      .where(sql`entry_type = 'payout'`),
    webSelect(sql`seller_id = ${currentSellerId} or ${fullAccess}`),
    webInsert(fullAccess),
    workerPolicy(),
  ],
).enableRLS()

const payoutAdmin = sql`current_setting('app.role', true) = 'admin'`

/** The single durable clock for preparing seller payouts. */
export const payoutSchedule = pgTable(
  'payout_schedule',
  {
    id: integer('id').primaryKey(),
    intervalDays: integer('interval_days').notNull(),
    nextRunAt: timestamptz('next_run_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [
    check('payout_schedule_singleton', sql`id = 1`),
    check('payout_schedule_interval', sql`interval_days in (1, 5, 7)`),
    webSelect(payoutAdmin),
    webUpdate(payoutAdmin),
    workerPolicy(),
  ],
).enableRLS()

export const payoutRuns = pgTable(
  'payout_runs',
  {
    id: uuidPrimaryKey(),
    cutoffAt: timestamptz('cutoff_at').notNull().unique(),
    status: text('status', { enum: ['pending', 'prepared', 'failed'] })
      .notNull()
      .default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamptz('next_attempt_at'),
    preparedAt: timestamptz('prepared_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'payout_runs_status',
      sql`status in ('pending', 'prepared', 'failed')`,
    ),
    check('payout_runs_attempts', sql`attempts >= 0`),
    check(
      'payout_runs_retry_state',
      sql`(status = 'pending') = (next_attempt_at is not null)`,
    ),
    check(
      'payout_runs_prepared_state',
      sql`(status = 'prepared') = (prepared_at is not null)`,
    ),
    index('payout_runs_cutoff_at_id_idx').on(t.cutoffAt.desc(), t.id.desc()),
    index('payout_runs_pending_attempt_idx')
      .on(t.nextAttemptAt, t.id)
      .where(sql`status = 'pending'`),
    webSelect(payoutAdmin),
    webUpdate(payoutAdmin),
    workerPolicy(),
  ],
).enableRLS()

/** A preparation reserves a seller's balance until operations reconciles it. */
export const payoutBatchItems = pgTable(
  'payout_batch_items',
  {
    id: uuidPrimaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => payoutRuns.id),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => sellers.id),
    amountPaise: paise('amount_paise').notNull(),
    releasedAt: timestamptz('released_at'),
    payoutEntryId: bigint('payout_entry_id', { mode: 'number' })
      .unique()
      .references(() => sellerLedgerEntries.id),
    releaseReason: text('release_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('payout_batch_items_amount', sql`amount_paise > 0`),
    check(
      'payout_batch_items_resolution',
      sql`
      (released_at is null and payout_entry_id is null and release_reason is null)
      or (released_at is not null and (payout_entry_id is null) <> (release_reason is null))
    `,
    ),
    uniqueIndex('payout_batch_items_run_seller_idx').on(t.runId, t.sellerId),
    uniqueIndex('payout_batch_items_open_seller_idx')
      .on(t.sellerId)
      .where(sql`released_at is null`),
    webSelect(payoutAdmin),
    webUpdate(payoutAdmin),
    workerPolicy(),
  ],
).enableRLS()

/**
 * The bank account a seller's payouts go to, entered by administrators
 * (design doc 5.9). The account number is sealed with MESSAGE_ENCRYPTION_KEY;
 * only its last 4 digits are kept readable, for showing.
 */
export const sellerBankAccounts = pgTable(
  'seller_bank_accounts',
  {
    id: uuidPrimaryKey(),
    sellerId: uuid('seller_id')
      .notNull()
      .unique()
      .references(() => sellers.id),
    accountHolder: text('account_holder').notNull(),
    accountNumberSealed: text('account_number_sealed').notNull(),
    accountNumberLast4: char('account_number_last4', { length: 4 }).notNull(),
    ifsc: char('ifsc', { length: 11 }).notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [
    check(
      'seller_bank_accounts_account_holder_check',
      sql`char_length(account_holder) between 1 and 100`,
    ),
    check(
      'seller_bank_accounts_account_number_sealed_check',
      sql`account_number_sealed like 'v1.%'`,
    ),
    check(
      'seller_bank_accounts_account_number_last4_check',
      sql`account_number_last4 ~ '^[0-9]{4}$'`,
    ),
    check(
      'seller_bank_accounts_ifsc_check',
      sql`ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'`,
    ),
    webSelect(sql`seller_id = ${currentSellerId} or ${fullAccess}`),
    webInsert(fullAccess),
    webUpdate(fullAccess),
    workerPolicy(),
  ],
).enableRLS()

/**
 * A seller's settlement statement: the CSV of their ledger entries in a
 * period of India dates, with the opening and closing balance (design doc
 * 5.9). The seller or an administrator asks for it, and the worker makes the
 * file and keeps it private.
 */
export const settlementStatements = pgTable(
  'settlement_statements',
  {
    id: uuidPrimaryKey(),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => sellers.id),
    requestedBy: uuid('requested_by').references(() => users.id),
    // India dates, both included.
    periodStart: date('period_start', { mode: 'string' }).notNull(),
    periodEnd: date('period_end', { mode: 'string' }).notNull(),
    status: text('status').notNull().default('processing'),
    storageKey: text('storage_key'),
    openingBalancePaise: paise('opening_balance_paise'),
    closingBalancePaise: paise('closing_balance_paise'),
    entryCount: integer('entry_count'),
    failureReason: text('failure_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('settlement_statements_seller_id_created_at_idx').on(
      t.sellerId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    check(
      'settlement_statements_period_check',
      sql`period_end >= period_start and period_end - period_start < 366`,
    ),
    check(
      'settlement_statements_status_check',
      sql`status in ('processing', 'ready', 'failed')`,
    ),
    check(
      'settlement_statements_ready_check',
      sql`(status = 'ready') = (storage_key is not null and opening_balance_paise is not null and closing_balance_paise is not null and entry_count is not null)`,
    ),
    check(
      'settlement_statements_failure_check',
      sql`(status = 'failed') = (failure_reason is not null)`,
    ),
    webSelect(sql`seller_id = ${currentSellerId} or ${fullAccess}`),
    // A seller asks for their own statements; only the worker makes them.
    webInsert(
      sql`${fullAccess} or (seller_id = ${currentSellerId} and status = 'processing')`,
    ),
    workerPolicy(),
  ],
).enableRLS()
