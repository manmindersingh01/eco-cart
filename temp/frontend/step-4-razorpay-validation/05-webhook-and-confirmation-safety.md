# 05 - Webhook and confirmation safety

Status: planned.
Depends on: 01, 02.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect packages/core/src/modules/payments/service.ts, packages/core/src/modules/checkout/service.test.ts and apps/web/src/app/api/checkout/route.test.ts.

## Automated scope

- Send signed stand-in notifications and redeliver them through the real EcoKart webhook route.
- Use the existing stand-in to send a duplicate event id and distinct captured/order-paid events for the same payment.
- Exercise browser-first and webhook-first confirmation and a delayed failed-attempt notification.
- Check missing/forged signatures, malformed bodies, mismatched amount/currency, unknown orders and another buyer's confirmation or resume request.
- Reuse existing route/core tests and add focused coverage for a discovered missing check.

## Acceptance

Signatures are checked before payload trust.
Invalid or unrelated payments cannot confirm or mutate another order.
Repeated and reordered valid confirmations preserve one capture, one reservation and one accounting/invoice set.
Permissions are enforced on server reads and mutations.
Record the actual safe outcome for each tested invalid request and verify no commerce-state change.

## Evidence to record

Record the candidate/fix commit, mode (controlled stand-in; label read-only real-provider probes separately), commands, exit codes, redacted references, automated browser results where applicable and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its automated acceptance checks pass.

## Automated coverage boundary

Provider-hosted checkout, real bank responses, dashboard settings and actual provider delivery are not verified by this task.
Use isolated test resources and startFakeRazorpay for payment mutations.
Browser checks simulate the provider callbacks and exercise EcoKart controls, not the real provider iframe.
See the shared README for the limits of this phase.
