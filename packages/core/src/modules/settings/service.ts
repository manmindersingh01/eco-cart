import { randomInt, timingSafeEqual } from 'node:crypto'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Transaction } from '../../db/client.ts'
import type { RequestContext } from '../../db/context.ts'
import {
  paymentSettingChanges,
  platformSettings,
} from '../../db/schema/index.ts'
import {
  ForbiddenError,
  NotConfiguredError,
  NotFoundError,
  TooManyRequestsError,
  ValidationError,
} from '../../errors.ts'
import { openSecret, sealSecret } from '../../lib/encryption.ts'
import type { JobQueue } from '../../lib/queue.ts'
import { stateName } from '../../lib/states.ts'
import {
  describeIssues,
  parseInput,
  plainErrors,
  strictObject,
} from '../../lib/validation.ts'
import { recordAuditEntry } from '../audit/service.ts'
import { invalidateStorefront } from '../catalogue/storefront-cache.ts'
import { setPayoutCadence } from '../ledger/payout-schedule.ts'
import { queueOtpEmail } from '../notifications/service.ts'
import { consumeRateLimit } from '../rate-limits/service.ts'
import {
  isSettingKey,
  settingDefinitions,
  settingKeys,
  type SettingKey,
  type SettingValue,
} from './definitions.ts'

/** A setting as the admin console shows it. */
export interface SettingView {
  key: SettingKey
  description: string
  /** Null when the setting is missing. */
  value: unknown
  /** Saved by an administrator, the built-in default, or not set at all. */
  source: 'saved' | 'default' | 'missing'
  updatedAt: Date | null
  updatedBy: string | null
}

function parseSaved<K extends SettingKey>(
  key: K,
  saved: unknown,
): SettingValue<K> {
  const result = settingDefinitions[key].schema.safeParse(saved)
  if (!result.success) {
    // Only a hand-edited row can get here; refuse it rather than let a bad
    // value reach checkout.
    throw new Error(
      `The saved value of ${key} is invalid: ${describeIssues(result.error).join('; ')}`,
    )
  }
  return result.data
}

const defaultOf = <K extends SettingKey>(key: K): SettingValue<K> | undefined =>
  settingDefinitions[key].default

/**
 * The value of one setting: the saved one, or the default. Throws
 * NotConfiguredError for a setting the client must decide that nobody has
 * saved yet, so for example checkout stops instead of guessing a delivery
 * charge.
 */
export async function getSetting<K extends SettingKey>(
  tx: Transaction,
  key: K,
): Promise<SettingValue<K>> {
  const [row] = await tx
    .select({ value: platformSettings.value })
    .from(platformSettings)
    .where(eq(platformSettings.key, key))
  if (row) return parseSaved(key, row.value)
  const fallback = defaultOf(key)
  if (fallback !== undefined) return fallback
  throw new NotConfiguredError(
    `The platform setting ${key} has not been configured yet`,
  )
}

function assertCanManageSettings(context: RequestContext): void {
  if (context.role !== 'admin' && context.role !== 'system') {
    throw new ForbiddenError('Only administrators can manage platform settings')
  }
}

/** Every setting with where its value comes from. Administrators only. */
export async function listSettings(
  tx: Transaction,
  context: RequestContext,
): Promise<SettingView[]> {
  assertCanManageSettings(context)
  const rows = await tx.select().from(platformSettings)
  const saved = new Map(rows.map((row) => [row.key, row]))
  return settingKeys.map((key) => {
    const row = saved.get(key)
    const fallback = defaultOf(key)
    return {
      key,
      description: settingDefinitions[key].description,
      value: row ? parseSaved(key, row.value) : (fallback ?? null),
      source: row ? 'saved' : fallback !== undefined ? 'default' : 'missing',
      updatedAt: row?.updatedAt ?? null,
      updatedBy: row?.updatedBy ?? null,
    }
  })
}

/**
 * Saves one setting after checking it against its rule, and writes the
 * change to audit_logs in the same transaction. Administrators only (and the
 * system, for the development seed).
 */
export async function updateSetting(
  tx: Transaction,
  context: RequestContext,
  key: string,
  value: unknown,
  ip?: string | null,
): Promise<SettingView> {
  assertCanManageSettings(context)
  if (!isSettingKey(key)) {
    throw new NotFoundError(`There is no platform setting called ${key}`)
  }
  if (key === 'commission_bps' || key === 'payout_interval_days') {
    throw new ForbiddenError('Payment settings require email confirmation')
  }
  return writeSetting(tx, context, key, value, ip)
}

async function writeSetting(
  tx: Transaction,
  context: RequestContext,
  key: SettingKey,
  value: unknown,
  ip?: string | null,
): Promise<SettingView> {
  const result = settingDefinitions[key].schema.safeParse(value, {
    error: plainErrors,
  })
  if (!result.success) {
    throw new ValidationError(
      `That value is not allowed for ${key}`,
      describeIssues(result.error),
    )
  }

  // Locks the current row, so the audit entry's "before" is the value this
  // change actually replaced.
  const [previous] = await tx
    .select({ value: platformSettings.value })
    .from(platformSettings)
    .where(eq(platformSettings.key, key))
    .for('update')
  const userId = 'userId' in context ? (context.userId ?? null) : null

  const [row] = await tx
    .insert(platformSettings)
    .values({ key, value: result.data, updatedBy: userId })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: { value: result.data, updatedBy: userId },
    })
    .returning()

  if (key === 'company_details') {
    // The storefront footer shows them (step 16).
    await invalidateStorefront(tx, 'company')
  }
  await recordAuditEntry(tx, {
    actorUserId: userId,
    actorRole: context.role === 'admin' ? 'admin' : 'system',
    action: 'settings.update',
    entityType: 'platform_setting',
    entityId: key,
    before: previous?.value ?? null,
    after: result.data,
    ip,
  })

  return {
    key,
    description: settingDefinitions[key].description,
    value: result.data,
    source: 'saved',
    updatedAt: row!.updatedAt,
    updatedBy: row!.updatedBy,
  }
}

const changeProposal = strictObject({
  commissionBps: settingDefinitions.commission_bps.schema,
  payoutIntervalDays: settingDefinitions.payout_interval_days.schema,
})
const changeConfirmation = strictObject({
  id: z.uuid(),
  code: z.string().regex(/^\d{6}$/, 'must be a six-digit code'),
})
const CODE_LIFETIME_SECONDS = 600
const MAX_CODE_ATTEMPTS = 5

interface PaymentSettingsActor {
  email: string
  emailVerified: boolean
}

function assertPaymentSettingsAdmin(
  context: RequestContext,
  actor: PaymentSettingsActor,
): asserts context is Extract<RequestContext, { role: 'admin' }> {
  if (
    context.role !== 'admin' ||
    !actor.emailVerified ||
    actor.email.toLowerCase().endsWith('.invalid')
  ) {
    throw new ForbiddenError(
      'A verified administrator email is required to change payment settings',
    )
  }
}

async function lockPaymentSettings(tx: Transaction): Promise<void> {
  // Defaults have no rows to lock yet. Serialise proposals and all writes,
  // including the first save, on the same transaction lock.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('payment-settings', 0))`,
  )
}

async function paymentSettingsRevision(tx: Transaction): Promise<string> {
  const rows = await tx
    .select({ key: platformSettings.key, version: sql<string>`xmin::text` })
    .from(platformSettings)
    .where(
      inArray(platformSettings.key, ['commission_bps', 'payout_interval_days']),
    )
    .orderBy(platformSettings.key)
  return JSON.stringify(rows)
}

export async function requestPaymentSettingsChange(
  tx: Transaction,
  context: RequestContext,
  actor: PaymentSettingsActor,
  input: unknown,
  queue: JobQueue,
  encryptionKey: Buffer,
  ip?: string | null,
) {
  assertPaymentSettingsAdmin(context, actor)
  const proposal = parseInput(
    changeProposal,
    input,
    'Check the proposed payment settings',
  )
  await lockPaymentSettings(tx)
  const now = new Date()
  const requests = await consumeRateLimit(
    tx,
    {
      key: `payment-settings:admin:${context.userId}`,
      limit: 3,
      windowSeconds: CODE_LIFETIME_SECONDS,
    },
    now,
  )
  if (!requests.allowed) {
    throw new TooManyRequestsError(
      'Too many codes requested. Try again in a few minutes.',
      { resetAt: requests.resetAt },
    )
  }
  const code = randomInt(0, 1_000_000).toString().padStart(6, '0')
  const expiresAt = new Date(now.getTime() + CODE_LIFETIME_SECONDS * 1000)
  await tx
    .delete(paymentSettingChanges)
    .where(eq(paymentSettingChanges.adminUserId, context.userId))
  const [change] = await tx
    .insert(paymentSettingChanges)
    .values({
      ...proposal,
      adminUserId: context.userId,
      email: actor.email,
      revision: await paymentSettingsRevision(tx),
      sealedCode: sealSecret(code, encryptionKey),
      expiresAt,
    })
    .returning({ id: paymentSettingChanges.id })
  const id = change!.id
  await queueOtpEmail(tx, queue, encryptionKey, {
    email: actor.email,
    code,
    expiresAt,
    purpose: 'payment-settings',
  })
  await recordAuditEntry(tx, {
    actorUserId: context.userId,
    actorRole: context.role,
    action: 'settings.payment_change_requested',
    entityType: 'payment_setting_change',
    entityId: id,
    ip,
  })
  return { id, expiresAt }
}

export async function confirmPaymentSettingsChange(
  tx: Transaction,
  context: RequestContext,
  actor: PaymentSettingsActor,
  input: unknown,
  encryptionKey: Buffer,
  ip?: string | null,
) {
  assertPaymentSettingsAdmin(context, actor)
  const { id, code } = parseInput(
    changeConfirmation,
    input,
    'Check the confirmation code',
  )
  await lockPaymentSettings(tx)
  const ownChange = and(
    eq(paymentSettingChanges.id, id),
    eq(paymentSettingChanges.adminUserId, context.userId),
  )
  const [change] = await tx
    .select()
    .from(paymentSettingChanges)
    .where(ownChange)
  if (!change || change.email !== actor.email)
    return { status: 'unavailable' } as const
  if (change.expiresAt.getTime() <= Date.now()) {
    await tx.delete(paymentSettingChanges).where(ownChange)
    return { status: 'unavailable' } as const
  }
  if (change.revision !== (await paymentSettingsRevision(tx))) {
    await tx.delete(paymentSettingChanges).where(ownChange)
    return { status: 'stale' } as const
  }
  const expected = openSecret(change.sealedCode, encryptionKey)
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(code))) {
    const attempts = change.attempts + 1
    if (attempts >= MAX_CODE_ATTEMPTS) {
      await tx.delete(paymentSettingChanges).where(ownChange)
      return { status: 'unavailable' } as const
    }
    await tx.update(paymentSettingChanges).set({ attempts }).where(ownChange)
    return { status: 'incorrect' } as const
  }
  await writeSetting(tx, context, 'commission_bps', change.commissionBps, ip)
  await writeSetting(
    tx,
    context,
    'payout_interval_days',
    change.payoutIntervalDays,
    ip,
  )
  await setPayoutCadence(
    tx,
    parseSaved('payout_interval_days', change.payoutIntervalDays),
  )
  await tx.delete(paymentSettingChanges).where(ownChange)
  return { status: 'saved' } as const
}

/** The company details the storefront footer shows: all but the PAN. */
export interface PublicCompanyDetails {
  legalName: string
  displayName: string
  gstin: string
  address: {
    line1: string
    line2: string | null
    city: string
    stateCode: string
    stateName: string
    pincode: string
  }
  supportEmail: string
  supportPhone: string
  /** Shown by law (Consumer Protection (E-Commerce) Rules, 2020). */
  grievanceOfficer: { name: string; email: string; phone: string }
}

/**
 * The company details for the storefront footer (backend spec step 16), for
 * anyone. Throws NotConfiguredError until an administrator saves them.
 */
export async function getPublicCompanyDetails(
  tx: Transaction,
): Promise<PublicCompanyDetails> {
  const {
    pan: _pan,
    address,
    ...details
  } = await getSetting(tx, 'company_details')
  return {
    ...details,
    address: {
      ...address,
      stateName: stateName(address.stateCode) ?? address.stateCode,
    },
  }
}
