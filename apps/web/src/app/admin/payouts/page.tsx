import {
  getPayoutSchedule,
  listSellerBalances,
  ValidationError,
  withContext,
} from '@ecokart/core'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { BackgroundRetry } from '@/components/admin/background-retry'
import { EarningsRefresh } from '@/components/seller/earnings-refresh'
import { LinkButton } from '@/components/ui/button'
import { Card, EmptyState, Notice, StatusBadge } from '@/components/ui/feedback'
import { PageHeader } from '@/components/ui/page-header'
import { ContentLoading } from '@/components/ui/page-loading'
import { getDatabase } from '@/lib/db'
import { formatIndianDate, formatInr, formatStatusLabel } from '@/lib/format'
import { requireAdminPageContext } from '@/lib/page-auth'

export const metadata: Metadata = {
  title: 'Seller balances',
  robots: { index: false },
}
export const instant = false

export default function PayoutsPage(props: PageProps<'/admin/payouts'>) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Seller balances"
        description="Non-zero balances, largest first. Positive means EcoKart owes the seller; negative means the seller owes EcoKart."
        actions={<EarningsRefresh label="Refresh payouts" />}
      />
      <Suspense fallback={<ContentLoading />}>
        <ScheduledPayouts {...props} />
      </Suspense>
      <Suspense fallback={<ContentLoading />}>
        <Balances {...props} />
      </Suspense>
    </div>
  )
}

const runLabels = {
  pending: 'Queued',
  prepared: 'Prepared',
  failed: 'Failed',
} as const

function RunTime({ value }: { value: Date }) {
  return (
    <time dateTime={value.toISOString()}>
      {formatIndianDate(value, { includeTime: true })} IST
    </time>
  )
}

async function ScheduledPayouts({ searchParams }: PageProps<'/admin/payouts'>) {
  const context = await requireAdminPageContext('/admin/payouts')
  const query = await searchParams
  const runCursor = Array.isArray(query.runCursor)
    ? query.runCursor.at(-1)
    : query.runCursor
  let schedule
  try {
    schedule = await withContext(getDatabase(), context, (tx) =>
      getPayoutSchedule(tx, context, runCursor),
    )
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error
    return (
      <Notice title="Payout run history could not be shown" tone="danger">
        <LinkButton className="mt-3" href="/admin/payouts">
          Show latest runs
        </LinkButton>
      </Notice>
    )
  }

  return (
    <section aria-labelledby="payout-schedule-heading">
      <Card className="grid gap-4">
        <div>
          <h2 id="payout-schedule-heading" className="text-lg font-semibold">
            Payout schedule
          </h2>
          <p className="mt-1 text-sm text-muted">
            EcoKart prepares batches for operations to pay externally.
          </p>
        </div>
        <dl className="grid gap-3 rounded-lg border p-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted">Active cadence</dt>
            <dd className="font-semibold">
              Every {schedule.intervalDays}{' '}
              {schedule.intervalDays === 1 ? 'day' : 'days'}
            </dd>
          </div>
          <div>
            <dt className="text-muted">Next scheduled batch preparation</dt>
            <dd className="font-semibold">
              <RunTime value={schedule.nextRunAt} />
            </dd>
          </div>
        </dl>
        <h3 className="font-semibold">Preparation history</h3>
        {schedule.items.length ? (
          <ul className="grid gap-3">
            {schedule.items.map((run) => (
              <li key={run.id} className="grid gap-2 rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm">
                    <RunTime value={run.cutoffAt} />
                  </p>
                  <StatusBadge
                    tone={
                      run.status === 'failed'
                        ? 'danger'
                        : run.status === 'prepared'
                          ? 'success'
                          : 'neutral'
                    }
                  >
                    {runLabels[run.status]}
                  </StatusBadge>
                </div>
                {run.status === 'prepared' ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-muted">
                      {run.sellerCount
                        ? `${run.sellerCount} ${run.sellerCount === 1 ? 'seller' : 'sellers'} in this batch`
                        : 'No eligible balances'}
                    </p>
                    <LinkButton
                      href={`/admin/payouts/runs/${run.id}`}
                      variant="secondary"
                    >
                      View batch
                    </LinkButton>
                  </div>
                ) : null}
                {run.status === 'pending' &&
                run.nextAttemptAt &&
                run.attempts > 0 ? (
                  <p className="text-sm text-muted">
                    Retry eligible from <RunTime value={run.nextAttemptAt} />
                  </p>
                ) : null}
                {run.status === 'failed' ? (
                  <BackgroundRetry
                    endpoint={`/api/admin/payouts/runs/${run.id}/retry`}
                    label="this payout preparation run"
                  />
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No payout batches have run yet.</p>
        )}
        {runCursor || schedule.nextCursor ? (
          <nav
            aria-label="Payout history pages"
            className="flex flex-wrap gap-2"
          >
            {runCursor ? (
              <LinkButton variant="secondary" href="/admin/payouts">
                Show latest runs
              </LinkButton>
            ) : null}
            {schedule.nextCursor ? (
              <LinkButton
                variant="secondary"
                href={{
                  pathname: '/admin/payouts',
                  query: { runCursor: schedule.nextCursor },
                }}
              >
                Older runs
              </LinkButton>
            ) : null}
          </nav>
        ) : null}
      </Card>
    </section>
  )
}

async function Balances({ searchParams }: PageProps<'/admin/payouts'>) {
  const context = await requireAdminPageContext('/admin/payouts')
  const query = await searchParams
  const cursor = Array.isArray(query.cursor)
    ? query.cursor.at(-1)
    : query.cursor
  let page
  try {
    page = await withContext(getDatabase(), context, (tx) =>
      listSellerBalances(tx, context, { cursor, limit: 20 }),
    )
  } catch (cause) {
    if (!(cause instanceof ValidationError)) throw cause
    return (
      <Notice tone="danger" title="This page of balances could not be shown">
        <p>{cause.message}</p>
        <LinkButton className="mt-3" href="/admin/payouts">
          Show first balances
        </LinkButton>
      </Notice>
    )
  }
  return (
    <>
      <section aria-label="Seller balances" className="grid gap-3">
        {page.items.length ? (
          <ul className="grid gap-3">
            {page.items.map((seller) => (
              <li key={seller.sellerId} data-seller-id={seller.sellerId}>
                <Card className="grid min-w-0 gap-3">
                  <div className="flex flex-wrap justify-between gap-3">
                    <h2 className="font-semibold break-words">
                      {seller.displayName}
                    </h2>
                    <p className="font-semibold" aria-label="Seller balance">
                      {formatInr(seller.balancePaise)}
                    </p>
                  </div>
                  <p className="text-sm text-muted">
                    {formatStatusLabel(seller.status)}
                  </p>
                  <p>
                    {seller.bankAccount
                      ? `Bank account: •••• ${seller.bankAccount.accountNumberLast4} · ${seller.bankAccount.ifsc}`
                      : 'No bank account yet'}
                  </p>
                  <div>
                    <LinkButton
                      href={{
                        pathname: `/admin/sellers/${seller.sellerId}`,
                        query: cursor ? { balanceCursor: cursor } : {},
                      }}
                      variant="secondary"
                    >
                      View seller money
                    </LinkButton>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            title={cursor ? 'No more balances' : 'No balances to settle'}
            description="Sellers with a zero balance are omitted. Their details and ledger remain available from Sellers."
          />
        )}
      </section>
      <nav aria-label="Balance pages" className="flex flex-wrap gap-3">
        {cursor ? (
          <LinkButton href="/admin/payouts" variant="secondary">
            Show first balances
          </LinkButton>
        ) : null}
        {page.nextCursor ? (
          <LinkButton
            href={{
              pathname: '/admin/payouts',
              query: { cursor: page.nextCursor },
            }}
          >
            More balances
          </LinkButton>
        ) : null}
      </nav>
    </>
  )
}
