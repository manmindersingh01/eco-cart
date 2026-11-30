# 08 - Final payment verification

Status: planned.
Depends on: 01-07.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect README.md, task 01-07 evidence, docs/system-design.md section 6.3-6.6 and the existing browser/API harness.

## Scope

- Review all fixes and unresolved observations against the same candidate commit.
- Run pnpm check and the focused payment browser/API checks sequentially.
- Run the existing isolated demo for deterministic commerce coverage and preserve its stand-in label.
- Repeat the main success and decline/dismissal recovery journey on Chrome at the three agreed sizes.
- Produce a payment verification summary linking each observed provider case, controlled case and remaining account action.

## Acceptance

Formatting, lint, typecheck, relevant tests and production build pass.
Real Test Mode success and actual webhook receipt have evidence.
Failures, recovery, accounting, permissions and concurrency have the focused coverage recorded in tasks 02-07.
All discovered payment-integrity regressions are resolved and retested.
Required provider checks that remain unavailable are visible as pending with their reason and owner.
The completion report states the candidate commit, counts, commands, exits and any remaining production handover work.

## Evidence to record

Record the candidate/fix commit, mode (provider Test Mode or controlled stand-in), commands, exit codes, redacted references, screenshots and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its required checks pass.
