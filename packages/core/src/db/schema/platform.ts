import { sql } from 'drizzle-orm'
import {
  bigserial,
  check,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  text,
  uuid,
} from 'drizzle-orm/pg-core'
import { users } from './auth.ts'
import {
  actorRoleCheck,
  createdAt,
  timestamptz,
  updatedAt,
  uuidPrimaryKey,
} from './columns.ts'
import {
  currentUserId,
  fullAccess,
  webAll,
  webInsert,
  webSelect,
  webUpdate,
  workerPolicy,
} from './rls.ts'

/** Key-value platform settings, validated by the settings module (5.13). */
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/** One pending payment settings proposal per administrator. */
export const paymentSettingChanges = pgTable(
  'payment_setting_changes',
  {
    id: uuidPrimaryKey(),
    adminUserId: uuid('admin_user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    commissionBps: integer('commission_bps').notNull(),
    payoutIntervalDays: integer('payout_interval_days').notNull(),
    revision: text('revision').notNull(),
    sealedCode: text('sealed_code').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamptz('expires_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [
    check(
      'payment_setting_changes_commission_check',
      sql`commission_bps between 0 and 10000`,
    ),
    check(
      'payment_setting_changes_interval_check',
      sql`payout_interval_days in (1, 5, 7)`,
    ),
    check(
      'payment_setting_changes_attempts_check',
      sql`attempts between 0 and 4`,
    ),
    webAll(
      sql`current_setting('app.role', true) = 'admin' and admin_user_id = ${currentUserId}`,
    ),
    workerPolicy(),
  ],
).enableRLS()

/** Terms, privacy, shipping, returns, refunds, and seller agreement pages. */
export const contentPages = pgTable(
  'content_pages',
  {
    id: uuidPrimaryKey(),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    bodyMarkdown: text('body_markdown').notNull().default(''),
    status: text('status').notNull().default('draft'),
    // Empty for the placeholder text the development seed writes.
    updatedBy: uuid('updated_by').references(() => users.id),
    publishedAt: timestamptz('published_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [
    check('content_pages_slug_check', sql`slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check('content_pages_status_check', sql`status in ('draft', 'published')`),
  ],
)

/**
 * Emails are written here in the same transaction as the business change and
 * sent by the worker, so none is lost or sent for a change that was rolled
 * back (design doc 5.13).
 */
export const emailOutbox = pgTable(
  'email_outbox',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id'),
    toEmail: text('to_email').notNull(),
    template: text('template').notNull(),
    subject: text('subject').notNull(),
    payload: jsonb('payload')
      .notNull()
      .default(sql`'{}'::jsonb`),
    status: text('status').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    providerMessageId: text('provider_message_id'),
    lastError: text('last_error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    sentAt: timestamptz('sent_at'),
  },
  (t) => [
    index('email_outbox_status_created_at_idx').on(t.status, t.createdAt),
    check(
      'email_outbox_template_check',
      sql`template in ('otp', 'order_placed', 'payment_received', 'dispatched', 'cancelled', 'refund_recorded', 'seller_application', 'out_for_delivery', 'delivery_attempted', 'delivered', 'seller_new_order', 'seller_order_cancelled')`,
    ),
    check(
      'email_outbox_status_check',
      sql`status in ('queued', 'sent', 'failed')`,
    ),
    check('email_outbox_attempts_check', sql`attempts >= 0`),
    webSelect(fullAccess),
    // Any request may queue an email, including a login OTP before sign-in.
    webInsert(sql`true`),
    // Administrators put a failed or stuck email back in the queue.
    webUpdate(fullAccess),
    workerPolicy(),
  ],
).enableRLS()

/** Every administrator action (design doc 5.13). Append only. */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    actorUserId: uuid('actor_user_id'),
    actorRole: text('actor_role').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    ip: inet('ip'),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_logs_entity_type_entity_id_idx').on(t.entityType, t.entityId),
    index('audit_logs_actor_user_id_created_at_idx').on(
      t.actorUserId,
      t.createdAt,
    ),
    check('audit_logs_actor_role_check', actorRoleCheck()),
    webSelect(fullAccess),
    webInsert(sql`${fullAccess} or actor_user_id = ${currentUserId}`),
    workerPolicy(),
  ],
).enableRLS()

/**
 * Fixed-window counters for checkout, search, and AI endpoints, updated with
 * one upsert per request (design doc 8).
 */
export const rateLimits = pgTable(
  'rate_limits',
  {
    key: text('key').primaryKey(),
    windowStart: timestamptz('window_start').notNull(),
    count: integer('count').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Lets a cleanup job delete expired windows without a full scan.
    index('rate_limits_window_start_idx').on(t.windowStart),
    check('rate_limits_count_check', sql`count >= 0`),
  ],
)

/**
 * Cache tags that changed, for example `product:{id}`, so every web container
 * expires its cached storefront pages, including after changes the worker
 * makes (backend spec step 9). Append only; a daily job removes rows older
 * than a day. No row-level security: it holds no buyer or seller data, only
 * tags naming public pages.
 */
export const cacheInvalidations = pgTable(
  'cache_invalidations',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    tag: text('tag').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // Web containers read the latest rows every second.
    index('cache_invalidations_created_at_idx').on(t.createdAt),
    check('cache_invalidations_tag_check', sql`length(tag) between 1 and 256`),
  ],
)
