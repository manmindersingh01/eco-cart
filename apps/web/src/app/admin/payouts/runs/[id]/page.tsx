import {
  getPayoutBatch,
  NotFoundError,
  ValidationError,
  withContext,
} from '@ecokart/core'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { PayoutBatchActions } from '@/components/admin/payout-batch-actions'
import { EarningsRefresh } from '@/components/seller/earnings-refresh'
import { LinkButton } from '@/components/ui/button'
import { Card, Notice, StatusBadge } from '@/components/ui/feedback'
import { PageHeader } from '@/components/ui/page-header'
import { ContentLoading } from '@/components/ui/page-loading'
import { getDatabase } from '@/lib/db'
import { formatIndianDate, formatInr } from '@/lib/format'
import { requireAdminPageContext } from '@/lib/page-auth'

export const metadata = { title: 'Payout batch' }
export const instant = false

export default function PayoutBatchPage(
  props: PageProps<'/admin/payouts/runs/[id]'>,
) {
  return (
    <Suspense fallback={<ContentLoading />}>
      <Batch {...props} />
    </Suspense>
  )
}

async function Batch({
  params,
  searchParams,
}: PageProps<'/admin/payouts/runs/[id]'>) {
  const { id } = await params
  const pathname = `/admin/payouts/runs/${id}` as const
  const context = await requireAdminPageContext(pathname)
  const query = await searchParams
  const cursor = Array.isArray(query.cursor)
    ? query.cursor.at(-1)
    : query.cursor
  let batch
  try {
    batch = await withContext(getDatabase(), context, (tx) =>
      getPayoutBatch(tx, context, id, cursor),
    )
  } catch (error) {
    if (error instanceof NotFoundError) notFound()
    if (!(error instanceof ValidationError)) throw error
    return (
      <Notice title="This batch page could not be shown" tone="danger">
        <LinkButton className="mt-3" href={pathname}>
          Show first sellers
        </LinkButton>
      </Notice>
    )
  }
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Payout batch"
        description={`Cutoff ${formatIndianDate(batch.cutoffAt, { includeTime: true })} IST. Check the amount available and bank details before making an external transfer.`}
        actions={<EarningsRefresh label="Refresh batch" />}
      />
      <div>
        <LinkButton href="/admin/payouts" variant="secondary">
          Back to payouts
        </LinkButton>
      </div>
      {batch.items.length ? (
        <ul className="grid gap-4" aria-label="Sellers in this batch">
          {batch.items.map((item) => (
            <li key={item.id} id={`reservation-${item.id}`}>
              <Card className="grid min-w-0 gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="break-words text-lg font-semibold">
                    {item.sellerName}
                  </h2>
                  <StatusBadge tone={item.payout ? 'success' : 'neutral'}>
                    {item.payout
                      ? 'Recorded'
                      : item.releasedAt
                        ? 'Released'
                        : 'Awaiting transfer'}
                  </StatusBadge>
                </div>
                <dl className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-muted">Prepared amount</dt>
                    <dd>{formatInr(item.amountPaise)}</dd>
                  </div>
                  {!item.releasedAt ? (
                    <div>
                      <dt className="text-muted">Available to record</dt>
                      <dd>{formatInr(item.availablePaise)}</dd>
                    </div>
                  ) : null}
                  {!item.releasedAt && item.bank ? (
                    <div>
                      <dt className="text-muted">Saved bank account</dt>
                      <dd>
                        •••• {item.bank.last4} · {item.bank.ifsc}
                      </dd>
                    </div>
                  ) : null}
                  {item.payout ? (
                    <>
                      <div>
                        <dt className="text-muted">Amount recorded</dt>
                        <dd>{formatInr(-item.payout.amountPaise)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted">Transfer reference</dt>
                        <dd className="break-all">{item.payout.reference}</dd>
                      </div>
                    </>
                  ) : null}
                  {item.releaseReason ? (
                    <div>
                      <dt className="text-muted">Release reason</dt>
                      <dd className="break-words">{item.releaseReason}</dd>
                    </div>
                  ) : null}
                </dl>
                {!item.releasedAt ? (
                  <PayoutBatchActions
                    endpoint={`/api/admin/payouts/runs/${id}/items/${item.id}`}
                    availablePaise={item.availablePaise}
                    bank={
                      item.bank && item.bankVersion
                        ? { last4: item.bank.last4, version: item.bankVersion }
                        : null
                    }
                  />
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted">
          {cursor
            ? 'No more sellers in this batch.'
            : 'This batch had no eligible balances.'}
        </p>
      )}
      {cursor || batch.nextCursor ? (
        <nav aria-label="Batch seller pages" className="flex flex-wrap gap-2">
          {cursor ? (
            <LinkButton variant="secondary" href={pathname}>
              Show first sellers
            </LinkButton>
          ) : null}
          {batch.nextCursor ? (
            <LinkButton
              variant="secondary"
              href={{ pathname, query: { cursor: batch.nextCursor } }}
            >
              More sellers
            </LinkButton>
          ) : null}
        </nav>
      ) : null}
    </div>
  )
}
