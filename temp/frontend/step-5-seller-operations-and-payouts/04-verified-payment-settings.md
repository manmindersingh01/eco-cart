# 04: Email confirmation for payment settings

Status: Complete.
Depends on: Approved split basis, override and rollout rules in task 00.

## Implementation

- Reuse the platform settings and admin audit flow. Express the split in basis points with the seller share derived from the platform share. Plan 1000 basis points platform share for the approved rollout.
- Present cadence choices of 1, 5 and 7 days. Show the currently active rate and cadence separately from pending edits.
- On Save, create a short-lived verification request tied to the signed-in administrator, their verified email, the proposed values and current setting revision. Send the code through the existing email outbox. Validate, throttle and consume it on successful confirmation.
- Reuse existing OTP primitives where suitable with a separate purpose for settings approval. Keep codes out of logs and audit records.
- Apply settings and audit before/after values atomically on confirmation. Enforce this rule server-side on every path that can update protected settings, including the existing direct update route. Remove the seller-specific override from the effective-rate path and retire its edit controls. Protect the global split on every write path.

## Acceptance

The proposed values have no effect until the administrator confirms by email.
Wrong, expired, replayed, stale and cross-account codes cannot save changes.
Only the valid proposal is applied, including under concurrent edits.
The new split applies according to the agreed rollout, with historical amounts preserved.

## Operation

In **Admin → Platform settings → Payments**, set the platform share and payout cadence, then select **Save and email code**.
Enter the six-digit code sent to the signed-in administrator's verified email, then select **Confirm payment settings**.
The active values stay visible while the proposal is pending.
The code expires after ten minutes, and a new request replaces the previous proposal for that administrator.
The form saves the two values together, so changing only one requires leaving the other value as shown.

New installations use 10% for EcoKart, 90% for the seller, and a five-day cadence.
Existing saved platform rates carry over.
Checkout uses one global rate for every seller's post-discount lines in new orders.
Saved rates and amounts on previous order lines remain as recorded.
Task 05 will use the cadence to prepare batches and display the next run.

Apply `pnpm db:migrate` before using the form on an existing database.
The application uses the existing delivery worker and email provider to send the code.

## Verification

Base commit `460ea7f` on `codex/step-5-seller-operations`.
Local `pnpm db:migrate` succeeded, including `0050_payment_setting_changes.sql`.
`pnpm lint` and `pnpm typecheck` exited 0.
`pnpm --filter @ecokart/core test src/db/schema-rules.test.ts src/modules/settings/service.test.ts src/modules/checkout/service.test.ts src/modules/sellers/service.test.ts src/modules/notifications` passed 145 tests.
The checks covered the new table rules, code expiry, account and email binding, invalid attempts, replaced and replayed codes, concurrent confirmation, and the uniform post-discount split.
`pnpm --filter @ecokart/web test src/app/api/admin/settings src/app/api/admin/sellers src/lib/admin-sellers.test.ts src/lib/seller-profile.test.ts` passed 33 tests, including direct update and role protection checks.
With `E2E_CHROME=1`, `pnpm test:e2e --project=chrome-desktop --project=chrome-medium --project=chrome-phone admin-payment-settings.spec.ts` passed all three sizes (run `eb328e00a17c`).
The browser checked keyboard focus, light and dark mode, horizontal overflow, Mailpit delivery, wrong-code feedback and saved values after reload.
The first run found an ambiguous alert assertion, which was narrowed to the Payments section before the successful rerun.
The browser launcher cleaned up its disposable database and storage bucket.
