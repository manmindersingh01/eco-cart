import { sql } from 'drizzle-orm'
import type { Transaction } from '../../db/client.ts'
import { emailOutbox } from '../../db/schema/index.ts'
import { sealSecret } from '../../lib/encryption.ts'
import type { JobQueue } from '../../lib/queue.ts'
import { SEND_EMAIL_QUEUE, SEND_SMS_QUEUE } from './jobs.ts'
import {
  cancelledSubject,
  deliveredSubject,
  deliveryAttemptedSubject,
  outForDeliverySubject,
  sellerNewOrderSubject,
  sellerOrderCancelledSubject,
  dispatchedSubject,
  orderPlacedSubject,
  otpEmailSubject,
  paymentReceivedSubject,
  refundRecordedSubject,
} from './templates.ts'
import type {
  CancelledPayload,
  CourierProgressPayload,
  DeliveredPayload,
  SellerNewOrderPayload,
  SellerOrderCancelledPayload,
  DispatchedPayload,
  EmailOtpPurpose,
  OrderPlacedPayload,
  OtpEmailPayload,
  OtpSmsJob,
  PaymentReceivedPayload,
  RefundRecordedPayload,
  SendEmailJob,
} from './types.ts'

export interface OutboxEmail {
  userId?: string | null
  to: string
  /** One of the templates `email_outbox` allows. */
  template:
    | 'otp'
    | 'order_placed'
    | 'payment_received'
    | 'dispatched'
    | 'cancelled'
    | 'refund_recorded'
    | 'seller_application'
    | 'out_for_delivery'
    | 'delivery_attempted'
    | 'delivered'
    | 'seller_new_order'
    | 'seller_order_cancelled'
  subject: string
  payload: Record<string, unknown>
}

/**
 * Phone-only accounts carry a placeholder email under the reserved
 * `.invalid` domain, which must never be mailed.
 */
const isUndeliverable = (address: string) =>
  address.toLowerCase().endsWith('.invalid')

/**
 * Writes an email to the outbox and adds the job that sends it, both inside
 * `tx`, so the email exists exactly when the business change does
 * (design doc 5.13). Returns the outbox id, or null for an address that can
 * never receive mail.
 */
export async function queueEmail(
  tx: Transaction,
  queue: JobQueue,
  email: OutboxEmail,
): Promise<number | null> {
  if (isUndeliverable(email.to)) return null
  // Only administrators may read the outbox, and INSERT ... RETURNING has to
  // pass the read policy too, so the id is reserved first instead.
  const reserved = await tx.execute<{ id: string }>(
    sql`select nextval(pg_get_serial_sequence('email_outbox', 'id')) as id`,
  )
  const id = Number(reserved.rows[0]!.id)
  await tx.insert(emailOutbox).values({
    id,
    userId: email.userId ?? null,
    toEmail: email.to,
    template: email.template,
    subject: email.subject,
    payload: email.payload,
  })
  const job: SendEmailJob = { outboxId: id }
  await queue.send(tx, SEND_EMAIL_QUEUE, job)
  return id
}

export interface OtpMessage {
  code: string
  expiresAt: Date
}

/** Queues a sign-in code email with the code sealed (backend spec step 2). */
export async function queueOtpEmail(
  tx: Transaction,
  queue: JobQueue,
  key: Buffer,
  message: OtpMessage & { email: string; purpose: EmailOtpPurpose },
): Promise<number | null> {
  const payload: OtpEmailPayload = {
    code: sealSecret(message.code, key),
    purpose: message.purpose,
    expiresAt: message.expiresAt.toISOString(),
  }
  return queueEmail(tx, queue, {
    to: message.email,
    template: 'otp',
    subject: otpEmailSubject(message.purpose),
    payload,
  })
}

/** Queues a sign-in code SMS with the code sealed. */
export async function queueOtpSms(
  tx: Transaction,
  queue: JobQueue,
  key: Buffer,
  message: OtpMessage & { phoneNumber: string },
): Promise<void> {
  const job: OtpSmsJob = {
    to: message.phoneNumber,
    code: sealSecret(message.code, key),
    expiresAt: message.expiresAt.toISOString(),
  }
  await queue.send(tx, SEND_SMS_QUEUE, job)
}

/** Queues the order placed email (backend spec step 12). */
export async function queueOrderPlacedEmail(
  tx: Transaction,
  queue: JobQueue,
  to: { userId: string; email: string },
  order: OrderPlacedPayload,
): Promise<number | null> {
  return queueEmail(tx, queue, {
    userId: to.userId,
    to: to.email,
    template: 'order_placed',
    subject: orderPlacedSubject(order.orderNumber),
    payload: order,
  })
}

/** Queues the payment received email (backend spec step 12). */
export async function queuePaymentReceivedEmail(
  tx: Transaction,
  queue: JobQueue,
  to: { userId: string; email: string },
  payment: PaymentReceivedPayload,
): Promise<number | null> {
  return queueEmail(tx, queue, {
    userId: to.userId,
    to: to.email,
    template: 'payment_received',
    subject: paymentReceivedSubject(payment.orderNumber),
    payload: payment,
  })
}

/** Queues the dispatched email for one shipment (backend spec step 13). */
export async function queueDispatchedEmail(
  tx: Transaction,
  queue: JobQueue,
  to: { userId: string; email: string },
  shipment: DispatchedPayload,
): Promise<number | null> {
  return queueEmail(tx, queue, {
    userId: to.userId,
    to: to.email,
    template: 'dispatched',
    subject: dispatchedSubject(shipment.orderNumber),
    payload: shipment,
  })
}

/** Queues the order cancelled email (backend spec step 13). */
export async function queueCancelledEmail(
  tx: Transaction,
  queue: JobQueue,
  to: { userId: string; email: string },
  order: CancelledPayload,
): Promise<number | null> {
  return queueEmail(tx, queue, {
    userId: to.userId,
    to: to.email,
    template: 'cancelled',
    subject: cancelledSubject(order.orderNumber, order.partial),
    payload: order,
  })
}

/** Queues the refund recorded email (backend spec step 15). */
export async function queueRefundRecordedEmail(
  tx: Transaction,
  queue: JobQueue,
  to: { userId: string; email: string },
  refund: RefundRecordedPayload,
): Promise<number | null> {
  return queueEmail(tx, queue, {
    userId: to.userId,
    to: to.email,
    template: 'refund_recorded',
    subject: refundRecordedSubject(refund.orderNumber),
    payload: refund,
  })
}

/* Courier progress and the seller's order emails (backend spec step 21). */

/** Tells the buyer their parcel is out for delivery, or that delivery failed. */
export async function queueCourierProgressEmail(
  tx: Transaction,
  queue: JobQueue,
  to: { userId: string; email: string },
  kind: 'out_for_delivery' | 'delivery_attempted',
  parcel: CourierProgressPayload,
): Promise<number | null> {
  return queueEmail(tx, queue, {
    userId: to.userId,
    to: to.email,
    template: kind,
    subject:
      kind === 'out_for_delivery'
        ? outForDeliverySubject(parcel.orderNumber)
        : deliveryAttemptedSubject(parcel.orderNumber),
    payload: parcel,
  })
}

/** Tells the buyer a parcel has been delivered. */
export async function queueDeliveredEmail(
  tx: Transaction,
  queue: JobQueue,
  to: { userId: string; email: string },
  parcel: DeliveredPayload,
): Promise<number | null> {
  return queueEmail(tx, queue, {
    userId: to.userId,
    to: to.email,
    template: 'delivered',
    subject: deliveredSubject(parcel.orderNumber),
    payload: parcel,
  })
}

/** Tells a seller about their lines of a new order, to pack and dispatch. */
export async function queueSellerNewOrderEmail(
  tx: Transaction,
  queue: JobQueue,
  to: { userId: string; email: string },
  order: SellerNewOrderPayload,
): Promise<number | null> {
  return queueEmail(tx, queue, {
    userId: to.userId,
    to: to.email,
    template: 'seller_new_order',
    subject: sellerNewOrderSubject(order.orderNumber),
    payload: order,
  })
}

/** Tells a seller that their lines of an order were cancelled or came back. */
export async function queueSellerOrderCancelledEmail(
  tx: Transaction,
  queue: JobQueue,
  to: { userId: string; email: string },
  order: SellerOrderCancelledPayload,
): Promise<number | null> {
  return queueEmail(tx, queue, {
    userId: to.userId,
    to: to.email,
    template: 'seller_order_cancelled',
    subject: sellerOrderCancelledSubject(order.orderNumber, order.kind),
    payload: order,
  })
}
