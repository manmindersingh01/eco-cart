# 08 - Final payment verification

Status: planned.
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
