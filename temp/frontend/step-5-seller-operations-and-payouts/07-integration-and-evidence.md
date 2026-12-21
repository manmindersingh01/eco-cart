# 07: Integration and handover

Status: Complete locally.
Depends on: Tasks 01-06.

## Verification

- Exercise a multi-seller payment, seller acknowledgement and separate fulfilment progress in the common operations grid.
- Confirm seller visibility on the agreed product screens and permissions across buyer, seller and admin accounts.
- Change split and cadence through email verification. Confirm the next run and exercise the approved payout flow using isolated data and provider stand-ins for local tests.
- Check cancellation, returns, refund holds, interrupted runs, duplicate retries and preservation of old ledger and invoice amounts.
- Run `pnpm check` and focused browser journeys using the shared completion rules. Preserve the existing checkout, webhook and Shiprocket regression coverage.

## Acceptance

The candidate passes the required checks with recorded commands and observed results.
The release evidence distinguishes the local workflow from any separately authorised provider verification.
Any remaining account access, configuration or operating decisions are assigned to an owner.

## Local verification results

Verified from base commit `90a0ad9` on `codex/step-5-seller-operations`.
`pnpm check` exited 0 for formatting, lint, typecheck, 1,039 core tests, 313 web tests, 11 worker tests and the production build.
The first demo attempt exposed unrelated browser fixture email traffic in the demo environment.
After separating the fixtures, the first shared purchase also exposed missing GST details in the new synthetic seller fixtures.
The isolated demo now uses only its own data and invoice-ready fixture sellers.
`pnpm test:e2e:demo` exited 0 with 26 steps passed, zero failed, and one expected skip for the disabled AI assistant (run `158941119d40`).
The same paid checkout showed two seller rows with distinct acknowledgement and dispatch progress, and the combined seller and acknowledgement filters agreed.
After the administrator confirmed the payment settings by email, new lines used 12.5% and the next cutoff was at 09:00 IST on the one-day cadence.
The earlier order’s invoice and ledger amounts stayed the same.
Two payout worker ticks produced one batch, held the seller with an open return, and reserved ₹437.50 for the eligible seller.
Two concurrent submissions of the same simulated bank reference returned one receipt and created one ledger debit.
The demo also passed normal and replayed Razorpay capture, invoice and settlement downloads, Shiprocket delivery and return-to-origin cancellation, and recording a buyer refund.
With `E2E_CHROME=1`, `pnpm test:e2e --project=chrome-desktop --project=chrome-medium --project=chrome-phone admin-orders.spec.ts catalogue-lifecycle.spec.ts admin-payment-settings.spec.ts admin-payout-batch.spec.ts --grep 'AO01|C01|administrator confirms|administrator records'` passed 12 checks (run `d21ba7a1bd84`).
These covered order and return permissions, seller labels, acknowledgement, email confirmation, payout recording, keyboard access, light and dark mode, and horizontal overflow across desktop, tablet and mobile.
With `E2E_CHROME=1`, `pnpm test:e2e:payments --project=chrome-desktop --project=chrome-medium --project=chrome-phone --grep RP02` passed three two-seller checkout checks (run `80043ee0b8df`).
Chrome verified simulated payment, webhook replay, seller isolation and private invoice downloads.
Both browser launchers cleaned up their disposable resources.
With `E2E_CHROME=1`, `pnpm test:e2e:verify-harness` exited 0.
Four isolation tests passed, and the deliberate setup failure, interruption and browser assertion failure each cleaned up the run’s resources and preserved the separate test data.

## Release handover

- **Engineering** applies the database migrations through `0052_payout_reconciliation.sql` before starting the matching web app and worker.
  Check worker startup and the next preparation time in **Admin → Payouts**.
  Configure the deployment email sender, keep `MESSAGE_ENCRYPTION_KEY` consistent between the web app and worker, and make sure each administrator has a verified email that can receive settings codes.
- **Payment account owner** verifies the intended Razorpay account, the deployed HTTPS webhook URL and its signing secret in the target environment before taking live payments.
  A loopback Razorpay stand-in verifies the application flow locally.
- **Courier account owner** verifies the Shiprocket account, pickup setup and tracking webhook if Shiprocket is enabled in the target environment.
  A loopback courier stand-in verifies local booking and tracking.
- **Operations and finance** review existing balances and verified bank details before making a first external payout.
  Use **Admin → Payouts → View batch** to check what's currently available, pay externally, and then record the confirmed reference.
  Review historical seller-collected COD and any manual ledger adjustments during the first reconciliation.
  Keep any unresolved transfer or balance discrepancy with finance before paying or releasing the reservation.

Live gateway charges, courier bookings and bank transfers require separate verification in the intended environment.
