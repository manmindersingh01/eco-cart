# Local browser tests

Run commands from the repository root.
These tests use a separate Next.js development server, the real worker, and disposable test databases and storage buckets.
They do not exercise live payment or AI providers, and they do not reset development data.

## Prerequisites

Use the repository's pnpm-managed Node runtime.
Docker Desktop must be running, and ffmpeg with libx264 plus ffprobe must be on PATH or configured through `FFMPEG_PATH` and `FFPROBE_PATH`.

```powershell
pnpm install --frozen-lockfile
pnpm db:up
docker compose ps
ffmpeg -encoders
ffprobe -version
pnpm --filter @ecokart/web exec playwright install chromium firefox webkit
```

Browser CI runs Chromium only, as agreed on 24 November 2026.
Pull requests run the smoke tests, and every push to main runs every spec on `chromium-desktop` and `chromium-phone`.
It installs Chromium and its Linux system dependencies with `playwright install --with-deps chromium`.
Dependency/browser downloads require network access.
No development `.env` file or real provider account is needed by the test launcher.
The local services use the same example credentials as the existing test helpers.
To change service ports, set `TEST_DATABASE_SERVER_URL`, `TEST_STORAGE_ENDPOINT` and `MAILPIT_URL` before starting the launcher.
Only loopback database/storage targets are accepted.

## Commands

```powershell
pnpm test:e2e:smoke
pnpm test:e2e
pnpm test:e2e:demo
pnpm test:e2e:payments
pnpm test:e2e:verify-harness
pnpm test:e2e:report
```

The smoke command runs Chromium desktop and phone projects.
The full command runs Chromium, Firefox and WebKit at 1440 by 900 and 390 by 844 CSS pixels.
Run `pnpm check` and browser/demo launchers sequentially in the same checkout.
Next.js regenerates route type files while serving pages; a concurrent typecheck can read an incomplete generated file.

`pnpm test:e2e:demo` runs the API walk-through with its own database, bucket, web server and worker, using the same ownership checks and cleanup as browser runs.
It also seeds example products because the combined seller/buyer story purchases another seller's product.
The demo now exercises applying to sell and combined-account shopping rather than skipping them.
The demo starts its Razorpay stand-in on loopback and verifies payment confirmation, stock and ledger effects after a webhook replay.
The isolated demo also verifies the seller operations grid, email-approved payment settings, and a scheduled payout with a held return.
For that last step it ages only its own delivered test parcels and brings the preparation cutoff forward in the disposable database.
The real worker prepares the batch, and the admin API records a simulated external transfer reference.
The only allowed skip is the shopping assistant when AI is disabled.
The redacted command summary belongs in task evidence, while raw local output is saved in that run's `demo.txt` and remains ignored.

`pnpm test:e2e:payments` enables the isolated stand-in for `razorpay-payment.spec.ts`.
The browser worker starts `startFakeRazorpay` using the launcher's loopback address and generated test secrets.
Only the external checkout script is simulated; EcoKart checkout, confirmation, webhook, order and invoice endpoints run normally against the disposable database and real worker.
The success journey checks the amount passed to checkout, keyboard activation, two sellers, callback confirmation, signed notification replay, private PDF downloads and seller/admin visibility.
The decline journey sends a signed failed-attempt notification, simulates closing the provider window and checks EcoKart's pending order and Pay now recovery.
Its successful retry reuses the same gateway order and amount, reserves no extra stock and creates one invoice.
The recovery journey dismisses checkout without paying, reloads, encounters a bundle without the checkout constructor and retries after that bundle becomes available.
It then injects a 503 for browser confirmation, checks the pending recovery message, delivers a signed stand-in capture and reloads the confirmed order.
Only that test's explicitly expected HTTP error is allowed in console monitoring; other console errors remain failures.
The RP05 HTTP journey checks browser-first, webhook-first and simultaneous confirmation through the real server, plus cross-buyer refusal, signature-before-JSON rejection and delayed failure delivery.
Run only that API-focused journey with `pnpm test:e2e:payments --grep=RP05`.
It does not make new responsive UI claims; the existing payment journeys cover the UI.
The RP06 HTTP journey injects a real stand-in gateway error, checks the restored cart, submits checkout twice and verifies that late capture after cancellation remains refund due to the administrator.
Run it with `pnpm test:e2e:payments --grep=RP06`.
Set `E2E_CHROME=1` to run installed Chrome at desktop, medium and phone sizes.
The payment file is skipped by ordinary browser runs, which keep online payment disabled.
This proves EcoKart's integration around the provider callbacks, not the actual Razorpay iframe, bank response or dashboard delivery.
WebKit is automated engine coverage, not proof of actual Safari on Apple hardware.
Phone projects exercise responsive widths without claiming physical-device emulation.

Select projects or tests by forwarding Playwright arguments:

```powershell
pnpm test:e2e -- --project=firefox-phone --grep=P04
pnpm --filter @ecokart/web exec playwright test --list
```

The second command only lists tests; actual execution must go through the launcher.
To test an installed Google Chrome, set `$env:E2E_CHROME = '1'`, run `pnpm test:e2e`, then remove that environment override.
This selects `chrome-desktop` (1440 x 900), `chrome-medium` (768 x 1024) and `chrome-phone` (390 x 844) instead of the bundled-engine projects.
As agreed on 24 November 2026, frontend task verification uses one browser at these three sizes and focused journey, permission and error checks.
The broader browser projects remain available for investigating a specific problem; they are not a task completion requirement.

For seller order tasks 01 and 02:

```powershell
$env:E2E_CHROME = '1'
pnpm test:e2e -- --project=chrome-desktop --project=chrome-medium --project=chrome-phone seller-orders.spec.ts
Remove-Item Env:E2E_CHROME
```

For administrator order tasks 03 and 04, use the same three Chrome sizes with `admin-orders.spec.ts` instead of `seller-orders.spec.ts`.
Its focused journey creates a cash-on-delivery order and parcel through the real services, then checks administrator filters, pagination, Back navigation, original order data, invoice access and role restrictions.
It also checks keyboard filtering, light/dark accessibility and horizontal overflow.
Task 04 adds cancellation and stale-tab recovery, exact refund recording, delivery overrides, and invoice request failure and queue acceptance.
Task 05 extends AO01 with the buyer return form after delivery, required Other details, server quantity rejection with preserved values, a real direct photo upload processed by the worker and successful return submission.
Task 06 extends that journey with buyer return tracking, private photo access, approval notes, a recorded bank refund and refusal of another buyer.
BR01 checks empty states, a seeded 21-row return list, cursor navigation, Back links and invalid URLs.
Task 07 extends AO01 with seller return filters, pagination, list/API agreement, dual-role access, another seller's refusal, private seller photo links and read-only controls.
Task 08 adds administrator ordering and pagination, private photos, confirmed approval with and without a note, rejection validation, and stale-tab recovery.
Task 09 uses `return-refunds.spec.ts` at the same three Chrome sizes for exact refund money, maximum values, method-specific references, stale-state recovery and seller ledger reversals.
Its approved fixtures use the existing payment confirmation, dispatch, delivery and return services; no live provider is called.
Task 10 uses `seller-earnings.spec.ts` at the same three Chrome sizes for balance signs and grouping, ledger pagination, masked read-only bank details, seller isolation and refresh after a real administrator adjustment.
Task 11 uses `seller-documents.spec.ts` for date errors, status retry, polling cleanup, a real worker-built CSV, private downloads, invoice readiness and seller isolation.
Its fixtures include an unrendered invoice and processing/failed statement records for deterministic unavailable states.
The refund fixture seeds a captured payment through the existing confirmation service; it never contacts a live payment provider.

`test:e2e:verify-harness` runs ownership/provider-isolation unit tests plus three deliberate failure probes.
Setup failure, interruption after startup and a failed browser assertion must each produce the expected non-zero child result, clean up their resources, and preserve unrelated disposable sentinel data.
The assertion probe must also create an HTML report, JUnit report, screenshot and trace.
The verification command itself exits zero only if those assertions pass.
Expected failure probes are excluded from ordinary browser discovery.

## Isolation and cleanup

Each invocation creates an `ecokart_test_e2e_<run-id>` database and matching `ecokart-test-e2e-<run-id>` bucket, with the worktree suffix when present.
The launcher tries loopback port 3211, then selects an available port if Windows or another process prevents binding.
Authentication, storage CORS and Playwright receive that same origin.
Fixture administration uses existing services and Better Auth; browser sign-in reads delivered OTP messages from Mailpit.
Mailpit messages are matched by recipient and request time and are not globally cleared.

The web process uses `ecokart_web`; the worker uses `ecokart_worker`.
Only setup and cleanup use owner connections.
AI and online payment are disabled explicitly for these foundation tests.
Future provider-specific journeys must start the existing deterministic local HTTP stand-ins.
Production configuration checks stay unchanged; `pnpm check` separately verifies the production build.

The dedicated `.next-e2e` directory prevents the test server from sharing the developer's `.next` cache.
Only one launcher may run in one checkout because that output directory is shared.
Different worktrees can run independently.
A second launcher fails before allocating resources if `.e2e/launcher.lock` is held.
Normal failure and Ctrl+C stop owned child processes and remove the run's database/bucket.
Shared Docker services remain running.

After a forced OS/process termination, inspect `apps/web/.e2e/launcher.lock` and its PID first.
If that PID is still running, let it finish or stop that owned launcher normally.
Only after confirming the launcher is gone, remove that exact lock file and inspect the last run's lifecycle record for resources that need cleanup.
Never delete a database or bucket merely because its name resembles a test resource.

## Evidence and diagnostics

Artifacts are under `apps/web/.e2e/runs/<run-id>/`.
`lifecycle.json` records resource names, owned child PIDs, final status and whether cleanup succeeded, without credentials.
`playwright-report/index.html` is the HTML result and `test-results/junit.xml` is the machine-readable report.
Failure folders include screenshots, context and `trace.zip`.
Setup failures before browsers start have lifecycle state and launcher diagnostics, without a browser HTML report.
Successful upload tests also save a full-page product-editor screenshot.
The report command opens the most recent run, including a deliberate failure probe if that ran last.

To inspect a specific trace:

```powershell
pnpm --filter @ecokart/web exec playwright show-trace '<absolute-path-to-trace.zip>'
```

Reports and traces may include test OTPs, session cookies or signed test links.
They are ignored by Git; do not copy raw artifacts into committed documentation or share them publicly.
CI retains browser evidence for seven days under the repository's artifact access controls.
Commit only redacted results and reproducible command summaries.

## Coverage boundary

The foundation covers the public shell, signed-out redirects, real buyer/admin/seller OTP sign-in, buyer role refusal, administrator settings reads after reload, and a direct browser-to-storage photo upload processed by the worker.
Seller onboarding adds application correction/resubmission, administrator requests, real PDF/PNG worker processing, review/replacement, approval/cancellation blockers and combined-role suspension/ownership checks.
Each separate browser identity receives its own synthetic test address for authentication limits; the production limits remain enabled.
It also checks accessibility, keyboard focus, document overflow, browser exceptions and unexpected failed requests.
The administrator test checks existing settings persistence through reads and refresh; it does not change a setting.
Later task files add the remaining commerce and portal journeys.
Real Safari, screen-reader behaviour and actual browser 200 percent zoom remain release checks; viewport tests do not prove those checks.
