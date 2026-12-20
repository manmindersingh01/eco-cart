# 05: Payout schedule and next run

Status: Planned.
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
