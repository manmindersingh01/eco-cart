# Step 4 - Automated Razorpay payment validation

Created 1 December 2026 after the user reported registering the Test Mode webhook.
This phase contains eight focused tasks for the implemented payment journey.
Scope revised at the user's request on 1 December 2026 to automatically executable checks only.
Tasks 01-08 are complete against this revised automated scope.
Actual provider checkout, dashboard configuration and delivery are outside this phase and remain unverified.

## Start here

Read [local setup](../../../docs/local-razorpay.md), [repository rules](../../../AGENTS.md), [design section 6.3](../../../docs/system-design.md#63-checkout-and-payment), and the task you are running.
Use the existing services, EcoKart checkout components, payment endpoints and worker with the controlled provider.
Reproduce a failure through the relevant entry point, fix it within the existing scope, and repeat that check.
Follow the backend specification and design update rules when a fix changes backend behaviour.
Ask the project lead before changing an agreed business rule.

## Task order

| Task | Scope | Depends on | Status |
| --- | --- | --- | --- |
| [01](01-readiness-and-webhook.md) | Configuration, tunnel and automated readiness | None | complete |
| [02](02-success-and-totals.md) | Successful controlled payment and exact totals | 01 | complete |
| [03](03-declines-and-retry.md) | Failed attempts and successful retry | 02 | complete |
| [04](04-dismissal-and-resume.md) | Closing checkout, Pay now and uncertain confirmation | 02 | complete |
| [05](05-webhook-and-confirmation-safety.md) | Signatures, ownership, duplicates and event order | 01, 02 | complete |
| [06](06-expiry-stock-and-failures.md) | Expiry, late capture, stock, coupons and gateway failure | 02, 05 | complete |
| [07](07-cancellation-and-refunds.md) | Cancellation, returns and controlled refund recording | 02, 05 | complete |
| [08](08-final-payment-verification.md) | Final regression checks and payment result report | 01-07 | complete |

Start task 02 using task 01's recorded passing automated readiness evidence in commit 1244477.
Tasks 03-07 can be batched after their prerequisites, with separate test orders and evidence.
Run test launchers and repository checks sequentially within this checkout.
Task 08 summarises the final candidate after any fixes.

## Working environment

- Keep developer Test Mode keys private and unchanged; use disposable test databases and buckets for payment mutations.
- Start PostgreSQL, Mailpit, storage, web and worker using the local guide.
- Use pnpm razorpay:readiness for configuration and HTTP checks, optionally with an existing tunnel and read-only provider authentication.
- The webhook receives payment.captured, order.paid and payment.failed at /api/webhooks/razorpay.
- Require EcoKart JSON and the expected status for tunnel probes; an HTML warning page cannot pass.
- Prepare approved seller accounts, processed in-stock products, buyer addresses and configured commerce/company settings. Keep test data identifiable.
- Use startFakeRazorpay for controlled orders, captures, failures and signed webhook deliveries.
- Keep secrets, OTPs, card details, session cookies and unredacted provider payloads out of committed evidence.
- Record only key mode and configuration presence when checking credentials.

## Coverage and evidence

Use the existing isolated API harness and simulated browser checkout for success, decline, dismissal/resume and signed stand-in notifications.
Use the existing startFakeRazorpay helper and isolated test resources for reproducible gateway outages, signature failures, replay timing, races and late capture.
Keep the provider-test result and the controlled-test result identifiable in each task.
No payment instruments or dashboard access are required for the controlled checks.

The existing core checkout suite covers successful confirmation, forged signatures, ownership, failed attempts, replay, rollback, expiry and stock/coupon races.
Order fulfilment and return suites cover cancellation, late capture and refund accounting.
Review and run those tests before adding coverage for a specific missing regression.
The isolated pnpm test:e2e:demo runs against its own stand-in provider, even when developer credentials are configured.
The basic pnpm demo:flow skips its online payment step when pointed at the real provider.
Neither walkthrough proves actual hosted payment or delivery by Razorpay.

## Completion rules

- Use automated Chrome checks at 1440 x 900, 768 x 1024 and 390 x 844 for the main buyer journey, important errors, light/dark mode, keyboard access and horizontal overflow.
- Exercise the relevant normal UI and HTTP entry points with buyer, seller and administrator permissions.
- Use focused cases. Existing tests cover detailed combinations; add a regression check only for a gap or fix that needs it.
- Compare provider amount, order amount, stock, coupon usage, invoice count and seller ledger effects where applicable.
- Run pnpm lint, pnpm typecheck and relevant tests for fixes. Run pnpm check and the selected browser/API journeys at the final gate.
- Record commands, exit codes, candidate commit, test mode, timestamps in India time, redacted order/payment/event references and observed results.
- Mark a task complete only after its required checks pass. Use implemented_pending_verification if fixes exist while required checks remain.
- Record provider coverage limits explicitly. Payment accuracy, ownership, overselling and duplicate accounting failures keep the final gate open.

## Business boundaries

Razorpay hosts the payment entry.
EcoKart creates the gateway order at checkout and verifies payment on the server.
A failed attempt leaves the order awaiting payment until successful payment, cancellation or expiry.
A capture after cancellation or expiry requires the existing administrator refund workflow.
Refunds are issued in the provider dashboard and then recorded in EcoKart through the existing administrator action.
Seller approvals and listing moderation continue through their existing workflows.
Completion certifies only this automated phase, not production payment readiness.

## Planning verification

This delivery creates the plan and publishes the previously requested local tunnel helper.
Task 01 records automated configuration, real API authentication, tunnel and controlled payment regression results.
Dashboard settings and actual signed provider delivery remain unverified outside this phase.
Historical step 3 checks and the recent cash-on-delivery flow remain recorded in their original evidence.

The tunnel helper passed lint, syntax checking and the local readiness command before publication.
Typecheck passed after removing two malformed generated development route files and regenerating route types.

## Limits of automated evidence

The following are outside tasks 01-08 and do not block completing this automated phase:

- Inspecting or editing dashboard webhook URLs, enabled status, events or capture settings.
- Confirming payment methods enabled for the account.
- Completing actual hosted Test Mode payment, decline or bank authentication.
- Observing actual provider delivery or dashboard redelivery, or proving the provider uses the same webhook secret.
- Executing provider refunds, moving money, production activation or launch sign-off.

Record these as not verified, never as passed.
A successful read-only credential probe establishes API authentication only.
Stand-in signatures establish EcoKart verification and accounting behaviour, not delivery by Razorpay.
Use simulated checkout scripts only to exercise EcoKart callbacks and recovery controls.
Keep raw browser traces and reports in ignored test output and commit redacted summaries.
Payment and refund business rules remain unchanged.

## Current handoff

Branch: codex/step-4-razorpay-validation.
Task 02 passed 52 core payment/invoice tests, 20 HTTP route tests, 4 harness tests, the isolated API walkthrough (24 passes and one expected AI skip), lint, typecheck and all three Chrome payment projects.
See task 02 for commands, failure reproduction, helper fixes, cleanup and coverage limits.
Task 03 passed 52 core payment/invoice tests, 20 HTTP route tests, lint, typecheck and all six Chrome payment journeys.
Its decline/retry checks cover the same gateway order and amount, one stock/coupon reservation, no premature accounting and one final capture with its invoice and ledger effects.
See task 03 for commands, browser evidence and the boundary between simulated provider callbacks and actual provider behaviour.
Task 04 passed 52 core tests, 34 web route/API-client tests, lint, typecheck and all nine Chrome payment journeys.
It corrected a stale dismissal message after Pay now and verified recovery after an unavailable bundle and failed browser confirmation.
Paid, cancelled and job-expired orders refuse resume without changing persisted state.
See task 04 for reproduction, fixes, cleanup and automated coverage limits.
Task 05 passed 53 core tests, 44 web route/API-client tests, lint, typecheck and all three focused real-server HTTP projects.
It verifies malformed and mismatched requests preserve commerce state, and sequential or concurrent confirmation creates one accounting/invoice set.
See task 05 for the exact invalid-request outcomes, intentional review records, cleanup and coverage limits.
No production code or UI changed in task 05.
Task 06 passed 71 core tests, 46 web route/API-client tests, lint, typecheck and all three focused real-server HTTP projects.
It verifies compensation and retry, repeated expiry, same-cart duplicate submissions, existing stock/coupon races and refund-due visibility after late capture.
The expiry test now ages only its own fixture instead of advancing the job clock over other tests' orders.
See task 06 for commands, observed state changes, cleanup and automated coverage limits.
No production code or UI changed in task 06.
Task 07 passed 81 core tests, 43 web route tests, lint, typecheck and all nine selected cancellation/return/refund Chrome journeys.
It adds complete state snapshots around rejected refund records and concurrent return/cancelled-order refund recording, proving reversals, stock, invoices and notifications are applied once.
All refund references and bank-transfer records were synthetic; no actual money moved.
See task 07 for commands, browser evidence, cleanup and coverage limits.
No production code or UI changed in task 07.
Task 08 completed the final gate against runtime candidate 08236e0 on 2 December 2026.
pnpm check passed formatting, lint, typecheck, all 1,318 tests across 135 files and the production build.
The isolated API walkthrough passed 24 required steps with one expected AI-disabled skip on repeat.
Its first run's unexplained fetch failure in the final payout/statement step remains recorded as a test stability observation.
All 15 focused payment and all 9 cancellation/return/refund cases passed in Chrome at the three agreed sizes, with disposable resources cleaned.
See [task 08](08-final-payment-verification.md) for commands, run references, case mapping and limits.
No production code or UI changed in task 08.
This completes the automated phase; actual provider payments, delivery, dashboard settings, refunds and production sign-off remain unverified outside it.
