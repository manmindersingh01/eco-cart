# 02 - Successful payment and exact totals

Status: planned.
Depends on: 01.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect apps/web/src/components/buyer/checkout-manager.tsx, apps/web/src/lib/razorpay-checkout.ts, packages/core/src/modules/checkout/service.ts and packages/core/src/modules/payments/service.ts.

## Automated scope

- Run the isolated API walkthrough with approved products, buyer addresses, the real worker and stand-in Razorpay.
- Exercise EcoKart checkout callbacks with an automated simulated provider script.
- Create a controlled online order with a coupon, delivery charge and two sellers using existing service fixtures. Compare integer-paise subtotal, discount, delivery, tax and final total.
- Include a two-seller basket in the focused validation to check order-line allocation and invoices.
- Observe buyer confirmation and signed stand-in webhook arrival. Follow buyer order details, seller visibility, administrator status and worker invoice generation.
- Check stale price/stock and another buyer's address through the existing API regression tests.

## Acceptance

The stand-in gateway order and EcoKart checkout callback amount equal the server-computed total.
The confirmed order snapshots preserve price, tax and discount values.
Payment capture produces one sale and commission set, one invoice per seller and the expected notification jobs.
The stock reservation occurs once.
Each seller sees their own lines and invoice.
The buyer can download the resulting invoice.

## Evidence to record

Record the candidate/fix commit, mode (controlled stand-in; label read-only real-provider probes separately), commands, exit codes, redacted references, automated browser results where applicable and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its automated acceptance checks pass.

## Automated coverage boundary

Provider-hosted checkout, real bank responses, dashboard settings and actual provider delivery are not verified by this task.
Use isolated test resources and startFakeRazorpay for payment mutations.
Browser checks simulate the provider callbacks and exercise EcoKart controls, not the real provider iframe.
See the shared README for the limits of this phase.
