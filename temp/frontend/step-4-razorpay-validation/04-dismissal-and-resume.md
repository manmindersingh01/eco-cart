# 04 - Dismissal, Pay now and uncertain confirmation

Status: planned.
Depends on: 02.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect apps/web/src/components/buyer/order-actions.tsx, apps/web/src/components/buyer/checkout-manager.tsx and apps/web/src/lib/razorpay-checkout.ts.

## Automated scope

- Simulate the checkout dismiss callback without paying, refresh the buyer order and use Pay now.
- Verify the same gateway order id and amount are resumed while the order remains eligible.
- Reproduce an unavailable checkout script and a lost browser confirmation through controlled browser/network checks.
- Let a valid signed stand-in webhook confirm an already-paid order after browser confirmation fails. Refresh to recover the confirmed state.
- Check Pay now after payment, cancellation and expiry through existing services and API checks.

## Acceptance

Simulated checkout dismissal preserves a recoverable pending order.
Pay now resumes the original payment.
Uncertain confirmation explains the current state and permits refresh.
A captured payment is reconciled once even if the browser return fails.
Final or expired orders refuse an inappropriate resume.
Keyboard focus and controls remain usable after dismissal and errors.

## Evidence to record

Record the candidate/fix commit, mode (controlled stand-in; label read-only real-provider probes separately), commands, exit codes, redacted references, automated browser results where applicable and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its automated acceptance checks pass.

## Automated coverage boundary

Provider-hosted checkout, real bank responses, dashboard settings and actual provider delivery are not verified by this task.
Use isolated test resources and startFakeRazorpay for payment mutations.
Browser checks simulate the provider callbacks and exercise EcoKart controls, not the real provider iframe.
See the shared README for the limits of this phase.
