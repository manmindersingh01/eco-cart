# 07 - Cancellation and refunds

Status: planned.
Depends on: 02, 05.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect packages/core/src/modules/orders/fulfilment.test.ts, packages/core/src/modules/returns/service.test.ts, apps/web/e2e/admin-orders.spec.ts and apps/web/e2e/return-refunds.spec.ts.

## Automated scope

- Cancel an eligible order captured with the stand-in and verify administrator refund-due visibility.
- Record a clearly synthetic provider refund reference and exact amount through EcoKart in isolated test resources.
- Verify refund recording and accounting only; no provider refund or bank transfer is executed.
- Complete one delivered-item return, administrator approval and refund-recording journey.
- Verify wrong roles, duplicate refund references, invalid amounts and repeated recording with existing service/API tests.
- Check stock, coupon rules, ledger reversals, order/return state and invoice status against their implemented contracts.

## Acceptance

The customer can follow the cancellation or return state and refund status.
The administrator recording path accepts the expected controlled reference and amount.
The matching sale and commission reversals are applied once under the relevant workflow.
Wrong roles and invalid or duplicate records cannot change balances.
Refund recording is traceable using redacted test order references and explicitly synthetic refund references.
Actual provider refund execution is outside this automated task and is not reported as passed.

## Evidence to record

Record the candidate/fix commit, mode (controlled stand-in; label read-only real-provider probes separately), commands, exit codes, redacted references, automated browser results where applicable and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its automated acceptance checks pass.

## Automated coverage boundary

Synthetic refund references verify EcoKart recording and accounting only; no money is moved.
Use isolated test resources and startFakeRazorpay for payment mutations.
Browser checks simulate the provider callbacks and exercise EcoKart controls, not the real provider iframe.
See the shared README for the limits of this phase.
