# 06 - Expiry, stock and gateway failures

Status: complete (automated scope).
Depends on: 02, 05.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect packages/core/src/modules/checkout/service.ts, packages/core/src/modules/checkout/service.test.ts, packages/core/src/modules/payments/service.ts and the order expiry job.

## Automated scope

- Use controlled gateway creation failure to verify order cancellation, cart restoration, stock and coupon compensation.
- Expire an unpaid order using isolated resources and the existing expiry service/job, then verify stock/coupon release and Pay now refusal.
- Send a signed stand-in late capture after expiry or unpaid cancellation and inspect the administrator refund flag.
- Run existing last-unit and last-coupon concurrency tests, pending-order limit checks and stale-total/quantity validation.
- Exercise duplicate checkout submissions and verify the resulting persisted state.

## Acceptance

Gateway creation failure restores the supported shopping state.
Expiry runs idempotently and releases the reservation once.
Late capture records the paid amount, retains the cancelled order and requires a refund.
Late capture creates no fulfilment sale for the cancelled order.
Stock never becomes negative and coupon use stays within its limit.
Races and repeated requests preserve the documented order and payment invariants.

## Evidence to record

Record the candidate/fix commit, mode (controlled stand-in; label read-only real-provider probes separately), commands, exit codes, redacted references, automated browser results where applicable and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its automated acceptance checks pass.

## Automated coverage boundary

Provider-hosted checkout, real bank responses, dashboard settings and actual provider delivery are not verified by this task.
Use isolated test resources and startFakeRazorpay for payment mutations.
Browser checks simulate the provider callbacks and exercise EcoKart controls, not the real provider iframe.
See the shared README for the limits of this phase.

## Plan - 2 December 2026

Extend gateway compensation coverage with a successful online retry using the restored cart and coupon.
Age only the expiry test's own order, repeat expiry before and after late capture, and verify stock/coupon release, replay and no fulfilment accounting.
Add a lock-controlled duplicate-submission test for one buyer's cart and coupon.
Verify late capture after both expiry and buyer cancellation through the real route handlers and administrator refund-due view.
Run a real-server HTTP journey covering gateway failure, duplicate checkout, cancellation and late capture.
Reuse the existing last-unit, last-coupon, pending-limit and stale-total/quantity tests.
No production behaviour, schema or business-rule change is planned.

## Execution - 2 December 2026

Branch: codex/step-4-razorpay-validation.
Base candidate: 9c6c316.
Mode: isolated stand-in provider with real services, route handlers, database and worker.
Implementation and final evidence are committed together; use git log to identify their commit.
No production code, UI, schema or business rules changed.

| Check | Result |
| --- | --- |
| pnpm lint | Exit 0 after correcting the new test's numeric comparator |
| pnpm typecheck | Exit 0; core, web and worker passed |
| Core Razorpay, checkout, fulfilment and invoice suites | Exit 0; 4 files, 71 tests passed |
| Web checkout/order/invoice routes and API-client suites | Exit 0; 4 files, 46 tests passed |
| Focused real-server HTTP journey | Exit 0; all 3 Chrome projects passed in 1.6 minutes |

## Observed service and route behaviour

- Gateway creation failure cancels the attempted order, marks its payment failed and restores the two-item cart and coupon.
  Stock returns from 3 to 5 and coupon use from 1 to 0.
  A subsequent online retry reserves the items once, uses the coupon once and leaves a new pending order with no ledger entries or invoices.
- The expiry fixture is aged to 29 minutes and remains pending, then to 31 minutes and is cancelled under the 30-minute test setting.
  Only that fixture is aged; the test no longer advances the job clock over other tests' fresh pending orders.
  Repeated expiry runs leave stock at 5 and coupon use at 0.
- Late capture after expiry records the payment as captured, retains cancellation and creates one refund-review flag.
  Capture replay and a distinct order.paid event do not create another flag, sale, invoice or stock/coupon change.
  There are no order-placed or payment-received confirmation emails.
- Route tests cover late capture after both actual expiry-service cancellation and buyer cancellation.
  The buyer return still reports cancelled, resume returns 409 and the administrator sees needsRefund=true and refund_due.
  Payment amount and provider payment id are retained, while stock, accounting and invoice state remain safe.
- Lock-controlled duplicate submissions of one cart produce one pending order and one empty-cart conflict, with one gateway order, stock 3 and coupon use 1.
  A later repeated submission also fails without another gateway order.
- Existing last-unit and last-coupon races, the three-pending-order cap, changed totals, stale stock, quantity rules and address ownership checks passed in the same suites.

## Commands

Run checks and launchers sequentially:

```powershell
pnpm lint
pnpm typecheck
$env:TEST_STORAGE_ENDPOINT = 'http://localhost:18333'
$env:MAILPIT_URL = 'http://localhost:18025'
pnpm --filter @ecokart/core test --project=core src/lib/razorpay.test.ts src/modules/checkout/service.test.ts src/modules/orders/fulfilment.test.ts src/modules/invoices/service.test.ts
pnpm --filter @ecokart/web test src/app/api/checkout/route.test.ts src/app/api/account/orders/route.test.ts src/app/api/invoices/route.test.ts src/lib/api-client.test.ts
$env:E2E_CHROME = '1'
pnpm test:e2e:payments --grep=RP06
```

The initial lint pass reported a missing numeric comparator in the new HTTP test.
That test-code issue was corrected and the repeated lint and typecheck passed.

## Final result

Completion was checked at 02:13 IST on 2 December 2026.
Real-server run 0102bdc220c9 passed in desktop, medium and phone Chrome projects.
The gateway's injected HTTP 500 produced EcoKart's 503 recovery response and preserved the cart's items, total and available quantity.
The failed attempt created no gateway order.
Two simultaneous retries returned one 201 and one 409, leaving one cancelled failed-attempt order and one pending order in the buyer's history.
A further empty-cart submission returned 409 without another gateway order.
Cancellation restored available stock, and late capture retained cancellation and refund_due for both buyer and administrator, with no invoice or extra stock change.
The late capture and its replay used the same signed event id.

The lifecycle record confirms status cleaned and cleaned=true for the disposable database, bucket and owned processes.
No new product defect or unexpected test failure was found.
The expiry fixture adjustment improves test isolation without changing the real job clock or expiry rules.
No UI changed; the focused journey verifies HTTP behaviour and makes no new responsive-layout claims.
Prettier and git diff --check passed.
Raw reports and traces remain in ignored test output.

Task 07 is next and remains planned.
Actual provider outages, real late captures and real refunds remain unverified outside this automated phase.
