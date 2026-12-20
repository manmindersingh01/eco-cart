# 06: Record and reconcile scheduled payouts

Status: Planned.
Depends on: Task 05.

Operations pays externally and records the confirmed transfer reference through EcoKart.
Reuse the existing payout recording service. Show prepared batches and per-seller status for follow-up.
Retry a failed preparation run once automatically. Keep a second failure visible with an admin Retry action for that same run.
Recheck eligible balance before recording. Prevent concurrent clicks or retries from duplicating a batch or ledger entry.
Record the payout only after the external transfer is confirmed. Audit the manual retry and transfer record.

## Acceptance

An eligible batch can be prepared, reviewed and reconciled against confirmed transfers.
A repeated failure remains visible and can be retried by an administrator.
Retries and duplicate references do not create duplicate payouts.
