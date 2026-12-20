# 05: Payout schedule and next run

Status: Complete.
Depends on: Scheduling and eligibility decisions in task 00, and task 04.

## Implementation

- Use a PostgreSQL-backed worker job and persist enough state to calculate the next run and recover after restarts.
- On a confirmed cadence change, recompute scheduling using the agreed cutoff and transition rule. Superseded jobs should exit safely.
- Build a uniquely identified batch for each due occurrence from the agreed eligible balances and holds. Avoid concurrent selection of the same payable funds. Reconcile eligibility again before execution.
- Show active cadence and next scheduled run in Asia/Kolkata in the admin payouts page. Show last run and its status when available. Clearly label the app run time.

## Acceptance

All three intervals calculate the expected schedule and next run.
A restart, a missed tick, repeat execution or a concurrent worker does not create duplicate batches.
Refund holds, negative balances and sellers without eligible funds follow the agreed rules.
The admin display agrees with the persisted schedule.

Use five days by default. Schedule one automatic retry on preparation failure, then show the failed run with an administrator Retry action.
The same run identity is retained across all attempts.

## How it works

The Payouts page shows the active cadence, next batch preparation time in IST, and recent run statuses.
The first cutoff is 09:00 IST one, five or seven calendar days after setup or a verified cadence change.
A split-only settings change keeps the current cutoff.
An already created run keeps its cutoff when the cadence changes.
If the worker misses several cutoffs, the next tick creates one batch for the most recent missed cutoff and resumes the usual cadence.

A seller needs a bank account and a positive available amount.
An order line needs payment, delivery and the end of the configured return window before it can fund a batch.
An open return holds the affected line, and recorded debits reduce the available amount.
If the return window is missing, order proceeds stay on hold until it is configured.
An outstanding reservation keeps the same seller out of later batches until operations reconciles it.
Preparation creates reservations for review and leaves the seller ledger untouched.

The worker polls for due work every minute.
The first failure schedules another attempt five minutes later.
A second failure remains visible in history and an administrator can choose **Retry** to requeue that run.
[Task 06](06-payout-execution.md) connects these reservations to external transfer recording and rechecks eligibility before completing them.

## Verification

Base commit `2dbc39d` on `codex/step-5-seller-operations`.
`pnpm lint` and `pnpm typecheck` exited 0.
`pnpm --filter @ecokart/core test src/db/schema-rules.test.ts src/modules/ledger src/modules/settings/service.test.ts src/modules/returns/service.test.ts` passed 95 tests.
Coverage included all permitted cadences, a missed cutoff, concurrent run attempts, held and unpaid funds, negative balances, outstanding reservations and retrying the same run.
`pnpm --filter @ecokart/web test src/app/api/admin/payouts src/app/api/admin/settings` passed 11 tests, including payout-retry permissions and a repeated retry request.
`pnpm --filter @ecokart/worker test src/worker.test.ts` passed 11 tests, including registration of the payout schedule in pg-boss.
With `E2E_CHROME=1`, `pnpm test:e2e --project=chrome-desktop --project=chrome-medium --project=chrome-phone admin-payment-settings.spec.ts` passed all three sizes (run `2950998c48f4`).
Chrome verified the cadence and next cutoff on the Payouts page after email confirmation, plus keyboard access, light and dark mode, and no horizontal overflow.
Apply `pnpm db:migrate` before starting a worker with this change.
The migration creates the schedule and run tables and registers the `ledger.prepare-payouts` queue.
Local `pnpm db:migrate` exited 0 and applied `0051_scheduled_payouts.sql`.
