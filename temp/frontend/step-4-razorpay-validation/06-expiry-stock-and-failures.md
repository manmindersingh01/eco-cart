# 06 - Expiry, stock and gateway failures

Status: planned.
Depends on: 02, 05.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect packages/core/src/modules/checkout/service.ts, packages/core/src/modules/checkout/service.test.ts, packages/core/src/modules/payments/service.ts and the order expiry job.

## Scope

- Use controlled gateway creation failure to verify order cancellation, cart restoration, stock and coupon compensation.
- Expire an unpaid order using isolated resources and the existing expiry service/job, then verify stock/coupon release and Pay now refusal.
- Send a late capture after expiry or unpaid cancellation and inspect the administrator refund flag.
- Run existing last-unit and last-coupon concurrency tests, pending-order limit checks and stale-total/quantity validation.
- Exercise duplicate checkout submissions and verify the resulting persisted state.

## Acceptance

Gateway creation failure restores the supported shopping state.
Expiry runs idempotently and releases the reservation once.
Late capture records the paid amount, retains the cancelled order and requires a refund.
Late capture creates no fulfilment sale for the cancelled order.
Stock never becomes negative and coupon use stays within its limit.
Races and repeated requests preserve the documented order and payment invariants.

## Evidence to record

Record the candidate/fix commit, mode (provider Test Mode or controlled stand-in), commands, exit codes, redacted references, screenshots and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its required checks pass.
