# Local Razorpay testing on Windows

Run these commands from C:\Code\eco-cart in PowerShell.
Use Razorpay Test Mode and test API keys for this process.
The current local setup uses PostgreSQL 15434, Mailpit 18025 and object storage 18333.

## One-time configuration

The three values below belong in apps/web/.env.
Your existing webhook secret has already been generated there.
Copy its value into the Razorpay webhook's Secret field when registering the endpoint.

```env
RAZORPAY_KEY_ID=rzp_test_...
RAZORPAY_KEY_SECRET=...
RAZORPAY_WEBHOOK_SECRET=...
```

Keep RAZORPAY_API_URL empty for the real Razorpay test API.
Restart the app after editing the environment file.

The account activation token is stored privately at $env:USERPROFILE\.config\zrok\account-token.txt.
This machine's zrok environment is already enabled.
If enabling a new machine, run the following with the installed zrok client.

```powershell
$zrokClient = "$env:TEMP\ecokart-zrok\zrok2.exe"
$accountToken = (Get-Content "$env:USERPROFILE\.config\zrok\account-token.txt" -Raw).Trim()
& $zrokClient enable $accountToken --headless
Remove-Variable accountToken
```

The downloaded client currently lives in temporary storage.
If that folder is cleaned, install zrok2 again and set its full path before running the tunnel command.

```powershell
$env:ZROK_BIN = 'C:\path\to\zrok2.exe'
```

## Start the app

Start Docker Desktop.
In terminal 1, start the services, web app and worker.

```powershell
cd C:\Code\eco-cart
$env:STORAGE_PORT = '18333'
$env:MAILPIT_PORT = '18025'
$env:STORAGE_ENDPOINT = 'http://localhost:18333'
$env:STORAGE_PUBLIC_URL = 'http://localhost:18333/ecokart'
$env:MAILPIT_URL = 'http://localhost:18025'
pnpm db:up
pnpm dev
```

Keep this terminal open.
The app opens at http://localhost:3210.
Local email and SMS codes appear at http://localhost:18025.

## Start the tunnel

In terminal 2, run the following.

```powershell
cd C:\Code\eco-cart
pnpm webhook:local
```

The command checks the running app, starts zrok and prints the full Razorpay webhook URL.
Keep terminal 2 open while testing.
Ctrl+C stops that tunnel.
A new run can produce a new URL, so use the URL printed by the current run.

To check app readiness and the installed client without opening another tunnel, run the following.

```powershell
pnpm webhook:local --check
```

## Automated readiness checks

With the web app running, check configuration, database health and rejection of unsigned and forged webhook requests.
The command reads apps/web/.env and never prints credentials or provider payloads.

```powershell
pnpm razorpay:readiness
pnpm razorpay:readiness --provider --webhook-url https://CURRENT-SHARE.shares.zrok.io/api/webhooks/razorpay
```

Replace CURRENT-SHARE with the current tunnel address.
The optional --provider check reads one order from the official provider API to validate the Test Mode credentials, without creating a payment.
The tunnel check requires HTTP 400 with EcoKart's signature error as JSON, so an HTML warning page cannot pass.
An exit code of 0 means these automated checks passed.
It does not verify dashboard events, capture settings, available account payment methods, or a real signed delivery.
A real delivery from task 02 must still be checked in the dashboard and EcoKart before task 01 is complete.

For controlled payment regressions against disposable test resources on this machine, run the following.

```powershell
$env:TEST_STORAGE_ENDPOINT = 'http://localhost:18333'
$env:MAILPIT_URL = 'http://localhost:18025'
pnpm --filter @ecokart/core test --project=core src/lib/razorpay.test.ts src/modules/checkout/service.test.ts
```

These tests use the stand-in provider and cover signatures, duplicate deliveries, failed attempts, confirmation, expiry, stock and coupon concurrency.
They do not verify the real Razorpay account or hosted checkout.

## Register the URL in Razorpay

1. Sign in to the Razorpay Dashboard and select Test Mode.
2. Open Account & Settings, then Webhooks. Dashboard labels may vary slightly.
3. Choose Add New Webhook for the first setup. For later tunnel URLs, edit the existing webhook.
4. Paste the full URL printed by the command. It ends with /api/webhooks/razorpay.
5. In Secret, paste the value of RAZORPAY_WEBHOOK_SECRET from apps/web/.env.
6. Select payment.captured, order.paid and payment.failed.
7. Set an alert email if required, save the webhook and ensure it is enabled.

Keep the secret and selected events when updating just the URL.
The URL remains usable while this share and the app are running.
A stable address requires a persistent named share configured for your installed zrok version and account.

## Make a test purchase

1. Open http://localhost:3210 and sign in using the code delivered to Mailpit.
2. Choose an approved, in-stock product and meet its minimum quantity.
3. Add a delivery address and select online payment at checkout.
4. Complete the hosted Razorpay checkout using its supported Test Mode payment details.
5. Check that EcoKart shows the order as paid and confirmed.
6. In the Razorpay Dashboard, inspect webhook delivery details and confirm the response is 2xx.
7. Check seller order visibility and invoice readiness. A worker must be running to generate the PDF.

The local account already has example products from the basic-flow test.
Razorpay orders are created by EcoKart during checkout.
After testing, disable the test webhook if you plan to leave the tunnel offline for an extended period.

## If something fails

- App unavailable means terminal 1 stopped or configuration failed. Check its output first.
- An invalid signature response means the request's signature did not validate. For an actual Razorpay delivery, check that the dashboard and app use the same webhook secret.
- A zrok HTML warning page can appear for browser-like requests. Inspect the actual Razorpay delivery response to confirm it reached EcoKart and returned JSON.
- A changed URL requires editing the existing dashboard webhook URL.
- An enable error saying the environment is already enabled means activation is already present. Continue with the tunnel command.
- A missing client means set ZROK_BIN to the installed executable.
- If Razorpay disables the webhook after repeated failures, fix the endpoint and re-enable it in the dashboard.

Setup references

- [Razorpay webhook setup and editing](https://d6xcmfyh68wv8.cloudfront.net/docs/webhooks/setup-edit-payments/)
- [Zrok getting started](https://netfoundry.io/docs/zrok/1.0/getting-started/)

These instructions describe the local testing command requested on 1 December 2026.
