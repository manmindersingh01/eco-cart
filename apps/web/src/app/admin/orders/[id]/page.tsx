import { getAdminOrder, NotFoundError, withContext } from '@ecokart/core'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import {
  AdminCourierCancelAction,
  AdminOrderActions,
  AdminDeliveryAction,
  AdminInvoiceAction,
} from '@/components/admin/order-actions'
import { AddressLines } from '@/components/buyer/address-form'
import { LineThumbnail, optionsText } from '@/components/buyer/line-thumbnail'
import { OrderTotals } from '@/components/buyer/order-totals'
import { InvoiceDownload } from '@/components/seller/invoice-download'
import { PrivateFileDownload } from '@/components/ui/private-file-download'
import { OrderRefresh } from '@/components/seller/order-refresh'
import { LinkButton } from '@/components/ui/button'
import { Card, Notice, StatusBadge } from '@/components/ui/feedback'
import { PageHeader } from '@/components/ui/page-header'
import { ContentLoading } from '@/components/ui/page-loading'
import { getDatabase } from '@/lib/db'
import { formatIndianDate, formatInr, formatStatusLabel } from '@/lib/format'
import {
  courierStatusLabel,
  dispatchDeadline,
  lineStatusOf,
  PAYMENT_STATE,
  PROGRESS,
} from '@/lib/order-display'
import { requireAdminPageContext } from '@/lib/page-auth'
import { getStorage } from '@/lib/storage'
import { orderFilters, ordersHref } from '../filters'

export const metadata: Metadata = {
  title: 'Administrator order',
  robots: { index: false },
}
export const instant = false

const PAYMENT_PROVIDER: Record<string, string> = {
  cod: 'Cash on delivery',
  razorpay: 'Razorpay',
}

export default function OrderPage(props: PageProps<'/admin/orders/[id]'>) {
  return (
    <Suspense fallback={<ContentLoading />}>
      <Order {...props} />
    </Suspense>
  )
}

async function Order({
  params,
  searchParams,
}: PageProps<'/admin/orders/[id]'>) {
  const { id } = await params
  const context = await requireAdminPageContext(`/admin/orders/${id}`)
  const filters = orderFilters(await searchParams)
  let order
  try {
    order = await withContext(getDatabase(), context, (tx) =>
      getAdminOrder(tx, context, getStorage(), id),
    )
  } catch (cause) {
    if (cause instanceof NotFoundError) notFound()
    throw cause
  }
  const { parcels } = order
  return (
    <div className="grid min-w-0 gap-6 break-words">
      <div>
        <LinkButton href={ordersHref(filters)} variant="secondary">
          Back to orders
        </LinkButton>
      </div>
      <PageHeader
        title={`Order ${order.orderNumber}`}
        description={`Placed ${formatIndianDate(order.placedAt, { includeTime: true })}`}
        actions={<OrderRefresh />}
      />
      <div className="flex flex-wrap gap-2">
        <StatusBadge>{formatStatusLabel(order.status)}</StatusBadge>
        <StatusBadge tone={PROGRESS[order.progress].tone}>
          {PROGRESS[order.progress].label}
        </StatusBadge>
        {order.dispatchBy &&
        order.status === 'confirmed' &&
        order.lines.some((line) => line.status === 'confirmed') ? (
          <StatusBadge
            tone={
              dispatchDeadline(order.dispatchBy).state === 'overdue'
                ? 'danger'
                : 'neutral'
            }
          >
            Dispatch by {dispatchDeadline(order.dispatchBy).day}
          </StatusBadge>
        ) : null}
        <StatusBadge>
          {order.paymentState === 'paid' && order.paymentMethod === 'cod'
            ? 'Cash collected'
            : order.paymentState === 'refund_due'
              ? 'Refund due'
              : PAYMENT_STATE[order.paymentState]}
        </StatusBadge>
      </div>
      {order.needsRefund ? (
        <Notice tone="warning" title="Needs refund">
          This cancelled order has an online payment awaiting a recorded refund.
        </Notice>
      ) : null}
      {order.cancelReason ? (
        <Notice title="Cancellation reason">{order.cancelReason}</Notice>
      ) : null}
      <AdminOrderActions
        key={order.id}
        orderId={order.id}
        orderNumber={order.orderNumber}
        canCancel={order.canCancel}
        needsRefund={order.needsRefund}
        paidOnline={
          order.paymentMethod === 'razorpay' && order.paymentState === 'paid'
        }
        capturedPaise={
          order.payments.find(
            (payment) =>
              payment.provider === 'razorpay' && payment.status === 'captured',
          )?.amountPaise ?? null
        }
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="grid min-w-0 gap-6">
          <section aria-labelledby="items" className="grid gap-3">
            <h2 id="items" className="text-lg font-semibold">
              Items
            </h2>
            <ul className="grid gap-3">
              {order.lines.map((line) => (
                <li key={line.id}>
                  <Card className="grid gap-3">
                    <div className="flex items-start gap-3">
                      <LineThumbnail url={line.imageUrl} />
                      <div className="min-w-0">
                        <h3 className="font-semibold">{line.title}</h3>
                        <p className="text-sm">
                          Line {line.lineNumber} ·{' '}
                          {line.sellerName ?? 'Seller unavailable'}
                        </p>
                        <p className="text-sm text-muted">SKU: {line.sku}</p>
                        <p className="text-sm">{optionsText(line.options)}</p>
                      </div>
                    </div>
                    <div>
                      <StatusBadge tone={lineStatusOf(line).tone}>
                        {lineStatusOf(line).label}
                      </StatusBadge>
                    </div>
                    <dl className="grid grid-cols-2 gap-3 text-sm">
                      {[
                        ['Quantity', line.quantity],
                        ['Unit price', formatInr(line.unitPricePaise)],
                        ['Before discount', formatInr(line.lineTotalPaise)],
                        ['Coupon discount', formatInr(line.discountSharePaise)],
                      ].map(([label, value]) => (
                        <div key={label}>
                          <dt className="text-muted">{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                    {line.shipment ? (
                      <p className="text-sm">
                        {line.shipment.trackingNumber
                          ? `Tracking: ${line.shipment.trackingNumber}`
                          : 'Courier being booked with Shiprocket'}
                      </p>
                    ) : null}
                  </Card>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="parcels" className="grid gap-3">
            <h2 id="parcels" className="text-lg font-semibold">
              Parcels
            </h2>
            {parcels.length ? (
              parcels.map((parcel) => (
                <Card key={parcel.id} className="grid gap-2 text-sm">
                  <h3 className="font-semibold">
                    {parcel.courierName}
                    {parcel.provider === 'shiprocket' ? ' via Shiprocket' : ''}
                  </h3>
                  <p className="break-all">
                    Tracking: {parcel.trackingNumber ?? 'not assigned yet'}
                  </p>
                  <p>{formatStatusLabel(parcel.status)}</p>
                  {parcel.courierStatus ? (
                    <p>
                      Courier: {courierStatusLabel(parcel.courierStatus)}
                      {parcel.courierStatusAt
                        ? `, ${formatIndianDate(parcel.courierStatusAt, { includeTime: true })}`
                        : ''}
                    </p>
                  ) : null}
                  {parcel.weightGrams !== null ? (
                    <p>
                      {parcel.weightGrams} g, {parcel.lengthCm} ×{' '}
                      {parcel.breadthCm} × {parcel.heightCm} cm
                    </p>
                  ) : null}
                  {parcel.collectPaise ? (
                    <p>Courier collects {formatInr(parcel.collectPaise)}</p>
                  ) : null}
                  {parcel.failureReason ? (
                    <Notice tone="danger" title="Booking failed">
                      {parcel.failureReason}
                    </Notice>
                  ) : null}
                  {parcel.status === 'dispatched' ? (
                    <AdminDeliveryAction
                      shipmentId={parcel.id}
                      trackingNumber={parcel.trackingNumber ?? parcel.id}
                      cod={order.paymentMethod === 'cod'}
                      delivered={false}
                    />
                  ) : null}
                  {parcel.canCancelBooking ? (
                    <AdminCourierCancelAction
                      shipmentId={parcel.id}
                      trackingNumber={parcel.trackingNumber ?? parcel.id}
                    />
                  ) : null}
                  <div className="flex flex-wrap items-start gap-x-6">
                    {parcel.labelReady && parcel.status === 'dispatched' ? (
                      <PrivateFileDownload
                        href={`/api/shipments/${parcel.id}/label`}
                        label="Download shipping label"
                        unavailableTitle="Label unavailable"
                        help="Refresh this page and try again."
                      />
                    ) : null}
                    {parcel.trackingUrl ? (
                      <a
                        href={parcel.trackingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-11 w-fit items-center font-semibold text-brand-strong underline-offset-4 hover:underline"
                      >
                        Track parcel
                        <span className="sr-only"> (opens in a new tab)</span>
                      </a>
                    ) : null}
                  </div>
                  <p>
                    {parcel.provider === 'shiprocket' ? 'Booked' : 'Dispatched'}{' '}
                    {formatIndianDate(parcel.dispatchedAt, {
                      includeTime: true,
                    })}
                  </p>
                  {parcel.pickedUpAt ? (
                    <p>
                      Picked up{' '}
                      {formatIndianDate(parcel.pickedUpAt, {
                        includeTime: true,
                      })}
                    </p>
                  ) : null}
                  {parcel.deliveredAt ? (
                    <p>
                      Delivered{' '}
                      {formatIndianDate(parcel.deliveredAt, {
                        includeTime: true,
                      })}
                    </p>
                  ) : null}
                  {parcel.returnedAt ? (
                    <p>
                      Returned to the seller{' '}
                      {formatIndianDate(parcel.returnedAt, {
                        includeTime: true,
                      })}
                    </p>
                  ) : null}
                  {parcel.lineIds.length ? (
                    <p>
                      Items:{' '}
                      {order.lines
                        .filter((line) => parcel.lineIds.includes(line.id))
                        .map((line) => `${line.quantity} × ${line.title}`)
                        .join(', ')}
                    </p>
                  ) : null}
                  {parcel.tracking.length ? (
                    <details>
                      <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-brand-strong">
                        Courier reports ({parcel.tracking.length})
                      </summary>
                      <ol className="mt-1 grid gap-1 border-l pl-3">
                        {parcel.tracking.toReversed().map((event, index) => (
                          <li key={`${event.status}-${index}`}>
                            {courierStatusLabel(event.status)}
                            <span className="text-muted">
                              {event.location ? ` · ${event.location}` : ''}
                              {event.happenedAt
                                ? ` · ${formatIndianDate(event.happenedAt, { includeTime: true })}`
                                : ''}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </details>
                  ) : null}
                </Card>
              ))
            ) : (
              <p className="text-sm text-muted">
                No parcels have been dispatched.
              </p>
            )}
          </section>
          <section aria-labelledby="payments" className="grid gap-3">
            <h2 id="payments" className="text-lg font-semibold">
              Payments
            </h2>
            {order.payments.length ? (
              order.payments.map((payment) => (
                <Card key={payment.id} className="grid gap-2 text-sm">
                  <h3 className="font-semibold">
                    {PAYMENT_PROVIDER[payment.provider] ??
                      formatStatusLabel(payment.provider)}{' '}
                    · {formatStatusLabel(payment.status)}
                  </h3>
                  <p>{formatInr(payment.amountPaise)}</p>
                  <p>
                    {formatIndianDate(payment.createdAt, { includeTime: true })}
                  </p>
                  {payment.method && payment.method !== 'cod' ? (
                    <p>Method: {formatStatusLabel(payment.method)}</p>
                  ) : null}
                  {payment.providerOrderId ? (
                    <p className="break-all">
                      Provider order: {payment.providerOrderId}
                    </p>
                  ) : null}
                  {payment.providerPaymentId ? (
                    <p className="break-all">
                      Provider payment: {payment.providerPaymentId}
                    </p>
                  ) : null}
                  {payment.failureReason ? (
                    <Notice tone="danger" title="Payment failed">
                      {payment.failureReason}
                    </Notice>
                  ) : null}
                </Card>
              ))
            ) : (
              <p className="text-sm text-muted">No payments recorded.</p>
            )}
          </section>
          <section aria-labelledby="history" className="grid gap-3">
            <h2 id="history" className="text-lg font-semibold">
              Order history
            </h2>
            {order.events.length ? (
              <ol className="grid gap-3">
                {order.events.map((event) => (
                  <li key={event.id}>
                    <Card className="grid gap-1 text-sm">
                      <h3 className="font-semibold">
                        {formatStatusLabel(event.eventType)}
                      </h3>
                      <p>
                        {formatIndianDate(event.createdAt, {
                          includeTime: true,
                        })}{' '}
                        · {formatStatusLabel(event.actorRole)}
                      </p>
                      {event.orderItemId ? (
                        <p>
                          Line{' '}
                          {order.lines.find(
                            (line) => line.id === event.orderItemId,
                          )?.lineNumber ?? event.orderItemId}
                        </p>
                      ) : null}
                      {event.fromStatus || event.toStatus ? (
                        <p>
                          {event.fromStatus
                            ? formatStatusLabel(event.fromStatus)
                            : 'New'}{' '}
                          →{' '}
                          {event.toStatus
                            ? formatStatusLabel(event.toStatus)
                            : 'Unchanged'}
                        </p>
                      ) : null}
                      {event.note ? (
                        <p className="whitespace-pre-wrap">{event.note}</p>
                      ) : null}
                    </Card>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-muted">No events recorded.</p>
            )}
          </section>
        </div>
        <div className="grid min-w-0 gap-4">
          <Card className="grid gap-3">
            <h2 className="text-lg font-semibold">Order total</h2>
            <OrderTotals {...order} />
            <p className="text-sm">
              {order.paymentMethod === 'cod'
                ? 'Cash on delivery'
                : 'Online payment'}
            </p>
            {order.paidAt ? (
              <p className="text-sm">
                Paid {formatIndianDate(order.paidAt, { includeTime: true })}
              </p>
            ) : null}
            {order.cancelledAt ? (
              <p className="text-sm">
                Cancelled{' '}
                {formatIndianDate(order.cancelledAt, { includeTime: true })}
              </p>
            ) : null}
            {order.completedAt ? (
              <p className="text-sm">
                Completed{' '}
                {formatIndianDate(order.completedAt, { includeTime: true })}
              </p>
            ) : null}
          </Card>
          <Card className="grid gap-3">
            <h2 className="text-lg font-semibold">Buyer and delivery</h2>
            <p>{order.buyerName}</p>
            <p className="text-sm">{order.buyerPhone}</p>
            {order.buyerEmail ? (
              <p className="text-sm break-all">{order.buyerEmail}</p>
            ) : null}
            <AddressLines address={order.shippingAddress} />
          </Card>
          <Card className="grid gap-3">
            <h2 className="text-lg font-semibold">Invoices</h2>
            {order.invoices.length ? (
              <ul className="grid gap-4">
                {order.invoices.map((invoice) => (
                  <li key={invoice.id} className="grid gap-1 text-sm">
                    <h3 className="font-mono font-semibold break-all">
                      {invoice.invoiceNumber}
                    </h3>
                    <p>{invoice.sellerName}</p>
                    <p>{formatInr(invoice.totalPaise)}</p>
                    <p>Issued {formatIndianDate(invoice.issuedAt)}</p>
                    {invoice.cancelledAt ? (
                      <>
                        <StatusBadge tone="danger">Cancelled</StatusBadge>
                        <p>{invoice.cancelReason}</p>
                      </>
                    ) : null}
                    {invoice.pdfReady ? (
                      <InvoiceDownload id={invoice.id} area="admin" />
                    ) : (
                      <Notice title="Invoice PDF is not ready">
                        Refresh the order to check again.
                      </Notice>
                    )}
                    <AdminInvoiceAction
                      invoiceId={invoice.id}
                      invoiceNumber={invoice.invoiceNumber}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">No invoices available yet.</p>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}
