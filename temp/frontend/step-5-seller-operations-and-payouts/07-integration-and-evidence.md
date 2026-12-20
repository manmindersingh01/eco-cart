# 07: Integration and handover

Status: Planned.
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
