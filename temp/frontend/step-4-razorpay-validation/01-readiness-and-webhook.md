# 01 - Test account and webhook readiness

Status: complete (automated scope revised 1 December 2026).
Depends on: None.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect apps/web/src/lib/razorpay.ts, apps/web/src/app/api/webhooks/razorpay/route.ts and packages/core/src/lib/razorpay.ts.

## Automated scope

- Confirm Test Mode key and webhook secret presence, provider API endpoint and healthy local services without printing secrets.
- Start the tunnel command and verify its current HTTPS endpoint rejects unsigned and forged traffic with EcoKart JSON.
- Prepare approved products and sellers with enough stock, buyer accounts and addresses, and baseline order/stock records.
- Run controlled signature and payment regressions and the optional read-only provider credential check.

## Acceptance

The app starts with the intended test configuration.
The current tunnel reaches the webhook route.
Unsigned traffic is rejected.
Controlled signature checks pass and the optional provider check authenticates Test Mode API credentials without creating a payment.
The normal basic flow and the worker are ready for task 02.

## Evidence to record

Record the candidate/fix commit, mode (controlled stand-in; label read-only real-provider probes separately), commands, exit codes, redacted references, automated browser results where applicable and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its automated acceptance checks pass.

## Execution - 1 December 2026

Branch: codex/step-4-razorpay-validation.
Base candidate: 6b9e078.
Readiness command and evidence are committed together; use git log on this branch for the resulting commit.

Added pnpm razorpay:readiness for repeatable configuration, health and signature rejection checks, with optional public tunnel and read-only provider authentication checks.
No payment business rules, schema or backend behaviour changed.

| Check | Result |
| --- | --- |
| Local services | PostgreSQL, Mailpit and storage healthy via docker compose ps, exit 0 |
| Configuration | All three values present, Test Mode key prefix, official API endpoint; no secrets printed |
| Actual API authentication | Read-only provider orders request accepted, no order or payment created |
| App health | GET /api/health returned 200 with status ok and database ok |
| Local webhook | Missing and forged signatures, with malformed JSON bodies, both returned 400 and the signature validation error as JSON |
| Tunnel | pnpm webhook:local started zrok; the HTTPS endpoint returned the same JSON 400 for both signature probes |
| Worker | Started successfully and registered its jobs; normal API walkthrough results recorded below |
| Controlled payment tests | 2 files, 27 tests passed, exit 0 |
| Lint | pnpm lint, exit 0 |
| Types | pnpm typecheck, exit 0 |

At approximately 01:42 IST, the current share was https://6f2gc9d0sjaa.shares.zrok.io/api/webhooks/razorpay.
It lasts only while this tunnel is running.
The previously registered dashboard URL has not been inspected or updated.

Commands:

```powershell
pnpm razorpay:readiness --provider --webhook-url https://6f2gc9d0sjaa.shares.zrok.io/api/webhooks/razorpay
# Exit 0: seven PASS checks; dashboard and real delivery explicitly PENDING.
$env:TEST_STORAGE_ENDPOINT = 'http://localhost:18333'
$env:MAILPIT_URL = 'http://localhost:18025'
pnpm --filter @ecokart/core test --project=core src/lib/razorpay.test.ts src/modules/checkout/service.test.ts
# Exit 0: Test Files 2 passed (2); Tests 27 passed (27).
pnpm lint
# Exit 0.
pnpm typecheck
# Exit 0: core, web and worker completed.
```

Initial sandboxed HTTP and database connections were blocked with EACCES.
The same checks passed after rerunning with network access.
A pnpm dev attempt returned EADDRINUSE for port 3210 because the web app was already running.
The existing app passed the health probe and the missing worker was started separately.
Windows Computer Use stopped because it could not reliably determine the current browser URL; no dashboard inspection or screenshot was obtained.

## Outside automated scope

Dashboard URL, enabled status, selected events, capture settings and account payment methods were not inspected.
Actual provider delivery and agreement between provider and local webhook secrets remain unverified.
No actual hosted payment was attempted.
These limits do not block this automated phase under the user's revised scope.

## Normal flow and task 02 baseline

pnpm demo:flow with MAILPIT_URL=http://localhost:18025 exited 0: 23 passed, 0 failed, 2 skipped.
The skips were the disabled assistant and real online payment, which this script deliberately does not attempt.
The normal HTTP flow verified seller onboarding, document review, media processing, listing approval, buyer sign-in, saved address, minimum quantity, cash-on-delivery checkout, dispatch, delivery, invoice PDF, reviews, returns, refund recording and ledger reconciliation.
The settlement and refund references in this local demonstration are synthetic.
No actual provider refund or bank transfer occurred.

Identifiable local run: dac7ca.
Use the buyer demo-buyer-dac7ca@example.test and seller demo-seller-dac7ca@ecokart.test with fresh codes from Mailpit.
No code or session token is recorded here.
The approved product is /products/steel-lunch-box-ekdemoloqtd-5f1ff0, owned by the approved demo seller, with two processed photos and a processed video.
After the walkthrough, a read-only baseline query recorded:

| Record | Observed baseline |
| --- | --- |
| SKU LB-dac7ca-750 | Stock 39; price 64900 paise; minimum purchase 2 |
| SKU LB-dac7ca-1000 | Stock 25; price 74900 paise |
| Order ending 000004 | Completed COD; total 129800 paise; payment partially refunded; one invoice; buyer has one saved address |
| Order ending 000005 | Confirmed COD; total 24800 paise; payment created; one invoice; dual-role seller has one saved address |

Task 02 must create a fresh online order and record its before-and-after stock and payment values.
These baseline orders are cash on delivery and are not evidence of Razorpay payment success.
The first read-only order query used a nonexistent buyer_id column and failed; the corrected user_id query exited 0 and produced the baseline above.
Syntax checking, git diff --check and Prettier checks on all changed files also passed, exit 0.
No UI changed.
Subsequent tasks automate EcoKart UI checks with a simulated checkout; real hosted checkout is outside this phase.

## Automated coverage boundary

Provider-hosted checkout, real bank responses, dashboard settings and actual provider delivery are not verified by this task.
Use isolated test resources and startFakeRazorpay for payment mutations.
Browser checks simulate the provider callbacks and exercise EcoKart controls, not the real provider iframe.
See the shared README for the limits of this phase.

## Scope revision - 1 December 2026

The user requested automatically executable checks only across all step 4 tasks.
Task 01 is complete under that revised scope using the passing evidence in commit 1244477.
Task 02 uses the isolated stand-in and does not depend on an actual provider delivery.
