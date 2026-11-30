# 03 - Declined attempts and retry

Status: planned.
Depends on: 02.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect apps/web/src/lib/razorpay-checkout.ts, packages/core/src/modules/payments/service.ts and packages/core/src/modules/checkout/service.test.ts.

## Automated scope

- Trigger a controlled failed payment with startFakeRazorpay and deliver its signed payment.failed notification through EcoKart.
- Simulate the client failure callback and check the persisted payment/order state and the buyer's recovery path.
- Retry successfully while the order is eligible and confirm the captured result through EcoKart using the simulated checkout.
- Reuse existing controlled failed-attempt tests and add focused retry coverage only where missing.

## Acceptance

A failed attempt leaves the order awaiting payment according to the existing contract.
The UI provides a clear recovery path and does not show a false success.
The reservation remains consistent while payment is pending.
Retry success confirms the intended order once and creates the expected single accounting and invoice effects.

## Evidence to record

Record the candidate/fix commit, mode (controlled stand-in; label read-only real-provider probes separately), commands, exit codes, redacted references, automated browser results where applicable and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its automated acceptance checks pass.

## Automated coverage boundary

Provider-hosted checkout, real bank responses, dashboard settings and actual provider delivery are not verified by this task.
Use isolated test resources and startFakeRazorpay for payment mutations.
Browser checks simulate the provider callbacks and exercise EcoKart controls, not the real provider iframe.
See the shared README for the limits of this phase.
