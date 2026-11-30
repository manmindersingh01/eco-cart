# 03 - Declined attempts and retry

Status: planned.
Depends on: 02.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect apps/web/src/lib/razorpay-checkout.ts, packages/core/src/modules/payments/service.ts and packages/core/src/modules/checkout/service.test.ts.

## Scope

- Trigger a supported failed payment in Razorpay Test Mode and inspect payment.failed delivery.
- Check the failed attempt in hosted checkout, the persisted payment/order state and the buyer's recovery path.
- Retry successfully while the order is eligible and confirm the captured result through the normal UI.
- Use the existing controlled failed-attempt test if the account cannot reproduce a specific decline.

## Acceptance

A failed attempt leaves the order awaiting payment according to the existing contract.
The UI provides a clear recovery path and does not show a false success.
The reservation remains consistent while payment is pending.
Retry success confirms the intended order once and creates the expected single accounting and invoice effects.

## Evidence to record

Record the candidate/fix commit, mode (provider Test Mode or controlled stand-in), commands, exit codes, redacted references, screenshots and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its required checks pass.
