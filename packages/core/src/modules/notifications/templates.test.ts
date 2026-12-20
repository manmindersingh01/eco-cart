import { describe, expect, test } from 'vitest'
import {
  otpEmailSubject,
  renderDeliveryAttemptedEmail,
  renderOtpEmail,
  renderOtpSms,
  renderOutForDeliveryEmail,
  renderSellerNewOrderEmail,
  renderSellerOrderCancelledEmail,
  sellerOrderCancelledSubject,
} from './templates.ts'

const now = new Date('2026-10-05T10:00:00Z')
const expiresAt = new Date('2026-10-05T10:05:00Z')

describe('OTP messages', () => {
  test('the email shows the code and how long it lasts', () => {
    const { text, html } = renderOtpEmail('482913', expiresAt, now)
    expect(text).toContain('Your EcoKart code is 482913.')
    expect(text).toContain('expires in 5 minutes')
    expect(html).toContain('482913')
    expect(otpEmailSubject('sign-in')).toBe('Your EcoKart sign-in code')
  })

  test('the HTML escapes what it shows', () => {
    expect(renderOtpEmail('<b>1</b>', expiresAt, now).html).toContain(
      '&lt;b&gt;1&lt;/b&gt;',
    )
  })

  test('the SMS fits in one 160-character segment', () => {
    const text = renderOtpSms('482913', expiresAt, now)
    expect(text).toBe(
      '482913 is your EcoKart code. It expires in 5 min. Do not share it with anyone.',
    )
    expect(text.length).toBeLessThanOrEqual(160)
  })
})

describe('courier progress and seller order emails', () => {
  const parcel = {
    orderNumber: 'EK-261220-000007',
    buyerName: 'Asha <b>Patil</b>',
    lines: [
      { title: 'Steel Lunch Box', options: { Size: '750 ml' }, quantity: 2 },
    ],
    courierName: 'Delhivery Surface',
    trackingNumber: '19000466308701',
    trackingUrl: 'https://shiprocket.co/tracking/19000466308701',
  }

  test('out for delivery asks for the cash on delivery amount, when there is one', () => {
    const cash = renderOutForDeliveryEmail({ ...parcel, collectPaise: 129_800 })
    expect(cash.text).toContain('Please keep ₹1,298 ready')
    expect(cash.text).toContain('Steel Lunch Box (750 ml) × 2')
    expect(cash.html).toContain('Asha &lt;b&gt;Patil&lt;/b&gt;')
    expect(
      renderOutForDeliveryEmail({ ...parcel, collectPaise: null }).text,
    ).toContain('nothing to pay the courier')
  })

  test('a failed delivery says the courier tries again', () => {
    expect(
      renderDeliveryAttemptedEmail({ ...parcel, collectPaise: null }).text,
    ).toContain('The courier will try again')
  })

  test('the seller is told what to pack, or not to dispatch', () => {
    const order = renderSellerNewOrderEmail({
      orderNumber: parcel.orderNumber,
      sellerName: 'Demo Steelworks',
      placedAt: '2026-12-20T05:30:00.000Z',
      paymentMethod: 'cod',
      lines: [{ ...parcel.lines[0]!, lineTotalPaise: 129_800 }],
    })
    expect(order.text).toContain('Steel Lunch Box (750 ml) × 2: ₹1,298')
    expect(order.text).toContain('cash on delivery')
    expect(sellerOrderCancelledSubject(parcel.orderNumber, 'cancelled')).toBe(
      'EcoKart order EK-261220-000007 is cancelled: do not dispatch it',
    )
    expect(
      renderSellerOrderCancelledEmail({
        orderNumber: parcel.orderNumber,
        sellerName: 'Demo Steelworks',
        kind: 'returned',
        reason: 'Refused at the door',
        lines: parcel.lines,
      }).text,
    ).toContain('is bringing them back to you')
  })
})
