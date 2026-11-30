# 07 - Cancellation and refunds

Status: planned.
Depends on: 02, 05.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect packages/core/src/modules/orders/fulfilment.test.ts, packages/core/src/modules/returns/service.test.ts, apps/web/e2e/admin-orders.spec.ts and apps/web/e2e/return-refunds.spec.ts.

## Scope

- Cancel an eligible captured order and verify administrator refund-due visibility.
- Issue a Test Mode refund through the provider's supported dashboard process, then record its reference and exact amount through EcoKart.
- Complete one delivered-item return, administrator approval and refund-recording journey.
- Verify wrong roles, duplicate refund references, invalid amounts and repeated recording with existing service/API tests.
- Check stock, coupon rules, ledger reversals, order/return state and invoice status against their implemented contracts.

## Acceptance

The customer can follow the cancellation or return state and refund status.
The administrator records a refund actually performed in the provider test environment.
The matching sale and commission reversals are applied once under the relevant workflow.
Wrong roles and invalid or duplicate records cannot change balances.
Refunds are traceable using redacted order and provider references.
If Test Mode refund execution is unavailable, record the provider limitation and keep the real-provider refund check pending.

## Evidence to record

Record the candidate/fix commit, mode (provider Test Mode or controlled stand-in), commands, exit codes, redacted references, screenshots and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its required checks pass.
