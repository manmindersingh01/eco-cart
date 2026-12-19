'use client'

import type { SellerOrderView, ShipmentStatus } from '@ecokart/core'
import { useRouter } from 'next/navigation'
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog'
import { Card, Notice, StatusBadge } from '@/components/ui/feedback'
import { Checkbox, Field, Input } from '@/components/ui/form-controls'
import { PrivateFileDownload } from '@/components/ui/private-file-download'
import { ApiError, apiRequest } from '@/lib/api-client'
import { cx } from '@/lib/classes'
import { formatIndianDate, formatInr } from '@/lib/format'
import { courierStatusLabel } from '@/lib/order-display'

type Line = Pick<
  SellerOrderView['lines'][number],
  'id' | 'title' | 'sku' | 'quantity' | 'status'
>

/** A parcel as the page hands it over, with times as text. */
export interface DispatchParcel {
  id: string
  provider: 'manual' | 'shiprocket'
  status: ShipmentStatus
  courierName: string
  trackingNumber: string | null
  trackingUrl: string | null
  courierStatus: string | null
  courierStatusAt: string | null
  weightGrams: number | null
  lengthCm: number | null
  breadthCm: number | null
  heightCm: number | null
  collectPaise: number | null
  failureReason: string | null
  labelReady: boolean
  canCancelBooking: boolean
  dispatchedAt: string
  deliveredAt: string | null
  lineTitles: string[]
}

type Method = 'shiprocket' | 'manual'

/** While a parcel is being booked, the page refreshes itself this often. */
const BOOKING_REFRESH_MS = 4_000
/** And gives up after this long; the seller can refresh by hand. */
const BOOKING_REFRESH_LIMIT_MS = 3 * 60_000

export function DispatchManager({
  orderId,
  lines,
  parcels,
  cod,
  courierBooking,
}: {
  orderId: string
  lines: Line[]
  parcels: DispatchParcel[]
  cod: boolean
  /** Shiprocket is switched on, so EcoKart can book the courier. */
  courierBooking: boolean
}) {
  const router = useRouter()
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [refreshing, startTransition] = useTransition()
  const [selected, setSelected] = useState<string[]>([])
  const [method, setMethod] = useState<Method>(
    courierBooking ? 'shiprocket' : 'manual',
  )
  const [problem, setProblem] = useState<{
    message: string
    issues: string[]
  } | null>(null)
  const [success, setSuccess] = useState('')
  const pending = busy || refreshing
  const available = lines.filter((line) => line.status === 'confirmed')
  const booking = parcels.some((parcel) => parcel.status === 'booking')

  // Shiprocket answers the worker in a few seconds; show it without a click.
  useEffect(() => {
    if (!booking) return undefined
    const started = Date.now()
    const timer = window.setInterval(() => {
      if (Date.now() - started > BOOKING_REFRESH_LIMIT_MS) {
        window.clearInterval(timer)
        return
      }
      startTransition(() => router.refresh())
    }, BOOKING_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [booking, router])

  async function save(
    path: string,
    json: unknown,
    message: string,
    form?: HTMLFormElement,
  ) {
    if (lock.current || refreshing) return
    lock.current = true
    setBusy(true)
    setProblem(null)
    setSuccess('')
    try {
      await apiRequest(path, { method: 'POST', json })
      setSelected([])
      form?.reset()
      setSuccess(message)
    } catch (cause) {
      setProblem(
        cause instanceof ApiError
          ? { message: cause.message, issues: cause.issues }
          : {
              message:
                'The result could not be confirmed. Refresh the order before trying again.',
              issues: [],
            },
      )
    } finally {
      startTransition(() => router.refresh())
      setBusy(false)
      lock.current = false
    }
  }

  function submit(form: HTMLFormElement) {
    const values = new FormData(form)
    const lineIds = selected.filter((id) =>
      available.some((line) => line.id === id),
    )
    if (!lineIds.length) {
      setProblem({
        message: 'Select at least one item for this parcel.',
        issues: [],
      })
      return
    }
    if (method === 'shiprocket') {
      const whole = (name: string) => Number(values.get(name))
      void save(
        `/api/seller/orders/${orderId}/courier-bookings`,
        {
          lineIds,
          // Typed in kilograms, sent in grams.
          weightGrams: Math.round(Number(values.get('weightKg')) * 1000),
          lengthCm: whole('lengthCm'),
          breadthCm: whole('breadthCm'),
          heightCm: whole('heightCm'),
        },
        'Pickup requested. Shiprocket is assigning a courier; this takes a few seconds.',
        form,
      )
      return
    }
    const trackingUrl = values.get('trackingUrl')
    void save(
      `/api/seller/orders/${orderId}/shipments`,
      {
        lineIds,
        courierName: values.get('courierName'),
        trackingNumber: values.get('trackingNumber'),
        trackingUrl:
          typeof trackingUrl === 'string' ? trackingUrl.trim() || null : null,
      },
      'Parcel recorded. The buyer can now see its tracking details.',
      form,
    )
  }

  return (
    <Card className="grid gap-4">
      <h2 className="text-lg font-semibold">Dispatch and delivery</h2>
      {problem ? (
        <Notice tone="danger" title={problem.message}>
          {problem.issues.length ? (
            <ul>
              {problem.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          ) : null}
        </Notice>
      ) : null}
      {success ? <Notice tone="success" title={success} /> : null}
      {available.length ? (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            submit(event.currentTarget)
          }}
        >
          <fieldset disabled={pending} className="grid min-w-0 gap-3">
            <legend className="mb-2 font-medium">Items in this parcel</legend>
            <p className="text-sm text-muted">
              Select the whole order lines travelling together. Send another
              parcel for the remaining lines.
            </p>
            {available.map((line) => (
              <label
                key={line.id}
                className="flex min-h-11 items-center gap-3 text-sm"
              >
                <Checkbox
                  checked={selected.includes(line.id)}
                  onChange={(event) =>
                    setSelected(
                      event.target.checked
                        ? [...selected, line.id]
                        : selected.filter((id) => id !== line.id),
                    )
                  }
                />
                <span className="min-w-0 break-words">
                  {line.quantity} × {line.title} (SKU: {line.sku})
                </span>
              </label>
            ))}
          </fieldset>
          {courierBooking ? (
            <fieldset disabled={pending} className="grid min-w-0 gap-3">
              <legend className="mb-2 font-medium">How it travels</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <MethodChoice
                  checked={method === 'shiprocket'}
                  onChange={() => setMethod('shiprocket')}
                  title="Shiprocket pickup"
                >
                  EcoKart books the courier. Print the label, stick it on the
                  parcel, and hand it over when the courier comes.
                </MethodChoice>
                <MethodChoice
                  checked={method === 'manual'}
                  onChange={() => setMethod('manual')}
                  title="My own courier"
                >
                  You send it yourself and enter the courier&rsquo;s tracking
                  number.
                </MethodChoice>
              </div>
            </fieldset>
          ) : null}
          <fieldset disabled={pending} className="grid min-w-0 gap-3">
            {method === 'shiprocket' ? (
              <>
                <legend className="mb-2 font-medium">Packed parcel</legend>
                <p className="text-sm text-muted">
                  Weigh and measure the parcel as packed: the courier charges by
                  the larger of its weight and its size.
                </p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Field
                    label="Weight (kg)"
                    htmlFor="parcel-weight"
                    hint="0.75 for 750 g"
                    required
                  >
                    <Input
                      name="weightKg"
                      type="number"
                      inputMode="decimal"
                      min={0.01}
                      max={100}
                      step={0.01}
                      required
                    />
                  </Field>
                  <Field label="Length (cm)" htmlFor="parcel-length" required>
                    <Input
                      name="lengthCm"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={500}
                      step={1}
                      required
                    />
                  </Field>
                  <Field label="Breadth (cm)" htmlFor="parcel-breadth" required>
                    <Input
                      name="breadthCm"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={500}
                      step={1}
                      required
                    />
                  </Field>
                  <Field label="Height (cm)" htmlFor="parcel-height" required>
                    <Input
                      name="heightCm"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={500}
                      step={1}
                      required
                    />
                  </Field>
                </div>
              </>
            ) : (
              <>
                <legend className="mb-2 font-medium">Courier details</legend>
                <Field label="Courier name" htmlFor="dispatch-courier" required>
                  <Input name="courierName" required maxLength={100} />
                </Field>
                <Field
                  label="Tracking number"
                  htmlFor="dispatch-tracking"
                  required
                >
                  <Input name="trackingNumber" required maxLength={100} />
                </Field>
                <Field
                  label="Tracking link (optional)"
                  htmlFor="dispatch-url"
                  hint="Use a link beginning with https://."
                >
                  <Input
                    name="trackingUrl"
                    type="url"
                    pattern="https://.*"
                    maxLength={500}
                  />
                </Field>
              </>
            )}
            <Button type="submit" disabled={pending}>
              {pending
                ? 'Saving…'
                : method === 'shiprocket'
                  ? 'Book pickup'
                  : 'Record dispatch'}
            </Button>
          </fieldset>
        </form>
      ) : (
        <p className="text-sm text-muted">No items are waiting for dispatch.</p>
      )}
      {parcels.length ? (
        <ul className="grid gap-4" aria-label="Parcels">
          {parcels.toReversed().map((parcel) => (
            <li key={parcel.id} className="grid gap-2 border-t pt-4">
              <ParcelSummary parcel={parcel} cod={cod} />
              <ParcelActions
                parcel={parcel}
                cod={cod}
                pending={pending}
                onCancel={() =>
                  void save(
                    `/api/seller/shipments/${parcel.id}/cancel-booking`,
                    {},
                    'Pickup cancelled. The items are back in your list to dispatch.',
                  )
                }
                onDelivered={() =>
                  void save(
                    `/api/seller/shipments/${parcel.id}/delivered`,
                    {},
                    'Delivery recorded. Order details have been refreshed.',
                  )
                }
              />
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  )
}

function MethodChoice({
  checked,
  onChange,
  title,
  children,
}: {
  checked: boolean
  onChange: () => void
  title: string
  children: ReactNode
}) {
  return (
    <label
      className={cx(
        'flex cursor-pointer items-start gap-3 rounded-xl border bg-surface p-4 has-focus-visible:outline-2 has-focus-visible:outline-brand',
        checked ? 'border-brand ring-1 ring-brand' : 'hover:border-brand/60',
      )}
    >
      <input
        type="radio"
        name="dispatch-method"
        checked={checked}
        onChange={onChange}
        className="mt-0.5 size-5 shrink-0 accent-brand"
      />
      <span className="grid min-w-0 gap-1 font-medium">
        {title}
        <span className="text-sm font-normal text-muted">{children}</span>
      </span>
    </label>
  )
}

const STATUS_BADGE: Record<
  ShipmentStatus,
  { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }
> = {
  booking: { label: 'Booking courier…', tone: 'warning' },
  booking_failed: { label: 'Booking failed', tone: 'danger' },
  dispatched: { label: 'On its way', tone: 'neutral' },
  delivered: { label: 'Delivered', tone: 'success' },
  cancelled: { label: 'Pickup cancelled', tone: 'neutral' },
  returned: { label: 'Returned to you', tone: 'warning' },
}

function ParcelSummary({
  parcel,
  cod,
}: {
  parcel: DispatchParcel
  cod: boolean
}) {
  const badge = STATUS_BADGE[parcel.status]
  const size =
    parcel.weightGrams !== null
      ? `${parcel.weightGrams >= 1000 ? `${parcel.weightGrams / 1000} kg` : `${parcel.weightGrams} g`}, ${parcel.lengthCm} × ${parcel.breadthCm} × ${parcel.heightCm} cm`
      : null
  return (
    <div className="grid gap-1 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 font-medium break-words">
          {parcel.trackingNumber
            ? `${parcel.courierName}: ${parcel.trackingNumber}`
            : parcel.provider === 'shiprocket'
              ? 'Shiprocket pickup'
              : parcel.courierName}
        </p>
        <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
      </div>
      {parcel.lineTitles.length ? (
        <p className="text-muted break-words">{parcel.lineTitles.join(', ')}</p>
      ) : null}
      {size ? <p className="text-muted">{size}</p> : null}
      {parcel.status === 'dispatched' && parcel.courierStatus ? (
        <p>
          {courierStatusLabel(parcel.courierStatus)}
          {parcel.courierStatusAt ? (
            <span className="text-muted">
              {' '}
              ·{' '}
              {formatIndianDate(parcel.courierStatusAt, { includeTime: true })}
            </span>
          ) : null}
        </p>
      ) : null}
      {cod &&
      parcel.provider === 'shiprocket' &&
      parcel.collectPaise &&
      (parcel.status === 'booking' || parcel.status === 'dispatched') ? (
        <p>The courier collects {formatInr(parcel.collectPaise)} in cash.</p>
      ) : null}
      {parcel.status === 'booking_failed' && parcel.failureReason ? (
        <Notice tone="danger" title="Booking failed">
          <p>{parcel.failureReason}</p>
          <p className="mt-1">
            The items are back in your list. Check the details and book again,
            or send them with your own courier.
          </p>
        </Notice>
      ) : null}
      {parcel.status === 'delivered' && parcel.deliveredAt ? (
        <p className="text-muted">
          Delivered {formatIndianDate(parcel.deliveredAt)}
        </p>
      ) : null}
      {parcel.status === 'returned' ? (
        <p className="text-muted">
          The courier could not deliver it and brought it back. These items are
          cancelled, their stock is back on sale, and the sale is taken off your
          earnings.
        </p>
      ) : null}
    </div>
  )
}

function ParcelActions({
  parcel,
  cod,
  pending,
  onCancel,
  onDelivered,
}: {
  parcel: DispatchParcel
  cod: boolean
  pending: boolean
  onCancel: () => void
  onDelivered: () => void
}) {
  if (parcel.status !== 'dispatched') return null
  if (parcel.provider === 'manual') {
    return (
      <div>
        <ConfirmationDialog
          title={`Mark ${parcel.trackingNumber} delivered?`}
          description={
            cod
              ? 'Confirm that the buyer received this parcel. Cash on delivery is recorded as collected when the final parcel in the order is delivered.'
              : 'Confirm that the buyer received this parcel. This cannot be undone here.'
          }
          trigger="Mark delivered"
          confirmLabel="Confirm delivery"
          triggerDisabled={pending}
          onConfirm={onDelivered}
        />
      </div>
    )
  }
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-start gap-x-6">
        {parcel.labelReady ? (
          <PrivateFileDownload
            href={`/api/shipments/${parcel.id}/label?as=seller`}
            label="Download shipping label"
            unavailableTitle="Label unavailable"
            help="Refresh this page and try again. If it is still unavailable, contact EcoKart."
          />
        ) : null}
        {parcel.trackingUrl ? (
          <a
            href={parcel.trackingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 w-fit items-center font-semibold text-brand-strong underline-offset-4 hover:underline"
          >
            Track this parcel
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
      </div>
      <p className="text-sm text-muted">
        Shiprocket marks it delivered when the courier reports it.
      </p>
      {parcel.canCancelBooking ? (
        <div>
          <ConfirmationDialog
            title="Cancel this pickup?"
            description="The courier will not come for this parcel, and its items go back to your list to dispatch. Do this before the courier collects it."
            trigger="Cancel pickup"
            confirmLabel="Cancel pickup"
            dismissLabel="Keep pickup"
            danger
            triggerDisabled={pending}
            onConfirm={onCancel}
          />
        </div>
      ) : null}
    </div>
  )
}
