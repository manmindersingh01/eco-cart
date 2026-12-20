# 06: Record and reconcile scheduled payouts

Status: Planned.
Depends on: Task 05.

Operations pays externally and records the confirmed transfer reference through EcoKart.
Reuse the existing payout recording service. Show prepared batches and per-seller status for follow-up.
Use the preparation history and same-run retry built in task 05.
Recheck eligible balance before recording. Prevent concurrent clicks or retries from duplicating a batch or ledger entry.
Record the payout only after the external transfer is confirmed. Audit the manual retry and transfer record.

## Acceptance

An eligible batch can be prepared, reviewed and reconciled against confirmed transfers.
A repeated failure remains visible and can be retried by an administrator.
Retries and duplicate references do not create duplicate payouts.
