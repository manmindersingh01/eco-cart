# 04 - Dismissal, Pay now and uncertain confirmation

Status: complete (automated scope).
Depends on: 02.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect apps/web/src/components/buyer/order-actions.tsx, apps/web/src/components/buyer/checkout-manager.tsx and apps/web/src/lib/razorpay-checkout.ts.

## Automated scope

- Simulate the checkout dismiss callback without paying, refresh the buyer order and use Pay now.
- Verify the same gateway order id and amount are resumed while the order remains eligible.
- Reproduce an unavailable checkout script and a lost browser confirmation through controlled browser/network checks.
- Let a valid signed stand-in webhook confirm an already-paid order after browser confirmation fails. Refresh to recover the confirmed state.
- Check Pay now after payment, cancellation and expiry through existing services and API checks.

## Acceptance

Simulated checkout dismissal preserves a recoverable pending order.
Pay now resumes the original payment.
Uncertain confirmation explains the current state and permits refresh.
A captured payment is reconciled once even if the browser return fails.
Final or expired orders refuse an inappropriate resume.
Keyboard focus and controls remain usable after dismissal and errors.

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

Add a browser recovery journey that dismisses checkout without paying, reloads the pending order, retries an unavailable checkout bundle and loses browser confirmation after stand-in capture.
Deliver a signed stand-in webhook, replay it and reload to verify confirmed state and one invoice.
Check keyboard recovery, light/dark mode, accessibility and overflow at the three agreed Chrome sizes.
Extend the actual resume route tests for ownership and for paid, cancelled and job-expired orders, including unchanged stock, payment and order records on refusal.
Run relevant service/route tests, lint, typecheck and the complete focused payment browser suite before completion.

The unavailable bundle is simulated as JavaScript that loads without exporting the Razorpay constructor.
The lost browser confirmation is an injected HTTP 503 before the request reaches EcoKart; the signed webhook remains the real confirmation path.
A per-test allowance consumes only the expected console error for that path and status; unexpected errors remain failures.
The initial browser reproduction showed that Pay now retained the old payment=closed address after a later uncertain attempt, leaving a stale closed-before-paying message above the current error.
Update Pay now to use the same outcome-to-message mapping as initial checkout, so each retry replaces that stale message.
The server's order state remains authoritative; no backend payment, stock, accounting or business rule changes.

## Execution - 1 December 2026

Branch: codex/step-4-razorpay-validation.
Base candidate: efd4a60.
Mode: isolated stand-in provider with real EcoKart routes, database and worker.
Implementation and final evidence are committed together; use git log to identify their commit.

| Check | Result |
| --- | --- |
| pnpm lint | Exit 0 after correcting the new test code |
| pnpm typecheck | Exit 0; core, web and worker passed |
| Web checkout, account-order and invoice route suites | Exit 0; 3 files, 28 tests passed |
| Repeated web route suites plus API-client tests after the UI fix | Exit 0; 4 files, 34 tests passed |
| Core Razorpay, checkout and invoice suites | Exit 0; 3 files, 52 tests passed |
| Repeated Chrome payment journeys after the fixes | Exit 0; all 9 tests passed in 4.7 minutes at the three agreed sizes |

The resume route returns the original gateway order and amount on repeated reads without reserving stock again or creating another gateway order.
Another buyer gets 404, a visitor gets 401 and a seller acting outside the buyer area gets 403.
Paid orders, buyer-cancelled orders and orders cancelled by the expiry job get 409.
Those refused reads preserve the complete order, payment and stock records and create no gateway order.
Expiry coverage uses the real expiry service on a deliberately aged isolated fixture; it does not claim an unprocessed pending order has already been cancelled.

The first lint run found conditional assertions in the new parameterised test and an empty fixture binding.
Those test-code issues were corrected and the same lint command passed.
Typecheck passed before and after that correction.

Commands, run sequentially:

```powershell
pnpm lint
pnpm typecheck
$env:TEST_STORAGE_ENDPOINT = 'http://localhost:18333'
$env:MAILPIT_URL = 'http://localhost:18025'
pnpm --filter @ecokart/web test src/app/api/checkout/route.test.ts src/app/api/account/orders/route.test.ts src/app/api/invoices/route.test.ts
pnpm --filter @ecokart/web test src/app/api/checkout/route.test.ts src/app/api/account/orders/route.test.ts src/app/api/invoices/route.test.ts src/lib/api-client.test.ts
pnpm --filter @ecokart/core test --project=core src/lib/razorpay.test.ts src/modules/checkout/service.test.ts src/modules/invoices/service.test.ts
$env:E2E_CHROME = '1'
pnpm test:e2e:payments
```

## Browser reproduction and fixes

Initial run a25ee86d2856 exited 1: 8 browser tests passed and the desktop success regression hit ECONNRESET while posting a webhook.
The run cleaned its disposable database, bucket and owned processes.
Webhook requests now allow at most two connection-reset retries using the same signed body and event id.
HTTP errors are not retried, and no checkout or other non-idempotent write gets that setting.
A first delivery may answer replay if the original delivery committed before the connection reset; tests still assert the persisted order/invoice state and the explicit subsequent replay.

Task 04's initial browser checks passed, but visual inspection of confirmation-unchecked-light.png showed an old closed-before-paying notice above the current uncertainty message after Pay now.
OrderActions refreshed the old payment=closed address after retry instead of replacing its message marker.
Pay now and initial checkout now share paymentNote, and Pay now replaces the marker with the latest closed, unavailable, unchecked or checked outcome.
The regression checks payment=unavailable and payment=unchecked, the current not-confirmed message and absence of the stale closure text.
This corrects the buyer's explanation without changing confirmation, permissions, expiry, stock or accounting.
The full nine-case Chrome suite passed against this fix.

## Final result

Run f7ddca67902c passed in Chrome at 1440 x 900, 768 x 1024 and 390 x 844; completion was checked at 12:03 IST on 1 December 2026.
Its lifecycle record confirms status cleaned and cleaned=true for the disposable database, bucket and owned processes.
Each task 04 order remained pending after dismissal, refresh, an unavailable checkout bundle and the injected browser-confirmation failure.
The two successful window openings used the same gateway order and amount; the unavailable bundle did not open a window or create a stand-in payment attempt.
After stand-in capture, EcoKart still had no invoice until the signed webhook confirmed it.
That delivery confirmed the order, its replay returned replay and the refreshed order showed Paid online with one invoice and no Pay now control.
The stale closure message was absent after the unavailable and uncertain attempts.
Keyboard activation, enabled controls after errors, accessibility, light/dark mode and horizontal overflow checks passed.
Recovery screenshots were visually inspected at all three sizes.
The existing success and decline/retry journeys passed in the same run.
Prettier and git diff --check passed.

Task 05 is next and remains planned.
Real provider-hosted dismissal, actual provider delivery and real payment instruments remain outside this automated phase.
