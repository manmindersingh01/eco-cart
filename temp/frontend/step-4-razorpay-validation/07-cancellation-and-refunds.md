# 07 - Cancellation and refunds

Status: complete (automated scope).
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

## Plan - 2 December 2026

Reuse the existing cancellation, delivered-return and refund-recording browser journeys at the three Chrome sizes.
Add service snapshots proving rejected refund records preserve order, stock, ledger, payment, invoice and notification state.
Race two records of the same approved return and two records of a cancelled paid order; verify one refund and one notification/accounting effect.
Check duplicate provider references leave the other order untouched.
Verify return refunds retain the original invoice, while cancelled-order invoices retain their number and cancellation mark.
Run lint, typecheck, relevant core/API suites and the selected browser journeys before completion.
All refund references are synthetic; no provider refund or bank transfer is executed.
No production code, UI, schema or business rule is changed.

## Execution - 2 December 2026

Branch: codex/step-4-razorpay-validation.
Base candidate: 4361f96.
Mode: stand-in payments and synthetic refund references in disposable resources.
The browser's paid-order and approved-return fixtures are controlled seeded records; the core paid/delivered factory uses the Razorpay stand-in.
Neither layer executes a provider refund or bank transfer.
Tests and final evidence are committed together; use git log to identify their commit.

| Check | Result |
| --- | --- |
| pnpm lint | Exit 0 after adding explicit error matchers to the new test |
| pnpm typecheck | Exit 0; core, web and worker passed |
| Core Razorpay, checkout, fulfilment, invoice and return suites | Exit 0; 5 files, 81 tests passed |
| Web checkout, account-order, invoice and return route suites | Exit 0; 4 files, 43 tests passed |
| Existing cancellation/return/refund browser journeys | Exit 0; 9 tests passed in 8.3 minutes at the three Chrome sizes |

## Recorded service guarantees

- Buyer and seller attempts to record refunds are forbidden and preserve the complete recorded state.
- Zero amounts, over-limit return amounts, malformed refund references and a partial cancelled-order refund are refused without changing balances, stock, payment, return, invoice, order-event or email state.
- Two simultaneous records of one approved online return produce one refund and one conflict.
  Its one-unit stock returns from 9 to 10, payment becomes refunded and the line and return become returned/refunded respectively.
  Ledger entries are sale 50000, commission -5000, refund reversal -50000 and commission reversal 5000 paise, with net balance 0.
  One refund email, one refund event and one refund audit entry are recorded.
  The original invoice remains unchanged, as returned-item credit notes are outside launch scope.
- Re-recording that return with another synthetic reference changes nothing.
- Reusing a provider reference on another approved return is refused and leaves that other order's full snapshot unchanged.
- A captured order cancelled before dispatch already has restored stock, a reversed ledger and a cancelled invoice retaining its number.
  Two concurrent refund records produce one success and one conflict.
  Recording the refund does not restore stock or reverse the ledger again, and does not alter the cancelled invoice.
  There is one refund record, one refund email and one refund event; payment is refunded and administrator refund-due status clears.
  A subsequent record attempt leaves all state unchanged.
- Existing partial-return totals, coupon release on cancellation, roles, invoice cancellation, audit and ownership tests passed in the same suites.

## Commands

Run checks and launchers sequentially:

```powershell
pnpm lint
pnpm typecheck
$env:TEST_STORAGE_ENDPOINT = 'http://localhost:18333'
$env:MAILPIT_URL = 'http://localhost:18025'
pnpm --filter @ecokart/core test --project=core src/lib/razorpay.test.ts src/modules/checkout/service.test.ts src/modules/orders/fulfilment.test.ts src/modules/invoices/service.test.ts src/modules/returns/service.test.ts
pnpm --filter @ecokart/web test src/app/api/checkout/route.test.ts src/app/api/account/orders/route.test.ts src/app/api/invoices/route.test.ts src/app/api/account/returns/route.test.ts
$env:E2E_CHROME = '1'
pnpm test:e2e admin-orders.spec.ts return-refunds.spec.ts --grep '[AR][OR]0[12]'
```

The first lint pass required explicit expected errors for the new invalid-amount cases.
Those matchers were added and lint passed on the repeated check.
The initial pipe-separated browser filter was interpreted by the Windows shell and exited 1 before a launcher remained running.
After confirming there was no launcher lock, the run was restarted with the pipe-free filter above, selecting AO01, AO02 and RR01.

## Final result

Completion was checked at 02:33 IST on 2 December 2026.
Run b1eea51a6985 passed AO01, AO02 and RR01 in Chrome at 1440 x 900, 768 x 1024 and 390 x 844.
The lifecycle record confirms status cleaned and cleaned=true for its disposable database, bucket and owned processes.

AO01 completed the real local order, dispatch, delivery, buyer return request, photo processing, administrator decision and refund-recording journey, with buyer/seller visibility and ownership checks.
AO02 cancelled a controlled captured order, displayed refund due, refused an incorrect full-refund amount and recorded the exact synthetic gateway refund, including cancelled-invoice handling.
RR01 checked exact 12345-paise gateway and bank-transfer records, over-limit refusal, fractional input, stale-page conflicts, an injected recording failure and successful recovery with the reference preserved.
It also checked the seller's refund and commission reversal entries.
All money movements and references in these workflows are synthetic database records; no provider refund or bank transfer happened.

Keyboard activation, light/dark mode, accessibility scans and horizontal overflow checks passed in the selected journeys.
Representative return/refund screens were visually inspected at all three sizes.
No new product defect or unexpected test failure was found.
Prettier and git diff --check passed.
Raw screenshots, reports and traces remain in ignored test output, with only redacted summaries committed here.

Task 08 is next and remains planned.
Real provider refund execution and reconciliation remain unverified outside this automated phase.
