import { formatRupees as rupees } from '../../lib/money.ts'
import { stateName } from '../../lib/states.ts'
import type { EmailOtpPurpose } from './types.ts'

/*
 * Message wording. Plain text is the main form; the HTML version carries the
 * same words. Every value put into HTML is escaped.
 */

const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

const minutesUntil = (expiresAt: Date, now: Date) =>
  Math.max(1, Math.round((expiresAt.getTime() - now.getTime()) / 60_000))

export function otpEmailSubject(purpose: EmailOtpPurpose): string {
  return purpose === 'sign-in'
    ? 'Your EcoKart sign-in code'
    : 'Your EcoKart verification code'
}

export function renderOtpEmail(
  code: string,
  expiresAt: Date,
  now: Date,
): { text: string; html: string } {
  const minutes = minutesUntil(expiresAt, now)
  const lines = [
    `Your EcoKart code is ${code}.`,
    `It works once and expires in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    'If you did not ask for it, you can ignore this email.',
    'Never share this code with anyone, including anyone who says they are from EcoKart.',
  ]
  return {
    text: lines.join('\n\n'),
    html: [
      `<p>Your EcoKart code is</p>`,
      `<p style="font-size:28px;font-weight:600;letter-spacing:4px">${escapeHtml(code)}</p>`,
      ...lines.slice(1).map((line) => `<p>${escapeHtml(line)}</p>`),
    ].join('\n'),
  }
}

/** Kept short: one SMS segment. The DLT template must match it exactly. */
export function renderOtpSms(code: string, expiresAt: Date, now: Date): string {
  const minutes = minutesUntil(expiresAt, now)
  return `${code} is your EcoKart code. It expires in ${minutes} min. Do not share it with anyone.`
}

// Order emails (backend spec steps 12 and 13).

const orderDate = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Kolkata',
})

const asHtml = (lines: string[]) =>
  lines
    .map((line) =>
      line === '' ? '' : `<p>${escapeHtml(line).replaceAll('\n', '<br>')}</p>`,
    )
    .filter(Boolean)
    .join('\n')

export function orderPlacedSubject(orderNumber: string): string {
  return `Your EcoKart order ${orderNumber} is placed`
}

export function renderOrderPlacedEmail(order: {
  orderNumber: string
  buyerName: string
  placedAt: string
  paymentMethod: 'razorpay' | 'cod'
  lines: {
    title: string
    options: Record<string, string>
    quantity: number
    lineTotalPaise: number
  }[]
  subtotalPaise: number
  discountPaise: number
  deliveryPaise: number
  totalPaise: number
  shippingAddress: {
    fullName: string
    line1: string
    line2: string | null
    landmark: string | null
    city: string
    stateCode: string
    pincode: string
    phone: string
  }
}): { text: string; html: string } {
  const address = order.shippingAddress
  const items = order.lines.map((line) => {
    const options = Object.values(line.options)
    const name = options.length
      ? `${line.title} (${options.join(', ')})`
      : line.title
    return `${name} × ${line.quantity}: ${rupees(line.lineTotalPaise)}`
  })
  const lines = [
    `Hello ${order.buyerName || address.fullName},`,
    `Thank you for your order ${order.orderNumber}, placed on ${orderDate.format(new Date(order.placedAt))}.`,
    items.join('\n'),
    [
      `Items: ${rupees(order.subtotalPaise)}`,
      ...(order.discountPaise > 0
        ? [`Coupon: -${rupees(order.discountPaise)}`]
        : []),
      `Delivery: ${order.deliveryPaise > 0 ? rupees(order.deliveryPaise) : 'Free'}`,
      `Total: ${rupees(order.totalPaise)}`,
    ].join('\n'),
    order.paymentMethod === 'cod'
      ? 'Please keep the total ready in cash for the delivery.'
      : 'Your payment is received.',
    [
      'Delivering to:',
      address.fullName,
      address.line1,
      ...(address.line2 ? [address.line2] : []),
      ...(address.landmark ? [address.landmark] : []),
      `${address.city}, ${stateName(address.stateCode) ?? address.stateCode} ${address.pincode}`,
      `Phone: ${address.phone}`,
    ].join('\n'),
    'We will email you again when your items are dispatched.',
  ]
  return { text: lines.join('\n\n'), html: asHtml(lines) }
}

export function paymentReceivedSubject(orderNumber: string): string {
  return `Payment received for order ${orderNumber}`
}

/** Razorpay's payment methods, as a buyer would say them. */
const PAYMENT_METHODS: Record<string, string> = {
  upi: 'UPI',
  card: 'card',
  netbanking: 'net banking',
  wallet: 'wallet',
  emi: 'EMI',
  paylater: 'pay later',
}

export function renderPaymentReceivedEmail(payment: {
  orderNumber: string
  amountPaise: number
  method: string | null
  paidAt: string
}): { text: string; html: string } {
  const method = payment.method && PAYMENT_METHODS[payment.method]
  const lines = [
    `We have received your payment of ${rupees(payment.amountPaise)} for order ${payment.orderNumber} on ${orderDate.format(new Date(payment.paidAt))}${method ? ` by ${method}` : ''}.`,
    'Your invoice will be ready to download from your order shortly.',
  ]
  return { text: lines.join('\n\n'), html: asHtml(lines) }
}

const lineName = (line: {
  title: string
  options: Record<string, string>
  quantity: number
}) => {
  const options = Object.values(line.options)
  const name = options.length
    ? `${line.title} (${options.join(', ')})`
    : line.title
  return `${name} × ${line.quantity}`
}

export function dispatchedSubject(orderNumber: string): string {
  return `Your EcoKart order ${orderNumber} is on its way`
}

export function renderDispatchedEmail(shipment: {
  orderNumber: string
  buyerName: string
  lines: { title: string; options: Record<string, string>; quantity: number }[]
  courierName: string
  trackingNumber: string
  trackingUrl: string | null
  wholeOrder: boolean
  firstParcel: boolean
}): { text: string; html: string } {
  const lines = [
    `Hello ${shipment.buyerName},`,
    !shipment.wholeOrder
      ? `Part of your order ${shipment.orderNumber} is on its way. We will email you again when the rest is dispatched.`
      : shipment.firstParcel
        ? `Your order ${shipment.orderNumber} is on its way.`
        : `The rest of your order ${shipment.orderNumber} is on its way.`,
    shipment.lines.map(lineName).join('\n'),
    [
      `Courier: ${shipment.courierName}`,
      `Tracking number: ${shipment.trackingNumber}`,
      ...(shipment.trackingUrl ? [`Track it: ${shipment.trackingUrl}`] : []),
    ].join('\n'),
    'Thank you for shopping with EcoKart.',
  ]
  return { text: lines.join('\n\n'), html: asHtml(lines) }
}

export function cancelledSubject(orderNumber: string, partial = false): string {
  return partial
    ? `Items from your EcoKart order ${orderNumber} are cancelled`
    : `Your EcoKart order ${orderNumber} is cancelled`
}

export function renderCancelledEmail(order: {
  orderNumber: string
  buyerName: string
  placedAt: string
  cancelledBy: 'buyer' | 'ecokart'
  reason: string
  lines: { title: string; options: Record<string, string>; quantity: number }[]
  partial?: boolean
  money: { kind: 'refund'; amountPaise: number } | { kind: 'nothing_charged' }
}): { text: string; html: string } {
  const placed = orderDate.format(new Date(order.placedAt))
  const lines = [
    `Hello ${order.buyerName},`,
    order.partial
      ? `We are sorry: these items from your order ${order.orderNumber}, placed on ${placed}, have been cancelled. The rest of the order carries on. Reason: ${order.reason}`
      : order.cancelledBy === 'buyer'
        ? `As you asked, your order ${order.orderNumber}, placed on ${placed}, is cancelled.`
        : `We are sorry: your order ${order.orderNumber}, placed on ${placed}, has been cancelled. Reason: ${order.reason}`,
    order.lines.map(lineName).join('\n'),
    order.money.kind === 'refund'
      ? `We will refund ${rupees(order.money.amountPaise)} to the way you paid, and email you when the refund is made.`
      : order.partial
        ? 'You pay nothing for these items.'
        : 'Nothing was charged for this order.',
  ]
  return { text: lines.join('\n\n'), html: asHtml(lines) }
}

export function refundRecordedSubject(orderNumber: string): string {
  return `Your refund for EcoKart order ${orderNumber}`
}

export function renderRefundRecordedEmail(refund: {
  orderNumber: string
  buyerName: string
  amountPaise: number
  method: 'gateway' | 'bank_transfer'
  lines: { title: string; options: Record<string, string>; quantity: number }[]
}): { text: string; html: string } {
  const lines = [
    `Hello ${refund.buyerName},`,
    `We have refunded ${rupees(refund.amountPaise)} for order ${refund.orderNumber}.`,
    ...(refund.lines.length > 0
      ? [['For your return of:', ...refund.lines.map(lineName)].join('\n')]
      : []),
    refund.method === 'gateway'
      ? 'It goes back the way you paid. Your bank may take a few working days to show it.'
      : 'We sent it to your bank account by bank transfer.',
    'Thank you for shopping with EcoKart.',
  ]
  return { text: lines.join('\n\n'), html: asHtml(lines) }
}

export function sellerApplicationSubject(
  decision: 'approved' | 'rejected',
): string {
  return decision === 'approved'
    ? 'You can now sell on EcoKart'
    : 'Your EcoKart seller application needs changes'
}

export function renderSellerApplicationEmail(application: {
  displayName: string
  decision: 'approved' | 'rejected'
  reason: string | null
}): { text: string; html: string } {
  const lines =
    application.decision === 'approved'
      ? [
          `Your application to sell as ${application.displayName} is approved.`,
          'Sign in with the same account to open the seller portal and add your products. You can still shop on EcoKart as before.',
        ]
      : [
          `Your application to sell as ${application.displayName} was not approved.`,
          `Reason: ${application.reason ?? 'not given'}`,
          'You can change your application and apply again from your account.',
        ]
  return { text: lines.join('\n\n'), html: asHtml(lines) }
}

// Courier progress and the seller's order emails (backend spec step 21).

type ShippedLine = {
  title: string
  options: Record<string, string>
  quantity: number
}

const trackingLines = (parcel: {
  courierName: string
  trackingNumber: string
  trackingUrl: string | null
}) =>
  [
    `Courier: ${parcel.courierName}`,
    `Tracking number: ${parcel.trackingNumber}`,
    ...(parcel.trackingUrl ? [`Track it: ${parcel.trackingUrl}`] : []),
  ].join('\n')

export function outForDeliverySubject(orderNumber: string): string {
  return `Your EcoKart order ${orderNumber} is out for delivery`
}

export function renderOutForDeliveryEmail(parcel: {
  orderNumber: string
  buyerName: string
  lines: ShippedLine[]
  courierName: string
  trackingNumber: string
  trackingUrl: string | null
  collectPaise: number | null
}): { text: string; html: string } {
  const lines = [
    `Hello ${parcel.buyerName},`,
    `Your parcel from order ${parcel.orderNumber} is out for delivery and should reach you today.`,
    parcel.lines.map(lineName).join('\n'),
    parcel.collectPaise
      ? `Please keep ${rupees(parcel.collectPaise)} ready: you pay the courier in cash when it arrives.`
      : 'It is paid for, so there is nothing to pay the courier.',
    trackingLines(parcel),
  ]
  return { text: lines.join('\n\n'), html: asHtml(lines) }
}

export function deliveryAttemptedSubject(orderNumber: string): string {
  return `We could not deliver your EcoKart order ${orderNumber}`
}

export function renderDeliveryAttemptedEmail(parcel: {
  orderNumber: string
  buyerName: string
  lines: ShippedLine[]
  courierName: string
  trackingNumber: string
  trackingUrl: string | null
  collectPaise: number | null
}): { text: string; html: string } {
  const lines = [
    `Hello ${parcel.buyerName},`,
    `The courier tried to deliver your parcel from order ${parcel.orderNumber} but could not.`,
    parcel.lines.map(lineName).join('\n'),
    `The courier will try again. Please keep your phone reachable${parcel.collectPaise ? ` and ${rupees(parcel.collectPaise)} ready in cash` : ''}. If it cannot be delivered, it goes back to the seller and the order is cancelled.`,
    trackingLines(parcel),
  ]
  return { text: lines.join('\n\n'), html: asHtml(lines) }
}

export function deliveredSubject(orderNumber: string): string {
  return `Your EcoKart order ${orderNumber} is delivered`
}

export function renderDeliveredEmail(parcel: {
  orderNumber: string
  buyerName: string
  lines: ShippedLine[]
}): { text: string; html: string } {
  const lines = [
    `Hello ${parcel.buyerName},`,
    `Your parcel from order ${parcel.orderNumber} has been delivered.`,
    parcel.lines.map(lineName).join('\n'),
    'If something is wrong with an item, you can ask for a return from your order on EcoKart. You can also review what you bought there.',
    'Thank you for shopping with EcoKart.',
  ]
  return { text: lines.join('\n\n'), html: asHtml(lines) }
}

export function sellerNewOrderSubject(orderNumber: string): string {
  return `New EcoKart order ${orderNumber} to dispatch`
}

/** The day a dispatch-by moment falls on: the end of 22 Dec is 22 Dec. */
const lastDay = (endOfDay: string) =>
  orderDate.format(new Date(new Date(endOfDay).getTime() - 1))

export function renderSellerNewOrderEmail(order: {
  orderNumber: string
  sellerName: string
  placedAt: string
  dispatchBy?: string
  paymentMethod: 'razorpay' | 'cod'
  lines: {
    title: string
    options: Record<string, string>
    quantity: number
    lineTotalPaise: number
  }[]
}): { text: string; html: string } {
  const placed = orderDate.format(new Date(order.placedAt))
  const lines = [
    `Hello ${order.sellerName},`,
    `You have a new order, ${order.orderNumber}, placed on ${placed}.`,
    order.lines
      .map((line) => `${lineName(line)}: ${rupees(line.lineTotalPaise)}`)
      .join('\n'),
    order.paymentMethod === 'cod'
      ? 'The buyer pays cash on delivery.'
      : 'The buyer has paid online.',
    order.dispatchBy
      ? `Please mark it ready to ship by the end of ${lastDay(order.dispatchBy)}, from Orders in your EcoKart seller portal, where you book the pickup and print the label. Items not dispatched in time are cancelled.`
      : 'Pack it and dispatch it from Orders in your EcoKart seller portal, where you can book the pickup and print the label.',
  ]
  return { text: lines.join('\n\n'), html: asHtml(lines) }
}

export function sellerOrderCancelledSubject(
  orderNumber: string,
  kind: 'cancelled' | 'returned',
): string {
  return kind === 'cancelled'
    ? `EcoKart order ${orderNumber} is cancelled: do not dispatch it`
    : `A parcel from EcoKart order ${orderNumber} is coming back to you`
}

export function renderSellerOrderCancelledEmail(order: {
  orderNumber: string
  sellerName: string
  kind: 'cancelled' | 'returned'
  reason: string
  lines: ShippedLine[]
}): { text: string; html: string } {
  const lines = [
    `Hello ${order.sellerName},`,
    order.kind === 'cancelled'
      ? `Order ${order.orderNumber} has been cancelled, so please do not dispatch these items. Reason: ${order.reason}`
      : `The courier could not deliver these items from order ${order.orderNumber} and is bringing them back to you.`,
    order.lines.map(lineName).join('\n'),
    order.kind === 'cancelled'
      ? 'Their stock is back on sale, and the sale is taken off your earnings.'
      : 'They are cancelled, their stock is back on sale, and the sale is taken off your earnings. Check the parcel when it arrives.',
  ]
  return { text: lines.join('\n\n'), html: asHtml(lines) }
}
