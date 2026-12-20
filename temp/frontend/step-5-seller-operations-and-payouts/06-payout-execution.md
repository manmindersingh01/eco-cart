# 06: Record and reconcile scheduled payouts

Status: Complete.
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

## How to reconcile a batch

In **Admin → Payouts**, choose **View batch** on the prepared run.
Each seller shows the prepared amount, the amount currently available, and the masked bank account.
Refresh and check the current amount and bank details before making a transfer outside EcoKart.
After the bank confirms the transfer, enter the amount paid and its reference, then choose **Record completed transfer** in the review dialog.
The service rechecks the bank details, current holds, debits and the original cutoff before recording an entry.
One reservation records one transfer.
Recording a smaller transfer leaves the unpaid balance available for a later batch if it is still eligible.

If no transfer was made, enter a reason and release the reservation.
The next run can reconsider those funds.
The batch keeps the recorded transfer reference or release reason for follow-up.
Seller-collected cash on delivery is excluded from new preparations and the eligibility check on existing reservations.

## Verification

Base commit `9d17ab7` on `codex/step-5-seller-operations`.
`pnpm lint` and `pnpm typecheck` exited 0.
`pnpm --filter @ecokart/core test src/db/schema-rules.test.ts src/modules/ledger src/modules/returns/service.test.ts src/modules/settings/service.test.ts` passed 96 tests.
The checks covered a hold and debit added after preparation, changed bank details, concurrent recording, duplicate references, release, and rollover of a partially paid reservation.
`pnpm --filter @ecokart/web test src/app/api/admin/payouts src/app/api/admin/sellers src/app/api/admin/settings` passed 25 tests.
With `E2E_CHROME=1`, `pnpm test:e2e --project=chrome-desktop --project=chrome-medium --project=chrome-phone admin-payout-batch.spec.ts` passed all three sizes (run `f2173d1259a0`).
Chrome covered the signed-out boundary, reservation protection from the standalone payout route, keyboard access, light and dark mode, horizontal overflow, and the saved transfer reference after reload.
Local `pnpm db:migrate` exited 0 and applied `0052_payout_reconciliation.sql`.
