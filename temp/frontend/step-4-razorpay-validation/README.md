# Step 4 - Razorpay payment validation

Created 1 December 2026 after the user reported registering the Test Mode webhook.
This phase contains eight focused tasks for the implemented payment journey.
Task 01 has started; tasks 02-08 remain planned.
The registered webhook and real Razorpay payment results still need verification.

## Start here

Read [local setup](../../../docs/local-razorpay.md), [repository rules](../../../AGENTS.md), [design section 6.3](../../../docs/system-design.md#63-checkout-and-payment), and the task you are running.
Use the existing services, hosted checkout, payment endpoints and worker.
Reproduce a failure through the relevant entry point, fix it within the existing scope, and repeat that check.
Follow the backend specification and design update rules when a fix changes backend behaviour.
Ask the project lead before changing an agreed business rule.

## Task order

| Task | Scope | Depends on | Status |
| --- | --- | --- | --- |
| [01](01-readiness-and-webhook.md) | Test account, tunnel and real delivery readiness | None | implemented_pending_verification |
| [02](02-success-and-totals.md) | Successful hosted payment and exact totals | 01 readiness; complete delivery evidence together | planned |
| [03](03-declines-and-retry.md) | Failed attempts and successful retry | 02 | planned |
| [04](04-dismissal-and-resume.md) | Closing checkout, Pay now and uncertain confirmation | 02 | planned |
| [05](05-webhook-and-confirmation-safety.md) | Signatures, ownership, duplicates and event order | 01, 02 | planned |
| [06](06-expiry-stock-and-failures.md) | Expiry, late capture, stock, coupons and gateway failure | 02, 05 | planned |
| [07](07-cancellation-and-refunds.md) | Paid cancellation and delivered-item refunds | 02, 05 | planned |
| [08](08-final-payment-verification.md) | Final regression checks and payment result report | 01-07 | planned |

Start task 02 after the configuration and tunnel checks in task 01. Complete the real delivery evidence for task 01 using that first payment.
Tasks 03-07 can be batched after their prerequisites, with separate test orders and evidence.
Run test launchers and repository checks sequentially within this checkout.
Task 08 summarises the final candidate after any fixes.

## Working environment

- Use Razorpay Test Mode with test keys and the matching webhook secret in apps/web/.env.
- Start PostgreSQL, Mailpit, storage, web and worker using the local guide.
- Run pnpm webhook:local and update the existing dashboard webhook URL when the current share address changes.
- The webhook receives payment.captured, order.paid and payment.failed at /api/webhooks/razorpay.
- Verify actual dashboard delivery reaches EcoKart and returns its JSON response. A tunnel HTML warning page with HTTP 200 does not establish delivery.
- Prepare approved seller accounts, processed in-stock products, buyer addresses and configured commerce/company settings. Keep test data identifiable.
- Confirm the provider capture configuration and the test payment methods available to the account.
- Keep secrets, OTPs, card details, session cookies and unredacted provider payloads out of committed evidence.
- Record only key mode and configuration presence when checking credentials.

## Coverage and evidence

Use the real Razorpay Test Mode account for hosted success, a supported decline, dismissal/resume and real webhook delivery.
Use the existing startFakeRazorpay helper and isolated test resources for reproducible gateway outages, signature failures, replay timing, races and late capture.
Keep the provider-test result and the controlled-test result identifiable in each task.
Consult Razorpay's current official test documentation at execution time for supported payment instruments and simulations.
If an account cannot simulate a required provider case, record the exact limitation and its controlled coverage.

The existing core checkout suite covers successful confirmation, forged signatures, ownership, failed attempts, replay, rollback, expiry and stock/coupon races.
Order fulfilment and return suites cover cancellation, late capture and refund accounting.
Review and run those tests before adding coverage for a specific missing regression.
The isolated pnpm test:e2e:demo runs against its own stand-in provider, even when developer credentials are configured.
The basic pnpm demo:flow skips its online payment step when pointed at the real provider.
A real hosted payment and dashboard delivery therefore need their own observed evidence.

## Completion rules

- Check one Chrome browser at 1440 x 900, 768 x 1024 and 390 x 844 for the main buyer journey, important errors, light/dark mode, keyboard access and horizontal overflow.
- Exercise the relevant normal UI and HTTP entry points with buyer, seller and administrator permissions.
- Use focused cases. Existing tests cover detailed combinations; add a regression check only for a gap or fix that needs it.
- Compare provider amount, order amount, stock, coupon usage, invoice count and seller ledger effects where applicable.
- Run pnpm lint, pnpm typecheck and relevant tests for fixes. Run pnpm check and the selected browser/API journeys at the final gate.
- Record commands, exit codes, candidate commit, test mode, timestamps in India time, redacted order/payment/event references and observed results.
- Mark a task complete only after its required checks pass. Use implemented_pending_verification if fixes exist while required checks remain.
- Record unavailable provider simulations explicitly. Payment accuracy, ownership, overselling and duplicate accounting failures keep the final gate open.

## Business boundaries

Razorpay hosts the payment entry.
EcoKart creates the gateway order at checkout and verifies payment on the server.
A failed attempt leaves the order awaiting payment until successful payment, cancellation or expiry.
A capture after cancellation or expiry requires the existing administrator refund workflow.
Refunds are issued in the provider dashboard and then recorded in EcoKart through the existing administrator action.
Seller approvals and listing moderation continue through their existing workflows.
Production activation and launch sign-off follow this Test Mode verification.

## Planning verification

This delivery creates the plan and publishes the previously requested local tunnel helper.
Task 01 records automated configuration, real API authentication, tunnel and controlled payment regression results.
Dashboard settings and actual signed provider delivery remain pending.
Historical step 3 checks and the recent cash-on-delivery flow remain recorded in their original evidence.

The tunnel helper passed lint, syntax checking and the local readiness command before publication.
Typecheck passed after removing two malformed generated development route files and regenerating route types.
