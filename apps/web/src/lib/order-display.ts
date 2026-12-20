import type { LineStatus, OrderProgress, PaymentState } from '@ecokart/core'

/*
 * Plain words for an order's state, shared by the buyer's order pages. They
 * run in the browser too, so they import only types from @ecokart/core.
 */

type Tone = 'neutral' | 'success' | 'warning' | 'danger'

export const PROGRESS: Record<OrderProgress, { label: string; tone: Tone }> = {
  awaiting_payment: { label: 'Waiting for payment', tone: 'warning' },
  confirmed: { label: 'Confirmed', tone: 'neutral' },
  ready_to_ship: { label: 'Ready to ship', tone: 'neutral' },
  partly_dispatched: { label: 'Partly dispatched', tone: 'neutral' },
  dispatched: { label: 'Dispatched', tone: 'neutral' },
  delivered: { label: 'Delivered', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
}

/**
 * A dispatch-by moment, the end of a day in India, as the day it falls on
 * and how close it is: `overdue` once passed, `today` on its last day.
 */
export function dispatchDeadline(
  dispatchBy: Date | string,
  now: Date = new Date(),
): { day: string; state: 'upcoming' | 'today' | 'overdue' } {
  const end = new Date(dispatchBy).getTime()
  const lastMoment = new Date(end - 1)
  const indiaDay = new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  })
  return {
    day: indiaDay.format(lastMoment),
    state:
      now.getTime() >= end
        ? 'overdue'
        : indiaDay.format(now) === indiaDay.format(lastMoment)
          ? 'today'
          : 'upcoming',
  }
}

export const PAYMENT_STATE: Record<PaymentState, string> = {
  awaiting_payment: 'Not paid yet',
  paid: 'Paid online',
  pay_on_delivery: 'Due on delivery',
  refund_due: 'Refund on its way',
  refunded: 'Refunded',
  not_charged: 'Not charged',
}

/**
 * A dispatched line whose Shiprocket parcel waits for the courier is ready
 * to ship: it ships when the courier collects it, as on other marketplaces.
 */
export function lineStatusOf(line: {
  status: LineStatus
  shipment: {
    provider: 'manual' | 'shiprocket'
    status: string
    pickedUpAt: Date | string | null
  } | null
}): { label: string; tone: Tone } {
  const { shipment } = line
  return line.status === 'dispatched' &&
    shipment?.provider === 'shiprocket' &&
    !shipment.pickedUpAt
    ? { label: 'Ready to ship', tone: 'neutral' }
    : LINE_STATUS[line.status]
}

export const LINE_STATUS: Record<LineStatus, { label: string; tone: Tone }> = {
  confirmed: { label: 'Being packed', tone: 'neutral' },
  dispatched: { label: 'Dispatched', tone: 'neutral' },
  delivered: { label: 'Delivered', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
  return_requested: { label: 'Return requested', tone: 'warning' },
  returned: { label: 'Returned', tone: 'neutral' },
}

/*
 * What the courier last reported about a Shiprocket parcel, in plain words.
 * Shiprocket writes its statuses in capitals, such as OUT FOR DELIVERY, and
 * changes their case from one answer to the next, so they are matched in
 * capitals; anything not listed is shown in sentence case.
 */
const COURIER_WORDS: Record<string, string> = {
  'AWB ASSIGNED': 'Courier assigned',
  'LABEL GENERATED': 'Label ready',
  'PICKUP SCHEDULED': 'Pickup scheduled',
  'PICKUP GENERATED': 'Pickup scheduled',
  'PICKUP QUEUED': 'Pickup scheduled',
  'PICKUP RESCHEDULED': 'Pickup rescheduled',
  'PICKUP BOOKED': 'Pickup scheduled',
  'SHIPMENT BOOKED': 'Pickup scheduled',
  'MANIFEST GENERATED': 'Ready for pickup',
  'OUT FOR PICKUP': 'Courier on the way to collect it',
  'PICKUP ERROR': 'Pickup missed; the courier will try again',
  'PICKUP EXCEPTION': 'Pickup missed; the courier will try again',
  'PICKED UP': 'Picked up',
  SHIPPED: 'Shipped',
  'IN TRANSIT': 'In transit',
  'REACHED AT DESTINATION HUB': 'At the nearest courier hub',
  'OUT FOR DELIVERY': 'Out for delivery',
  UNDELIVERED: 'Delivery attempted; the courier will try again',
  DELAYED: 'Delayed',
  DELIVERED: 'Delivered',
  'RTO INITIATED': 'Returning to the seller',
  'RTO IN TRANSIT': 'Returning to the seller',
  'RTO NDR': 'Returning to the seller',
  'RTO OFD': 'Returning to the seller',
  'RTO DELIVERED': 'Returned to the seller',
  'RTO ACKNOWLEDGED': 'Returned to the seller',
  CANCELED: 'Cancelled',
  CANCELLED: 'Cancelled',
  LOST: 'Lost by the courier',
  DAMAGED: 'Damaged in transit',
}

export function courierStatusLabel(status: string): string {
  const words = status
    .trim()
    .replaceAll(/[\s_]+/g, ' ')
    .toUpperCase()
  const known = COURIER_WORDS[words]
  if (known) return known
  const lower = words.toLowerCase()
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}
