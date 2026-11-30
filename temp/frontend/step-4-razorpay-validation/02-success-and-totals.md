# 02 - Successful payment and exact totals

Status: planned.
Depends on: 01 readiness; complete 01 delivery evidence with this payment.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect apps/web/src/components/buyer/checkout-manager.tsx, apps/web/src/lib/razorpay-checkout.ts, packages/core/src/modules/checkout/service.ts and packages/core/src/modules/payments/service.ts.

## Scope

- Buy an approved product through the normal cart, address and hosted Test Mode checkout.
- Use an order with a coupon and delivery charge when the configured rules allow them. Compare integer-paise subtotal, discount, delivery, tax and final total.
- Include a two-seller basket in the focused validation to check order-line allocation and invoices.
- Observe browser confirmation and real webhook arrival. Follow buyer order details, seller visibility, administrator status and worker invoice generation.
- Check stale price/stock and another buyer's address through the existing API regression tests.

## Acceptance

The gateway order and hosted amount equal the server-computed total.
The confirmed order snapshots preserve price, tax and discount values.
Payment capture produces one sale and commission set, one invoice per seller and the expected notification jobs.
The stock reservation occurs once.
Each seller sees their own lines and invoice.
The buyer can download the resulting invoice.

## Evidence to record

Record the candidate/fix commit, mode (provider Test Mode or controlled stand-in), commands, exit codes, redacted references, screenshots and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its required checks pass.
