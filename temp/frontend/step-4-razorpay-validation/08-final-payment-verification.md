# 08 - Final payment verification

Status: complete (automated scope).
Depends on: 01-07.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect README.md, task 01-07 evidence, docs/system-design.md section 6.3-6.6 and the existing browser/API harness.

## Automated scope

- Review all fixes and unresolved observations against the same candidate commit.
- Run pnpm check and the focused payment browser/API checks sequentially.
- Run the existing isolated demo for deterministic commerce coverage and preserve its stand-in label.
- Automate the simulated success and decline/dismissal recovery journey on Chrome at the three agreed sizes.
- Produce a payment verification summary linking each automated case and clearly listing the shared provider coverage limits.

## Acceptance

Formatting, lint, typecheck, relevant tests and production build pass.
Controlled payment success and signed stand-in webhook receipt have evidence.
Failures, recovery, accounting, permissions and concurrency have the focused coverage recorded in tasks 02-07.
All discovered payment-integrity regressions are resolved and retested.
Actual provider checks remain unverified outside this automated phase and do not block its completion.
The completion report states the candidate commit, counts, commands, exits and any remaining production handover work.

## Evidence to record

Record the candidate/fix commit, mode (controlled stand-in; label read-only real-provider probes separately), commands, exit codes, redacted references, automated browser results where applicable and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its automated acceptance checks pass.

## Automated coverage boundary

Provider-hosted checkout, real bank responses, dashboard settings and actual provider delivery are not verified by this task.
Use isolated test resources and startFakeRazorpay for payment mutations.
Browser checks simulate the provider callbacks and exercise EcoKart controls, not the real provider iframe.
See the shared README for the limits of this phase.

## Plan - 2 December 2026

Use runtime candidate 08236e0, which contains the completed tasks 01-07.
Review the task evidence and retain the automated-only boundary agreed for this phase.
Run pnpm check with the local test service ports, then the isolated API demo, the complete focused payment suite and the existing cancellation/return/refund browser journeys sequentially.
Run installed Chrome at all three agreed sizes for the focused browser journeys.
Fix any discovered failure within the existing scope and repeat affected checks against the final code.
Record commands, counts, exits, cleanup, candidate and limitations before completing and pushing this task.
No production activation, real hosted payment or actual refund is part of this gate.

## Candidate and repository gate

Runtime candidate: 08236e0 on codex/step-4-razorpay-validation.
Task 08 changes the verification records only; application code, test code, schema and payment rules are unchanged from that candidate.
All commands run sequentially from the repository root on 2 December 2026, with local test storage at port 18333 and Mailpit at port 18025.
The provider is the controlled loopback stand-in for payment mutations.

The verification commands were:

```powershell
$env:TEST_STORAGE_ENDPOINT = 'http://localhost:18333'
$env:MAILPIT_URL = 'http://localhost:18025'
pnpm check
pnpm test:e2e:demo
$env:E2E_CHROME = '1'
pnpm test:e2e:payments
pnpm test:e2e admin-orders.spec.ts return-refunds.spec.ts --grep '[AR][OR]0[12]'
```

Each command finished before the next started; the API demo was repeated once as described below.

The recorded pnpm check completed at approximately 02:44 IST with exit 0.
Formatting, lint, typecheck and the production build passed.
Core: 75 files and 1,000 tests passed.
Web: 59 files and 307 tests passed.
Worker: 1 file and 11 tests passed.
Total: 135 files and 1,318 tests passed.
The first check's terminal result was unavailable after context compaction, so the complete command was repeated with a local log to retain its counts and exit code.

## Isolated API walkthrough

Command: pnpm test:e2e:demo.
Run fac3cc032674 exited 0 at approximately 02:51 IST: 24 passed, 0 failed and 1 expected AI-disabled skip.
It covers seller onboarding, catalogue processing, checkout, fulfilment, online payment, refund recording, ledger balances, a synthetic payout and the seller statement download.
Online confirmation and signed webhook replay leave one stock deduction and one sale entry; forged signatures and another buyer are refused.
No real payment, payout or bank transfer occurred.

The first run, 4188db168c24, exited 1 with 23 passed, 1 failed and the same expected skip.
Its final payout/statement step reported fetch failed without identifying the request or underlying network cause.
The same unmodified command passed on a fresh isolated stack, including that step.
This unexplained transport failure is raised here as a test stability observation; the successful repeat does not establish its cause or prove it fixed.
Both runs recorded status cleaned and cleaned true in their lifecycle files.
Raw local logs remain ignored and are not part of the committed evidence.

## Focused payment browser and HTTP checks

Command: E2E_CHROME=1 pnpm test:e2e:payments, with the local service overrides above set in PowerShell.
Run 4a2dc9a2ed07 exited 0: all 15 cases passed in 7.4 minutes.
Its lifecycle records status cleaned and cleaned true.
RP02, RP03, RP04, RP05 and RP06 each passed in installed Chrome at 1440 x 900, 768 x 1024 and 390 x 844.
The browser journeys check keyboard activation, light/dark accessibility and horizontal overflow; RP05 and RP06 exercise the actual HTTP server without making additional visual coverage claims.
The complete combined suite passed without changing fixtures or retrying failed test cases.

Inspected screenshots include desktop confirmation-unchecked-light.png, medium confirmed-dark.png and phone declined-pending-dark.png.
The uncertainty message reflects the latest attempt, the confirmed order shows the exact total and separate seller invoices, and mobile Pay now remains visible.
Screenshots and reports remain in the ignored run directory.

## Payment case map

| Task | Final evidence and result |
| --- | --- |
| [01 - Readiness](01-readiness-and-webhook.md) | Historical presence, read-only credential and tunnel probes are recorded there; actual dashboard configuration and provider delivery remain unverified. The final automated runs use their own stand-in configuration. |
| [02 - Success and totals](02-success-and-totals.md) | RP02 passed at all three sizes: two sellers, exact totals, capture, private invoices and signed replay. The isolated demo also passed confirmation and ledger checks. |
| [03 - Declines and retry](03-declines-and-retry.md) | RP03 passed at all three sizes: failed attempt remains pending, Pay now reuses the same payment and successful capture occurs once. |
| [04 - Dismissal and resume](04-dismissal-and-resume.md) | RP04 passed at all three sizes: dismissal, unavailable checkout, lost confirmation and signed webhook recovery. The previous stale-message fix remains passing. |
| [05 - Confirmation safety](05-webhook-and-confirmation-safety.md) | RP05 passed in all three projects: ownership, signatures, event order, replay and concurrent confirmation converge. Detailed rejected-event snapshots also passed in the full repository gate. |
| [06 - Expiry and failures](06-expiry-stock-and-failures.md) | RP06 passed in all three projects: gateway compensation, duplicate checkout, cancellation and refund-due late capture. Core expiry, stock and coupon races passed in the full gate. |
| [07 - Cancellation and refunds](07-cancellation-and-refunds.md) | Full-gate service tests passed, including concurrent refund recording and rejected-input snapshots. The selected browser result is recorded below. |

## Cancellation, return and refund browser checks

Command: pnpm test:e2e admin-orders.spec.ts return-refunds.spec.ts --grep '[AR][OR]0[12]', with E2E_CHROME and service overrides set as shown above.
Run c24a06f1efdd exited 0 at approximately 03:09 IST: all 9 cases passed in 8.5 minutes.
AO01, AO02 and RR01 each passed at all three Chrome sizes.
The journeys cover buyer return submission and photos, seller and administrator permissions, approval and rejection, cancellation, exact refund recording, stale pages and recovery after an injected HTTP error.
They check keyboard access, light/dark accessibility and horizontal overflow.
Inspected desktop admin-refund-light.png, medium return-refund-confirm-dark.png and phone return-refund-bank-light.png; no new visible issue was found.
The medium confirmation preserves the exact amount and reference, and the phone bank-transfer form stays within the viewport.
All references and transfer records are synthetic.
The lifecycle records status cleaned and cleaned true, and the launcher lock was removed.

## Final result and handover

Tasks 01-08 are complete within the agreed automated-only scope.
The runtime candidate remains 08236e0; the task 08 commit contains documentation only.
The recorded full gate, repeated isolated demo, 15 payment cases and 9 refund cases all exited 0.
No new payment-integrity defect was found and no production implementation change was needed.
The first demo's unexplained fetch failure remains the test stability observation described above, with a passing unmodified repeat.
git diff --check passed before publication.
Unrelated untracked handover documents were left untouched.

This result certifies EcoKart's controlled integration, permissions, recovery and accounting checks only.
Real hosted checkout, bank responses, dashboard configuration, capture settings, actual signed provider delivery and redelivery remain unverified.
Issuing actual refunds, moving money, production activation and launch sign-off remain outside this phase.
Those items require a separately agreed provider or production handover; they are not recorded as passed here.
