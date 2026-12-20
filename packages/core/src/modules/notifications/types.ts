import { z } from 'zod'

export type EmailOtpPurpose =
  'sign-in' | 'email-verification' | 'forget-password' | 'change-email'

/**
 * The outbox payload of an `otp` email. `code` is sealed with
 * MESSAGE_ENCRYPTION_KEY and set to null once the email is sent or given up.
 */
export const otpEmailPayload = z.object({
  code: z.string().nullable(),
  purpose: z.enum([
    'sign-in',
    'email-verification',
    'forget-password',
    'change-email',
  ]),
  expiresAt: z.iso.datetime(),
})
export type OtpEmailPayload = z.infer<typeof otpEmailPayload>

/** The data of a send-sms job; `code` is sealed. */
export const otpSmsJob = z.object({
  to: z.string(),
  code: z.string(),
  expiresAt: z.iso.datetime(),
})
export type OtpSmsJob = z.infer<typeof otpSmsJob>

export const sendEmailJob = z.object({ outboxId: z.number().int() })
export type SendEmailJob = z.infer<typeof sendEmailJob>

// Order emails (backend spec steps 12 and 13). The payload holds everything
// the email shows, frozen when it is queued, so sending never reads orders.

const shippingAddress = z.object({
  fullName: z.string(),
  phone: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  landmark: z.string().nullable(),
  city: z.string(),
  stateCode: z.string(),
  pincode: z.string(),
})

const emailLine = z.object({
  title: z.string(),
  options: z.record(z.string(), z.string()),
  quantity: z.number().int(),
  lineTotalPaise: z.number().int(),
})

export const orderPlacedPayload = z.object({
  orderNumber: z.string(),
  buyerName: z.string(),
  placedAt: z.iso.datetime(),
  paymentMethod: z.enum(['razorpay', 'cod']),
  lines: z.array(emailLine).min(1),
  subtotalPaise: z.number().int(),
  discountPaise: z.number().int(),
  deliveryPaise: z.number().int(),
  totalPaise: z.number().int(),
  shippingAddress,
})
export type OrderPlacedPayload = z.infer<typeof orderPlacedPayload>

export const paymentReceivedPayload = z.object({
  orderNumber: z.string(),
  amountPaise: z.number().int(),
  /** As Razorpay reports it, for example upi or card. */
  method: z.string().nullable(),
  paidAt: z.iso.datetime(),
})
export type PaymentReceivedPayload = z.infer<typeof paymentReceivedPayload>

const shippedLine = z.object({
  title: z.string(),
  options: z.record(z.string(), z.string()),
  quantity: z.number().int(),
})

export const dispatchedPayload = z.object({
  orderNumber: z.string(),
  buyerName: z.string(),
  lines: z.array(shippedLine).min(1),
  courierName: z.string(),
  trackingNumber: z.string(),
  trackingUrl: z.string().nullable(),
  /** False while other lines of the order still wait to be dispatched. */
  wholeOrder: z.boolean(),
  /** False when an earlier parcel of the order has already gone. */
  firstParcel: z.boolean(),
})
export type DispatchedPayload = z.infer<typeof dispatchedPayload>

export const cancelledPayload = z.object({
  orderNumber: z.string(),
  buyerName: z.string(),
  placedAt: z.iso.datetime(),
  /** Who cancelled it: the buyer, or EcoKart (an administrator). */
  cancelledBy: z.enum(['buyer', 'ecokart']),
  reason: z.string(),
  lines: z.array(shippedLine).min(1),
  /** Only these lines were cancelled; the rest of the order carries on. */
  partial: z.boolean().optional(),
  /** What happens to the money. */
  money: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('refund'), amountPaise: z.number().int() }),
    z.object({ kind: z.literal('nothing_charged') }),
  ]),
})
export type CancelledPayload = z.infer<typeof cancelledPayload>

export const refundRecordedPayload = z.object({
  orderNumber: z.string(),
  buyerName: z.string(),
  amountPaise: z.number().int(),
  method: z.enum(['gateway', 'bank_transfer']),
  /** The returned items; empty for the refund of a cancelled order. */
  lines: z.array(shippedLine),
})
export type RefundRecordedPayload = z.infer<typeof refundRecordedPayload>

// Courier progress (backend spec step 21), sent to the buyer as the courier
// reports it, as other marketplaces do.

export const courierProgressPayload = z.object({
  orderNumber: z.string(),
  buyerName: z.string(),
  lines: z.array(shippedLine).min(1),
  courierName: z.string(),
  trackingNumber: z.string(),
  trackingUrl: z.string().nullable(),
  /** Cash the courier collects for this parcel; null when nothing is due. */
  collectPaise: z.number().int().nullable(),
})
export type CourierProgressPayload = z.infer<typeof courierProgressPayload>

export const deliveredPayload = z.object({
  orderNumber: z.string(),
  buyerName: z.string(),
  lines: z.array(shippedLine).min(1),
})
export type DeliveredPayload = z.infer<typeof deliveredPayload>

// The seller's order emails (backend spec step 21).

export const sellerNewOrderPayload = z.object({
  orderNumber: z.string(),
  sellerName: z.string(),
  placedAt: z.iso.datetime(),
  /** The end of the day the seller must dispatch by. */
  dispatchBy: z.iso.datetime().optional(),
  paymentMethod: z.enum(['razorpay', 'cod']),
  /** Only this seller's lines. */
  lines: z.array(emailLine).min(1),
})
export type SellerNewOrderPayload = z.infer<typeof sellerNewOrderPayload>

export const sellerOrderCancelledPayload = z.object({
  orderNumber: z.string(),
  sellerName: z.string(),
  /** Cancelled before dispatch, or back undelivered from the courier. */
  kind: z.enum(['cancelled', 'returned']),
  reason: z.string(),
  lines: z.array(shippedLine).min(1),
})
export type SellerOrderCancelledPayload = z.infer<
  typeof sellerOrderCancelledPayload
>

/** An administrator's decision on a seller application (design doc 5.4). */
export const sellerApplicationPayload = z.object({
  displayName: z.string(),
  decision: z.enum(['approved', 'rejected']),
  /** Why it was rejected; null when it was approved. */
  reason: z.string().nullable(),
})
export type SellerApplicationPayload = z.infer<typeof sellerApplicationPayload>
