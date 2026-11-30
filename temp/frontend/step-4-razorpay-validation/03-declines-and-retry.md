# 03 - Declined attempts and retry

Status: complete (automated scope).
Depends on: 02.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect apps/web/src/lib/razorpay-checkout.ts, packages/core/src/modules/payments/service.ts and packages/core/src/modules/checkout/service.test.ts.

## Automated scope

- Trigger a controlled failed payment with startFakeRazorpay and deliver its signed payment.failed notification through EcoKart.
- Simulate a decline followed by closing the provider window, then check the persisted payment/order state and EcoKart's Pay now recovery path.
- Retry successfully while the order is eligible and confirm the captured result through EcoKart using the simulated checkout.
- Reuse existing controlled failed-attempt tests and add focused retry coverage only where missing.

## Acceptance

A failed attempt leaves the order awaiting payment according to the existing contract.
The UI provides a clear recovery path and does not show a false success.
The reservation remains consistent while payment is pending.
Retry success confirms the intended order once and creates the expected single accounting and invoice effects.

## Evidence to record

Record the candidate/fix commit, mode (controlled stand-in; label read-only real-provider probes separately), commands, exit codes, redacted references, automated browser results where applicable and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its automated acceptance checks pass.

## Automated coverage boundary

Provider-hosted checkout, real bank responses, dashboard settings and actual provider delivery are not verified by this task.
Use isolated test resources and startFakeRazorpay for payment mutations.
Browser checks simulate the provider callbacks and exercise EcoKart controls, not the real provider iframe.
See the shared README for the limits of this phase.

## Implementation plan - 1 December 2026

Extend the existing failed-attempt service regression to include a coupon, reserved stock, successful retry and repeated notifications.
Add a browser decline/dismiss/retry journey using the existing isolated payment launcher and stand-in provider.
Verify the same gateway order and amount are reused, the pending screen shows no false success, and one capture creates the expected accounting and invoice effects.
Run lint, typecheck, relevant service/API tests and Chrome at the three agreed sizes, then record results and push.

Razorpay handles declines inside its window; payOnline has no separate failure callback.
The simulated decline therefore sends payment.failed through the real webhook route and then invokes the documented dismissal callback.
The retry invokes the normal successful checkout callback through the real confirmation route.
No production payment behaviour or business rule is changed.

## Execution - 1 December 2026

Branch: codex/step-4-razorpay-validation.
Base candidate: 90acfca.
The tests and final evidence are committed together; use git log to identify their commit.
Mode: isolated controlled provider, with real EcoKart HTTP routes, database and worker.

| Check | Result |
| --- | --- |
| pnpm lint | Exit 0 |
| pnpm typecheck | Exit 0; core, web and worker passed |
| Core Razorpay, checkout and invoice suites | Exit 0; 3 files, 52 tests passed |
| Web checkout and invoice route suites | Exit 0; 2 files, 20 tests passed |
| Chrome payment journeys | Exit 0; all 6 tests passed in 3.8 minutes, including 3 decline/retry and 3 success regressions |

The service regression uses two items at 50000 paise each and a 10000-paise coupon discount.
The final payment is 90000 paise with no delivery charge under the test settings.
The failed attempt and its replay leave the order pending, payment created and failure reason recorded.
Stock remains 3 from an initial 5 and coupon use remains 1.
There are no ledger entries, invoices or confirmation emails while payment is pending.
A browser return for the failed attempt is refused.
Retry creates a different payment attempt on the same gateway order, captures 90000 paise, clears the failure reason and confirms once.
The order then has one 90000-paise sale, one -9000-paise commission, one invoice, one paid event and the expected two buyer email templates.
A repeated capture and delayed notification for the old failed attempt preserve those effects and the captured payment identity.

Commands, run sequentially with local services available:

```powershell
pnpm lint
pnpm typecheck
$env:TEST_STORAGE_ENDPOINT = 'http://localhost:18333'
$env:MAILPIT_URL = 'http://localhost:18025'
pnpm --filter @ecokart/core test --project=core src/lib/razorpay.test.ts src/modules/checkout/service.test.ts src/modules/invoices/service.test.ts
pnpm --filter @ecokart/web test src/app/api/checkout/route.test.ts src/app/api/invoices/route.test.ts
$env:E2E_CHROME = '1'
pnpm test:e2e:payments
```

## Final result

The 1 December 2026 browser run 0e5409a8659c passed in Chrome at 1440 x 900, 768 x 1024 and 390 x 844.
Completion was checked at approximately 02:13 IST.
Its lifecycle record reports status cleaned and cleaned=true for its disposable database, bucket and owned processes.
Pending orders ending 000001, 000003 and 000005 were retried on the same gateway order and amount with different failed and captured payment attempt ids.
Each pending order had no invoice and reserved stock once; successful retry produced one invoice without another stock deduction.
The pending message and Pay now control disappeared after capture, and the page showed Paid online.
Keyboard activation, light/dark mode, accessibility scans and horizontal overflow checks passed.
Pending-state screenshots were visually inspected at all three sizes, along with the successful desktop retry screen.
No product defect or unexpected test failure was found in this task.
Formatting and git diff --check also passed.

Task 04 is next and remains planned.
The existing success regression also passed in the same run, including signed capture replay, private PDF downloads and seller/admin visibility.
Actual provider declines, hosted-window behaviour and dashboard delivery remain outside this automated scope and are not claimed as verified.
