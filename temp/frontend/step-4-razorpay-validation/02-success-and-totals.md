# 02 - Successful payment and exact totals

Status: complete (automated scope).
Depends on: 01.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect apps/web/src/components/buyer/checkout-manager.tsx, apps/web/src/lib/razorpay-checkout.ts, packages/core/src/modules/checkout/service.ts and packages/core/src/modules/payments/service.ts.

## Automated scope

- Run the isolated API walkthrough with approved products, buyer addresses, the real worker and stand-in Razorpay.
- Exercise EcoKart checkout callbacks with an automated simulated provider script.
- Create a controlled online order with a coupon, delivery charge and two sellers using existing service fixtures. Compare integer-paise subtotal, discount, delivery, tax and final total.
- Include a two-seller basket in the focused validation to check order-line allocation and invoices.
- Observe buyer confirmation and signed stand-in webhook arrival. Follow buyer order details, seller visibility, administrator status and worker invoice generation.
- Check stale price/stock and another buyer's address through the existing API regression tests.

## Acceptance

The stand-in gateway order and EcoKart checkout callback amount equal the server-computed total.
The confirmed order snapshots preserve price, tax and discount values.
Payment capture produces one sale and commission set, one invoice per seller and the expected notification jobs.
The stock reservation occurs once.
Each seller sees their own lines and invoice.
The buyer can download the resulting invoice.

## Evidence to record

Record the candidate/fix commit, mode (controlled stand-in; label read-only real-provider probes separately), commands, exit codes, redacted references, automated browser results where applicable and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its automated acceptance checks pass.

## Automated coverage boundary

Provider-hosted checkout, real bank responses, dashboard settings and actual provider delivery are not verified by this task.
Use isolated test resources and startFakeRazorpay for payment mutations.
Browser checks simulate the provider callbacks and exercise EcoKart controls, not the real provider iframe.
See the shared README for the limits of this phase.

## Execution - 1 December 2026

Branch: codex/step-4-razorpay-validation.
Scope revision candidate: 3b91715.
No payment business rules, schema or backend behaviour changed.

Added a combined online-payment regression for two sellers, a 10 percent coupon, a delivery charge, exact GST, capture and repeated confirmation.
The order subtotal is 50000 paise, discount 5000, delivery 4900 and final amount 49900.
Discount shares are 3333 and 1667 paise.
Taxable values and GST are 25424 + 4576 and 12712 + 2288 paise.
The test checks one stock reservation per variant, one coupon use, four sale/commission ledger entries, two invoices and the expected buyer email templates.

Added pnpm test:e2e:payments and a focused browser journey using a simulated checkout script with startFakeRazorpay.
The launcher uses disposable resources and generated stand-in secrets without changing developer credentials.
Automated browser verification passed at all three agreed sizes.

| Command | Result |
| --- | --- |
| pnpm test:e2e:demo | Exit 0; 24 passed, 0 failed, 1 expected disabled-AI skip |
| pnpm --filter @ecokart/core test --project=core src/lib/razorpay.test.ts src/modules/checkout/service.test.ts src/modules/invoices/service.test.ts | Exit 0; 3 files, 52 tests passed |
| pnpm lint | Exit 0 |
| pnpm typecheck | Exit 0; core, web and worker passed |
| pnpm --filter @ecokart/web test src/app/api/checkout/route.test.ts src/app/api/invoices/route.test.ts | Exit 0; 2 files, 20 route tests passed |
| pnpm --filter @ecokart/web test:harness | Exit 0; 4 isolation tests passed |

The isolated API run ed7e913bf87e completed with lifecycle status cleaned and cleaned=true.
Its payment order ending 000003 was confirmed and paid, resumed the same gateway order before capture, refused another buyer and refused resume after payment.
Signed webhook replay returned replay, a forged signature returned 400, stock changed from 38 to 36 once and the order had one sale ledger entry.
The actual provider, hosted UI and dashboard were not contacted for these payment mutations.

## Browser reproduction and helper fixes

The first automated Chrome run ace207372d57 exited 1 with all three projects failing.
Desktop's accessibility scan ran during a colour transition after switching to dark mode.
Medium and phone reached the confirmed order but the shared heading selector also matched a hidden checkout page retained by Next.js.
The shared helper now selects an accessible level-one heading and polls the accessibility scan until the theme settles.
No accessibility rule was disabled and no payment UI was changed.
The failed run cleaned its database, bucket and owned processes.
The same command passed after those helper fixes:

```powershell
$env:TEST_STORAGE_ENDPOINT = 'http://localhost:18333'
$env:MAILPIT_URL = 'http://localhost:18025'
$env:E2E_CHROME = '1'
pnpm test:e2e:payments
```

The repeated run 6e9db2ae5f78 uses Chrome at 1440 x 900, 768 x 1024 and 390 x 844.
It checks light/dark checkout and confirmation, horizontal overflow, accessibility, keyboard activation, exact callback amount, real application confirmation and signed webhook replay.
It also checks worker-generated PDFs, one seller's lines and invoice at a time, refusal of the other seller's PDF and administrator visibility of both lines.
Raw screenshots, traces and reports remain in the ignored apps/web/.e2e/runs folders.

## Final result and handoff

At approximately 02:02 IST on 1 December 2026, run 6e9db2ae5f78 exited 0: 3 Chrome projects passed in 2.5 minutes.
The lifecycle record confirms cleaned=true and status cleaned.
The recorded checkout and confirmation screenshots were visually inspected at desktop, medium and phone sizes, with no horizontal overflow or visible checkout defect.
Lint, typecheck, payment/invoice services, HTTP routes and the harness checks passed as recorded above.
Prettier and git diff --check also passed.
The final implementation and evidence are committed together on codex/step-4-razorpay-validation.
Use git log to identify the commit containing this result.

Task 03 is next and remains planned.
Reuse the isolated payment browser launcher and startFakeRazorpay for failed-attempt and retry coverage.
Do not use developer provider credentials for payment mutations.
Real provider checkout, dashboard delivery and refunds remain outside this automated phase.
