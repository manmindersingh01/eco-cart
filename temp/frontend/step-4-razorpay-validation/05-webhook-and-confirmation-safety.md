# 05 - Webhook and confirmation safety

Status: complete (automated scope).
Depends on: 01, 02.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect packages/core/src/modules/payments/service.ts, packages/core/src/modules/checkout/service.test.ts and apps/web/src/app/api/checkout/route.test.ts.

## Automated scope

- Send signed stand-in notifications and redeliver them through the real EcoKart webhook route.
- Use the existing stand-in to send a duplicate event id and distinct captured/order-paid events for the same payment.
- Exercise browser-first and webhook-first confirmation and a delayed failed-attempt notification.
- Check missing/forged signatures, malformed bodies, mismatched amount/currency, unknown orders and another buyer's confirmation or resume request.
- Reuse existing route/core tests and add focused coverage for a discovered missing check.

## Acceptance

Signatures are checked before payload trust.
Invalid or unrelated payments cannot confirm or mutate another order.
Repeated and reordered valid confirmations preserve one capture, one reservation and one accounting/invoice set.
Permissions are enforced on server reads and mutations.
Record the actual safe outcome for each tested invalid request and verify no commerce-state change.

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

Reuse existing sequential replay, retry and ownership checks.
Add concurrent browser/capture/order-paid confirmation to the service suite and verify exact accounting, stock, invoices, emails and stored event counts.
Add a table of malformed or unrelated signed requests to the actual webhook route tests, with before/after commerce snapshots.
Add a real-server HTTP journey for browser-first, webhook-first and concurrent confirmation, including cross-buyer refusal and delayed failure delivery.
Run lint, typecheck, focused core/route tests and that isolated HTTP journey, then record evidence and push.
No UI, payment business rule, schema or production service change is planned.

## Execution - 2 December 2026

Branch: codex/step-4-razorpay-validation.
Base candidate: 8399e2e.
Mode: controlled stand-in with disposable databases/buckets, real EcoKart route handlers and a real-server HTTP journey.
The test additions and final evidence are committed together; use git log to identify their commit.
No production code, UI, schema, permissions or payment rules changed.

| Check | Result |
| --- | --- |
| pnpm lint | Exit 0 |
| pnpm typecheck | Exit 0; core, web and worker passed |
| Web route/API-client suites | Exit 0; 4 files, 44 tests passed |
| Core Razorpay, checkout and invoice suites | Exit 0; 3 files, 53 tests passed |
| Focused real-server HTTP journey | Exit 0; 3 projects passed in 2.0 minutes |

The concurrent service case submits a browser return, two deliveries sharing one capture event id and a distinct order.paid event together.
It verifies one captured payment, one sale/commission pair, one invoice, one paid event, the expected two email templates and stock 4 from an initial 5.
Exactly two signed, processed webhook event records remain for the two distinct event ids.
Existing sequential and delayed-failure tests remain in the passing suite.

## Invalid-request outcomes

Each row uses a fresh pending order and compares complete order, line, payment, stock, ledger, invoice and buyer-email records before and after the request.
Those commerce snapshots are unchanged in every case.
Payment-event records and amount-mismatch review flags are checked separately because they are intentional evidence of rejected signed events.

| Input | Observed result | Event record |
| --- | --- | --- |
| Missing signature with malformed JSON | 400; signature is not valid | None |
| Forged signature with malformed JSON | 400; signature is not valid | None |
| Signed malformed JSON | 400; body is not JSON | None |
| Signed invalid event shape | 400; body is not a Razorpay event | None |
| Missing event id | 400; webhook has no event id | None |
| Signed unreadable payment | 200; unreadable | One processed event with a review error |
| Signed unknown gateway order | 200; unknown_order | One processed event with a review error |
| Signed wrong amount | 200; amount_mismatch | One processed event and one order review flag |
| Signed wrong currency | 200; amount_mismatch | One processed event and one order review flag |
| Another buyer confirms an owned payment with a valid signature | 404 | Both buyers' commerce snapshots unchanged |
| Valid checkout signature with a payment belonging to a different gateway order | 400; payment is for a different order | Both buyers' commerce snapshots unchanged |

Existing resume tests also verify another buyer gets 404, a visitor gets 401 and a seller acting outside the buyer area gets 403.
HTTP 200 for a signed problem event acknowledges receipt; it does not mean the order was confirmed.
The signed bad events retain review evidence without creating a sale, invoice, notification or stock change.

## Commands

Run sequentially with the local service ports used on this machine:

```powershell
pnpm lint
pnpm typecheck
$env:TEST_STORAGE_ENDPOINT = 'http://localhost:18333'
$env:MAILPIT_URL = 'http://localhost:18025'
pnpm --filter @ecokart/web test src/app/api/checkout/route.test.ts src/app/api/account/orders/route.test.ts src/app/api/invoices/route.test.ts src/lib/api-client.test.ts
pnpm --filter @ecokart/core test --project=core src/lib/razorpay.test.ts src/modules/checkout/service.test.ts src/modules/invoices/service.test.ts
$env:E2E_CHROME = '1'
pnpm test:e2e:payments --grep=RP05
```

The first lint pass caught an unnecessary type assertion in the new service test.
It was removed and lint passed on the repeated check.

## Final result

Completion was checked at 02:03 IST on 2 December 2026.
Real-server run d57fb460caac passed in the desktop, medium and phone Chrome projects.
Each project exercised browser-first, webhook-first and concurrent confirmation against fresh orders, including duplicate capture ids, distinct order.paid events, cross-buyer refusal and delayed failure delivery.
Every order ended confirmed and paid with one invoice, and resume was then refused with 409.
The initial rejected requests left it pending with no invoice.
The lifecycle record confirms status cleaned and cleaned=true for the disposable database, bucket and owned processes.

No new product defect or unexpected test failure was found.
No UI changed, so the focused journey asserts HTTP behaviour and does not add new responsive-layout claims.
Existing task 02-04 UI evidence remains recorded separately.
Prettier and git diff --check passed.
Raw reports and traces remain in ignored test output; no credentials or raw provider payloads are committed as evidence.

Task 06 is next and remains planned.
Actual provider delivery, dashboard redelivery and live bank responses remain unverified outside this automated phase.
