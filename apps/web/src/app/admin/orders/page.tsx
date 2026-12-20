import { listAdminOrders, ValidationError, withContext } from '@ecokart/core'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'
import { Button, LinkButton } from '@/components/ui/button'
import { EarningsRefresh } from '@/components/seller/earnings-refresh'
import { Card, EmptyState, Notice, StatusBadge } from '@/components/ui/feedback'
import { Field, Input, Select } from '@/components/ui/form-controls'
import { PageHeader } from '@/components/ui/page-header'
import { ContentLoading } from '@/components/ui/page-loading'
import { getDatabase } from '@/lib/db'
import { formatIndianDate, formatInr, formatStatusLabel } from '@/lib/format'
import { PROGRESS } from '@/lib/order-display'
import { requireAdminPageContext } from '@/lib/page-auth'
import { orderFilters, ordersHref } from './filters'

export const metadata: Metadata = {
  title: 'Administrator orders',
  robots: { index: false },
}
export const instant = false

export default function OrdersPage(props: PageProps<'/admin/orders'>) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Orders"
        description="Monitor seller progress, payments and fulfilment across orders."
        actions={<EarningsRefresh label="Refresh orders" />}
      />
      <Suspense fallback={<ContentLoading />}>
        <Orders {...props} />
      </Suspense>
    </div>
  )
}

async function Orders({ searchParams }: PageProps<'/admin/orders'>) {
  const context = await requireAdminPageContext('/admin/orders')
  const filters = orderFilters(await searchParams)
  let page
  let error: ValidationError | undefined
  try {
    page = await withContext(getDatabase(), context, (tx) =>
      listAdminOrders(tx, context, {
        status: filters.status,
        sellerId: filters.sellerId,
        acknowledgement: filters.acknowledgement,
        orderNumber: filters.orderNumber,
        needsRefund: filters.needsRefund === 'true',
        cursor: filters.cursor,
        limit: 20,
      }),
    )
  } catch (cause) {
    if (!(cause instanceof ValidationError)) throw cause
    error = cause
  }
  return (
    <>
      <Card>
        <form
          key={ordersHref(filters)}
          action="/admin/orders"
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5"
        >
          <Field
            label="Order number"
            htmlFor="order-number"
            hint="Enter the full order number."
          >
            <Input
              name="orderNumber"
              id="order-number"
              defaultValue={filters.orderNumber}
            />
          </Field>
          {filters.sellerId ? (
            <input type="hidden" name="sellerId" value={filters.sellerId} />
          ) : null}
          <Field label="Status" htmlFor="status">
            <Select
              name="status"
              id="status"
              defaultValue={filters.status ?? ''}
            >
              <option value="">All statuses</option>
              {['pending_payment', 'confirmed', 'cancelled', 'completed'].map(
                (status) => (
                  <option key={status} value={status}>
                    {formatStatusLabel(status)}
                  </option>
                ),
              )}
            </Select>
          </Field>
          <Field label="Refund" htmlFor="refund">
            <Select
              name="needsRefund"
              id="refund"
              defaultValue={filters.needsRefund === 'true' ? 'true' : ''}
            >
              <option value="">All orders</option>
              <option value="true">Needs refund</option>
            </Select>
          </Field>
          <Field label="Acknowledgement" htmlFor="acknowledgement">
            <Select
              name="acknowledgement"
              id="acknowledgement"
              defaultValue={filters.acknowledgement ?? ''}
            >
              <option value="">All responses</option>
              <option value="awaiting">Awaiting acknowledgement</option>
              <option value="acknowledged">Acknowledged</option>
            </Select>
          </Field>
          <div className="flex flex-wrap items-start gap-2 sm:pt-6">
            <Button type="submit">Apply filters</Button>
            <LinkButton href="/admin/orders" variant="secondary">
              Clear
            </LinkButton>
          </div>
        </form>
      </Card>
      {filters.sellerId && !error ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm">
            Seller filter:{' '}
            {page?.items[0]?.sellers[0]?.name ?? 'Selected seller'}
          </p>
          <LinkButton
            href={ordersHref({
              ...filters,
              sellerId: undefined,
              cursor: undefined,
            })}
            variant="secondary"
          >
            Clear seller filter
          </LinkButton>
        </div>
      ) : null}
      {error ? (
        <Notice tone="danger" title="This order list could not be opened">
          <p>{error.message}</p>
          <LinkButton
            href={ordersHref({
              ...filters,
              cursor: undefined,
              status: undefined,
              acknowledgement: undefined,
              sellerId: undefined,
            })}
            variant="secondary"
            className="mt-3"
          >
            Reset the list
          </LinkButton>
        </Notice>
      ) : !page?.items.length ? (
        <EmptyState
          title="No matching orders"
          description="Try a different order number or clear the filters."
          action={
            <LinkButton href="/admin/orders" variant="secondary">
              Show all orders
            </LinkButton>
          }
        />
      ) : (
        <>
          <ul className="grid gap-4">
            {page.items.map((order) => (
              <li key={order.id}>
                <Card className="grid gap-4 break-words sm:grid-cols-2">
                  <div className="min-w-0">
                    <h2 className="font-semibold">
                      <Link
                        className="text-brand-strong hover:underline"
                        href={`/admin/orders/${order.id}?${new URLSearchParams(Object.entries(filters).filter((entry): entry is [string, string] => Boolean(entry[1])))}`}
                      >
                        Order {order.orderNumber}
                      </Link>
                    </h2>
                    <p className="text-sm text-muted">
                      {formatIndianDate(order.placedAt, { includeTime: true })}
                    </p>
                    <p>{order.buyerName}</p>
                  </div>
                  <div className="grid gap-1">
                    <p className="font-semibold">
                      Order total: {formatInr(order.totalPaise)}
                    </p>
                    <p className="text-sm">
                      {order.paymentMethod === 'cod'
                        ? 'Cash on delivery'
                        : 'Online payment'}{' '}
                      ·{' '}
                      {order.paymentStatus
                        ? formatStatusLabel(order.paymentStatus)
                        : 'No payment recorded'}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <StatusBadge>
                        {formatStatusLabel(order.status)}
                      </StatusBadge>
                      {order.needsRefund ? (
                        <StatusBadge tone="warning">Needs refund</StatusBadge>
                      ) : null}
                    </div>
                  </div>
                  <ul
                    aria-label={`Sellers for order ${order.orderNumber}`}
                    className="grid gap-2 border-t pt-3 sm:col-span-2"
                  >
                    {order.sellers.map((seller) => (
                      <li
                        key={seller.id}
                        className="flex flex-wrap items-center gap-x-4 gap-y-2"
                      >
                        <Link
                          className="font-medium text-brand-strong hover:underline"
                          href={`/admin/sellers/${seller.id}`}
                        >
                          {seller.name ?? 'Seller unavailable'}
                        </Link>
                        <StatusBadge tone={PROGRESS[seller.progress].tone}>
                          {PROGRESS[seller.progress].label}
                        </StatusBadge>
                        {seller.acknowledgedAt ? (
                          <span className="text-sm text-muted">
                            Acknowledged{' '}
                            {formatIndianDate(seller.acknowledgedAt, {
                              includeTime: true,
                            })}
                          </span>
                        ) : order.status === 'confirmed' &&
                          seller.progress !== 'cancelled' ? (
                          <StatusBadge tone="warning">
                            Awaiting acknowledgement
                          </StatusBadge>
                        ) : null}
                        {!filters.sellerId ? (
                          <Link
                            className="text-sm text-brand-strong hover:underline"
                            href={ordersHref({
                              ...filters,
                              sellerId: seller.id,
                              cursor: undefined,
                              orderNumber: undefined,
                            })}
                          >
                            Filter orders for {seller.name ?? 'this seller'}
                          </Link>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </Card>
              </li>
            ))}
          </ul>
          <nav aria-label="Order pages" className="flex flex-wrap gap-3">
            {filters.cursor ? (
              <LinkButton
                href={ordersHref({ ...filters, cursor: undefined })}
                variant="secondary"
              >
                Back to the first page
              </LinkButton>
            ) : null}
            {page.nextCursor ? (
              <LinkButton
                href={ordersHref({ ...filters, cursor: page.nextCursor })}
              >
                Next orders
              </LinkButton>
            ) : null}
          </nav>
        </>
      )}
    </>
  )
}
