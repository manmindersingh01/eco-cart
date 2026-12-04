# EcoKart client demo: 15-20 minutes

Use this guide to prepare privately, then demonstrate one connected marketplace journey.
The main story is: a seller lists a product, an administrator approves it, a buyer pays, the seller delivers it, and the administrator handles a return.
Complete setup and payment checks before the meeting.
They are not part of the 15-20 minute presentation.

## 1. What is confirmed, and what still needs checking

Repository and local configuration inspection on 4 December 2026 found:

| Item | Finding |
| --- | --- |
| Web app | Configured for `http://localhost:3210` |
| PostgreSQL | Compose default host port is `15434` |
| Mailpit | Running container uses host port `18025`; use `http://localhost:18025` |
| Object storage | Running container uses host port `18333`; use `http://localhost:18333` |
| Razorpay | Test key id, API secret and webhook secret are present in `apps/web/.env` |
| AI | Disabled in both web and worker configuration |
| Running Docker services | User-provided `docker compose ps` showed all three healthy before a subsequent start tried the default ports |
| Actual Razorpay webhook delivery | Not verified during preparation of this guide |

Having environment values does not prove that payment or webhook delivery works.
An order becoming paid also does not prove the webhook worked, because the browser can confirm payment through a separate verified return.
Complete section 4 for that evidence.

This guide uses the working host ports `18025` and `18333`, matching [the local Razorpay guide](docs/local-razorpay.md).
The checked-in Compose defaults and the inspected application `.env` files use ports `8025` and `8333`, so set the terminal overrides below before starting services and the app.
No credentials are included in this document.

## 2. Prerequisites

- Windows PowerShell in `C:\Code\eco-cart`.
- pnpm 12 available; pnpm manages the project's Node runtime.
- Docker Desktop running with its Linux engine ready.
- Existing `packages/core/.env`, `apps/web/.env`, and `apps/worker/.env` kept in place.
- ffmpeg and ffprobe available on PATH, or working `FFMPEG_PATH` and `FFPROBE_PATH` values in the worker environment.
- Chrome, with three separate browser profiles for Administrator, Seller and Buyer.
- A Razorpay account with Test Mode access and a payment method rehearsed successfully on that account.
- Internet access for Razorpay hosted checkout and the webhook tunnel.
- An installed and enabled zrok client for `pnpm webhook:local`.
- One small, clear JPG or PNG of the product, and an optional return photo, stored locally for upload.

Separate profiles matter: tabs in the same browser profile share the same sign-in cookie.
Do not sign in as all three people in ordinary tabs of one profile.
Use the same `http://localhost:3210` address throughout the browser demo.

### Check the environment privately

Do not replace existing `.env` files with the examples.
Check these relationships without sharing the values on screen:

| File | Check |
| --- | --- |
| `packages/core/.env` | Migration database URL points to local PostgreSQL; web and worker passwords match their respective database URLs |
| `apps/web/.env` | Web database user is `ecokart_web`; `BETTER_AUTH_URL` is `http://localhost:3210` |
| `apps/worker/.env` | Worker database user is `ecokart_worker`; local email provider and Mailpit URL are configured |
| Web and worker | `MESSAGE_ENCRYPTION_KEY` matches |
| Core, web and worker | Storage bucket, endpoint and access settings agree |
| `packages/core/.env` | Storage CORS origins include `http://localhost:3210` so browser uploads work |
| `apps/web/.env` | All three `RAZORPAY_*` credentials are set for the same Test Mode setup; `RAZORPAY_API_URL` is absent or blank for the official provider |

Leave AI out of the main script with the current configuration.
If you enable it later, configure web and worker consistently, restart them, and rehearse the AI features separately.
For image and similarity search, allow the worker to finish the product embeddings first.

## 3. Start and prepare the demo environment

Allow at least 45-60 minutes for the first rehearsal.
Use three PowerShell terminals: app, tunnel, and checks.
Stop at a failed command and fix it before moving to the next step.

### Terminal 1: services and application

```powershell
Set-Location C:\Code\eco-cart
docker compose ps
```

If this says it cannot find `dockerDesktopLinuxEngine` or connect to the Docker daemon, open Docker Desktop and wait until its engine is running.
Then repeat the command.
An empty service list with no connection error is fine before the first start.

Set these overrides in the same terminal used for services, seeding and `pnpm dev`.
They preserve the working host ports and point the application at those ports.
Windows refused a bind to default storage port `8333` on this machine, so do not remove the overrides.

```powershell
$env:POSTGRES_PORT = '15434'
$env:MAILPIT_PORT = '18025'
$env:STORAGE_PORT = '18333'
$env:MAILPIT_URL = 'http://localhost:18025'
$env:STORAGE_ENDPOINT = 'http://localhost:18333'
$env:STORAGE_PUBLIC_URL = 'http://localhost:18333/ecokart'
pnpm install --frozen-lockfile
pnpm db:up
docker compose ps
pnpm db:migrate
pnpm db:seed
```

Expected: PostgreSQL, Mailpit and storage are up and healthy, migrations finish without errors, and the seed completes.
The seed fills missing example settings, sellers, categories, brands and products; it does not reset the database or overwrite existing data.
If dependencies are already installed and unchanged, you can omit the install step on demo day.
These overrides last only for this PowerShell session and its child processes.
Repeat them in each new terminal used to start the app or run storage-dependent commands.
For isolated tests in section 8, also set `$env:TEST_STORAGE_ENDPOINT = 'http://localhost:18333'` and `$env:MAILPIT_URL = 'http://localhost:18025'` in the test terminal.
For a permanent local setup, put `POSTGRES_PORT`, `MAILPIT_PORT` and `STORAGE_PORT` in an ignored root `.env` for Compose, and update the matching storage URLs in all three application `.env` files and Mailpit URL in the worker `.env`.
Compose does not read the nested application `.env` files for its host port substitutions.

Create a demo administrator once, if you do not already have one:

```powershell
pnpm admin:create --email demo.admin@ecokart.test --name "Demo Administrator"
```

Check the media tools, then start both app and worker:

```powershell
ffmpeg -version
ffprobe -version
pnpm dev
```

If the media tools are configured by full path in the worker `.env`, check those executables at their configured paths instead.
Keep this terminal running.
Confirm that both the web app and worker start successfully; a working storefront alone does not prove the worker is running.
The worker sends sign-in codes, processes uploads and creates invoice PDFs.

### Browser profiles and accounts

| Profile | Account | Start page |
| --- | --- | --- |
| Administrator | Your existing administrator, or `demo.admin@ecokart.test` | `http://localhost:3210/admin` |
| Seller | Seeded `seller1@ecokart.test` | `http://localhost:3210/seller` |
| Buyer | `demo.buyer@ecokart.test` | `http://localhost:3210/` |

Sign in through `/sign-in` using email codes delivered to `http://localhost:18025`.
A buyer account is created on first sign-in.
Match each code to its recipient and use the newest message.
Never assume a fixed demo code.
Sign the administrator and seller in before the meeting; demonstrate buyer sign-in once if time allows.

### Terminal 3: basic health check

```powershell
Set-Location C:\Code\eco-cart
Invoke-RestMethod http://localhost:3210/api/health
```

Expected: successful response with `database` equal to `ok`.
Also open Mailpit, view a seeded product photo, and download a rehearsal invoice once it is ready.
These check different parts of the setup.

### Prepare the story and backup records

- In `/admin/settings`, review company details, commission, delivery charge, free-delivery threshold and return window.
- Treat seeded values as local examples, not client-approved commercial or tax settings.
- In the seller profile, confirm the business is approved and its invoice details are usable.
- Use the existing approved seller for the timed demo; do not spend the main meeting filling a business registration form.
- Prepare one draft product using the values below, with a photo fully processed and ready.
- Keep a separate approved, in-stock product ready as a fallback.
- Rehearse one complete test purchase, invoice download, dispatch and return before the meeting.
- Keep a paid rehearsal order and a completed return available in case a provider or worker step is slow live.
- Note the live product's opening stock so you can show the effect of a purchase.
- Keep the buyer cart empty before the presentation starts.

Suggested product for `seller1@ecokart.test`:

| Field | Demo value |
| --- | --- |
| Title | `Demo Bamboo Toothbrush Pack - 04 Dec` or another unique session suffix |
| Leaf category | `Personal Care > Oral Care > Bamboo Toothbrushes` from the seed |
| Description | `Pack of four bamboo-handled toothbrushes with soft bristles for everyday use.` |
| Minimum quantity | `1` |
| HSN | Leave blank to inherit the seeded category default |
| Brand | Select a suitable active brand, or leave unset if optional |
| Options | Leave empty for one simple variant |
| SKU | A new unique value, for example `DEMO-BRUSH-04DEC-A` |
| Selling price | `199.00` rupees |
| MRP | `249.00` rupees |
| Stock | `20` |
| Photo | Clear JPG or PNG matching the product |

For the buyer, save a fictional address such as `Asha Demo`, `12 Demo Road`, `Mumbai`, Maharashtra, PIN `400001`, with a valid-format Indian phone number you control for testing.
The final payable amount may include delivery and discounts; use the amount displayed by checkout rather than promising a fixed total.

## 4. Verify Razorpay and the webhook before the client call

A webhook is Razorpay notifying EcoKart's server about a payment, independently of the buyer's browser.
For a local app, it needs a public address that forwards requests to your computer.
Razorpay documents this requirement and recommends zrok for localhost testing in its [webhook testing guide](https://razorpay.com/docs/webhooks/validate-test/).

### A. Start the public tunnel in terminal 2

```powershell
Set-Location C:\Code\eco-cart
pnpm webhook:local --check
pnpm webhook:local
```

The first command checks the running app and zrok executable; it does not start the tunnel.
The second prints a public webhook URL ending in `/api/webhooks/razorpay`.
Keep terminal 2 open.
Each new tunnel can have a different URL.

If the client executable is missing, point to your installed copy before retrying:

```powershell
$env:ZROK_BIN = 'C:\path\to\zrok2.exe'
pnpm webhook:local
```

Replace that example path with the actual executable.
If zrok is not enabled on this computer, complete its account setup first; the existing local instructions are in [docs/local-razorpay.md](docs/local-razorpay.md).
Do not expose the account token during screen sharing.

### B. Check the Razorpay Dashboard privately

1. Select **Test Mode**.
2. Open the webhook settings and add or edit the EcoKart test webhook.
3. Paste the full URL printed by the current tunnel, including `/api/webhooks/razorpay`.
4. Set its secret to the value of `RAZORPAY_WEBHOOK_SECRET` in `apps/web/.env`.
5. Enable `payment.captured`, `order.paid` and `payment.failed`.
6. Save and confirm the webhook is enabled.
7. Check the account's payment capture setting so a successful demo payment reaches `captured`.

The webhook secret and API key secret serve different purposes.
If you changed an environment value, restart `pnpm dev` before testing.
Razorpay's [integration steps](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/) explain capture settings and provide current Test Mode payment instructions.
Use supported test details from that page and rehearse the exact available method on your account.

### C. Run the existing readiness command in terminal 3

```powershell
Set-Location C:\Code\eco-cart
pnpm razorpay:readiness
pnpm razorpay:readiness --provider --webhook-url https://CURRENT-SHARE.shares.zrok.io/api/webhooks/razorpay
$LASTEXITCODE
```

Replace the entire example URL with the current printed URL.
Expected: all reported checks pass and the final exit code is `0`.
The provider option reads the provider API to check credentials; it does not create a payment.
The command also sends unsigned and forged requests to check that EcoKart rejects them.
An intentional HTTP 400 signature error in these checks is correct.
A real signed provider delivery should succeed with HTTP 200.
An HTML tunnel warning page is not a passing webhook response.

These checks do not prove a genuine signed payment event has arrived.
The command explicitly leaves dashboard settings and actual signed delivery pending.

### D. Make one genuine Test Mode purchase

1. In the Buyer profile, buy an approved, in-stock product using online payment.
2. Complete the rehearsed Razorpay Test Mode method.
3. Note the EcoKart order number and the Razorpay payment and gateway order ids where available.
4. Confirm the provider payment is captured and EcoKart shows a paid, confirmed order.
5. In Razorpay's webhook delivery history, locate the `payment.captured` or `order.paid` event for this exact transaction.
6. Confirm its destination matches the current tunnel and the delivery received HTTP 200 with EcoKart's JSON response.
7. Check the seller can see the order and the invoice PDF becomes ready.

Record the evidence privately before the meeting:

| Evidence | Result to fill in |
| --- | --- |
| Readiness command | PASS / FAIL and time |
| EcoKart order number | Fill in |
| Razorpay payment id | Fill in |
| Capture status | Captured / other |
| Matching webhook event | Event type and event id |
| Delivery response | HTTP status and JSON outcome |
| Seller order visibility | PASS / FAIL |
| Invoice download | PASS / FAIL |

Only call the webhook verified after checking a matching real Test Mode delivery.
If no delivery record is available, report it as unverified even if the buyer order is paid.

### E. Optional recovery rehearsal

Before the meeting, close a Razorpay checkout without completing payment.
Return to `/account/orders`, open the pending order and use **Pay now** before it expires.
Complete payment and check the same order becomes confirmed.
Do not perform this extra branch during the main presentation unless asked.

## 5. The 20-minute presentation script

Use the times as stopping points.
Keep one live product and one live order as the thread through the presentation.
Preload slow pages before sharing your screen.

| Time | Profile and page | What you show |
| --- | --- | --- |
| 00:00-01:00 | Buyer: `/` | Marketplace introduction and storefront |
| 01:00-02:00 | Admin: `/admin/sellers` | Approved seller and onboarding controls |
| 02:00-05:00 | Seller: `/seller/products` | Draft, photo, price, stock and submission |
| 05:00-06:30 | Admin: `/admin/moderation` | Review and approve the listing |
| 06:30-08:30 | Buyer: `/search` and product | Discover the approved product and add to cart |
| 08:30-11:30 | Buyer: `/checkout` | Address, totals and Razorpay test purchase |
| 11:30-13:00 | Buyer order, then Razorpay | Paid order, invoice and matching webhook delivery |
| 13:00-15:00 | Seller: `/seller/orders` | Dispatch and simulated delivery |
| 15:00-17:30 | Buyer returns, then admin returns | Request and approve a return |
| 17:30-19:00 | Seller earnings and admin payouts | Sale, commission, refund and settlement records |
| 19:00-20:00 | Buyer storefront | Recap and questions |

### 00:00-01:00: introduce the journey

**Do:** Open the storefront, point out categories, search and product cards.

**Say:**

> "I will follow one product through the marketplace today: how a seller lists it, how an administrator approves it, how a buyer purchases it, and how the order is delivered and supported afterwards. This demonstration uses local services and Razorpay Test Mode."

**Check:** Product images load and the storefront has useful example data.

### 01:00-02:00: show the seller relationship

**Do:** In Administrator, open `/admin/sellers` and the approved seller used for this demo.
Point out business status and document controls without changing approval.
If you prepared a separate pending application, briefly show it in the list.

**Say:**

> "Sellers have a business profile and an approval process. Administrators can review the business and request verification documents. I have prepared this approved seller so we can spend our time following an actual sale."

**Check:** The seller name matches the Seller profile you will use next.

### 02:00-05:00: seller prepares and submits a listing

**Do:** In Seller, open `/seller/products` and the prepared draft.
Show its title, category, description, variant, selling price, MRP and stock.
Show the processed photo and submit the listing for review.
For a rehearsed fast typing demo, create it at `/seller/products/new` using section 3 instead.
Budget no more than three minutes for this stage.

**Say:**

> "The seller controls the listing, its selling price and available stock. Prices include tax. Photos are processed before they are displayed. Submitting a listing sends it for review before buyers can purchase it."

**Check:** The listing reaches pending review.
If screening is still running, continue explaining the admin view and refresh once.
Do not say AI screened it: AI is disabled in this setup.

### 05:00-06:30: administrator approves publication

**Do:** In Administrator, open `/admin/moderation`, select this listing, review its checks and approve it once screening finishes.

**Say:**

> "The administrator reviews the listing and any screening flags before approving it. This gives the platform control over what goes on sale."

**Check:** The product is approved and appears in the buyer storefront after refresh or search.
If approval is blocked, read the reason rather than repeatedly clicking.
Use the prepared approved product if the issue cannot be resolved quickly.

### 06:30-08:30: buyer discovers the product

**Do:** In Buyer, search for the unique product title using Keyword search at `/search`.
Open the product, show its photo, price, seller and availability, then add quantity `1` to the cart.
If demonstrating buyer sign-in, do it now using Mailpit in a separate tab.
Otherwise use the session prepared before the call.

**Say:**

> "The approved listing is now available to buyers. They can browse categories, search, inspect the product and choose a quantity before checkout."

**Check:** The correct product and quantity appear at `/cart`.
For a multi-vendor illustration, add a rehearsed product from a second seller, but allow extra dispatch time later.
Keep the default story to one seller and one product.

### 08:30-11:30: checkout and test payment

**Do:** Open `/checkout`, select the prepared address and online payment.
Read the subtotal, delivery charge, any discount and the final payable amount.
Complete Razorpay hosted checkout using the rehearsed Test Mode method.

**Say:**

> "At checkout, EcoKart checks the current price and stock again. The buyer sees the complete payable amount before paying. Online payment is collected in Razorpay's checkout."

**Check:** The order reaches confirmed and paid status, and the amount agrees with checkout.
Do not place another order while waiting for confirmation of the first one.
Use the order page's recovery controls if payment remains pending.

### 11:30-13:00: prove the payment result and show the invoice

**Do:** In Buyer, open `/account/orders` and the new order.
Show its status, amount and invoice download.
Briefly switch to the already-open Razorpay delivery history and show the matching successful webhook delivery.
Keep credentials and unrelated account details off screen.

**Say:**

> "The buyer has a paid order and an invoice. This delivery record also shows Razorpay notifying EcoKart's server about this payment, independently of the buyer's browser."

**Check:** The delivery corresponds to this payment, rather than a previous rehearsal.
If the invoice is still processing, revisit after dispatch or show the ready rehearsal invoice and identify it as an earlier example.

### 13:00-15:00: seller fulfils the order

**Do:** In Seller, open `/seller/orders`, refresh and select the new order.
Choose the order line in the dispatch form.
Use courier `Demo Courier` and a unique tracking number such as `DEMO-04DEC-001`.
Leave the optional tracking URL blank.
Record the parcel, then show the buyer's updated order tracking.
Back in Seller, use **Mark delivered** and confirm delivery.

**Say:**

> "The seller sees the items they must fulfil and records the parcel's courier and tracking number. The buyer can then track the order from their account. I am marking this demo parcel delivered now so we can look at the after-sales process."

**Check:** The buyer sees the parcel and delivered items.
The order completes when all its items are delivered or cancelled.
This records fulfilment information; do not describe it as booking a courier or receiving automatic courier updates.

### 15:00-17:30: return request and administrator decision

**Do:** In Buyer, open the delivered order and request a return for quantity `1`.
Select the appropriate reason and add a short note, for example `Demo: item arrived damaged`.
Attach the prepared photo if you rehearsed it.
Submit and show the request under `/account/returns`.
In Administrator, open `/admin/returns`, select the request and approve it with a short decision note.

**Say:**

> "For an eligible delivered item, the buyer can raise a return request. The administrator reviews the request and its evidence, then approves or rejects it. The buyer can follow the decision from their account."

**Check:** The request becomes approved.
Approval alone does not send money to the buyer.

For a full refund demonstration, refund the matching Test Mode payment in Razorpay first, then record its actual refund id and amount in EcoKart's return screen.
Rehearse this before the meeting; if it takes too long live, show a completed rehearsal refund and label it clearly.
Do not invent a gateway refund id just to complete the screen.
For a cash-on-delivery return, the screen records an already-completed external bank transfer instead.

**Say when showing refund recording:**

> "The refund is made outside EcoKart. This screen records the completed refund and its reference, updates the return, and adjusts the seller's balance."

### 17:30-19:00: seller earnings and settlement

**Do:** In Seller, open `/seller/earnings` and show the sale and commission entries for the order.
If a refund was recorded, show its reversal entries too.
Open `/seller/documents` and a prepared settlement CSV, or request today's statement and download it when ready.
In Administrator, briefly show `/admin/payouts` and the seller's balance details.

**Say:**

> "The seller can see the sale amount, platform commission and any refund adjustments. Settlement statements provide a downloadable record. Administrators record payouts after completing the external bank transfer."

**Check:** Keep the seller balance separate from the customer's payment total.
Do not click payout confirmation unless you are deliberately recording a completed transfer in the local demo data.
The payout form records a payment; it does not send money to the seller's bank.

### 19:00-20:00: close and invite questions

**Do:** Return to the storefront or buyer order.

**Say:**

> "We have followed the product from listing and approval through purchase, invoicing, delivery and a return. The buyer, seller and administrator each have their own view of the same transaction. Which part would you like us to look at more closely?"

## 6. The 15-minute version

Use the same story with a prepared draft and pre-signed-in profiles.

| Time | Action |
| --- | --- |
| 00:00-01:00 | Introduce the storefront and three roles |
| 01:00-03:00 | Seller shows prepared draft and submits; administrator approves |
| 03:00-05:00 | Buyer searches, opens the product and adds to cart |
| 05:00-08:00 | Checkout and rehearsed Razorpay test payment |
| 08:00-10:00 | Paid order, invoice and matching webhook delivery |
| 10:00-12:00 | Seller dispatches and marks the demo parcel delivered |
| 12:00-14:00 | Buyer raises return; administrator approves; show a completed refund example |
| 14:00-15:00 | Seller earnings and questions |

Skip live seller registration, imports, coupon creation, AI and statement generation in this shorter version.
Have the approved backup product and ready invoice open before starting.

## 7. Extra journeys if the client asks

These are separate follow-up demonstrations; they do not fit alongside the full core story in 20 minutes.

| Request | Where and how |
| --- | --- |
| Seller onboarding from scratch | Buyer `/account/seller-application`, then admin `/admin/sellers`; prepare valid business details and requested documents in advance |
| Seller verification documents | Seller `/seller/documents`, admin `/admin/seller-documents`; show a prepared request, upload and review |
| Bulk catalogue import | Seller `/seller/imports`; use a rehearsed CSV or XLSX, review column mapping, confirm and show drafts or the row error report |
| Coupons | Admin `/admin/coupons`; create and test a small local coupon beforehand, then apply it in the buyer cart |
| Payment retry | Close hosted checkout without paying, then use **Pay now** on the pending buyer order before expiry |
| Cancellation | Use a separate order with no dispatched items; show buyer cancellation and the resulting refund task for a paid order |
| Several sellers in one cart | Add a second seller's product; show each seller's own lines and separate seller invoices |
| Reviews | Use an eligible delivered purchase; show buyer review entry and admin `/admin/reviews` |
| AI search and assistant | Only after enabling and rehearsing: `/search` Natural language or Photo, and the assistant on product/search pages |
| Admin operations | `/admin/background-work`, `/admin/search-gaps`, `/admin/content` and `/admin/settings` |

## 8. Rehearsal and automated checks

Run checks before the meeting, sequentially in this checkout.
Do not spend client time on terminal test output.

For a normal code validation pass, with Docker services healthy:

```powershell
pnpm check
```

For an isolated marketplace API rehearsal and payment regression checks:

```powershell
pnpm test:e2e:demo
pnpm test:e2e:payments
```

Install the browser engines first if needed:

```powershell
pnpm --filter @ecokart/web exec playwright install chromium firefox webkit
```

Run the browser installation before the payment test command on a new machine.
The isolated demo command creates its own temporary database, bucket, web server and worker, then cleans them up.
It uses a local Razorpay stand-in, not your actual Razorpay account.
The expected demo outcome is no failures; its AI-disabled assistant step may be skipped.
The payment test command also uses a stand-in and does not prove actual provider delivery.
See [the browser test guide](apps/web/e2e/README.md) for requirements and artifacts.

`pnpm demo:flow` is different: it targets the running development app, adds demo records and changes local data.
With official Razorpay configuration it does not exercise real online payment.
Prefer the isolated command for automated rehearsal and section 4 for actual account verification.
Do not change your working Razorpay `.env` to stand-in values just before the presentation.

Do one manual rehearsal at desktop size and quickly inspect the main pages at 768 x 1024 and 390 x 844.
Check keyboard access, light/dark appearance and horizontal scrolling.
Pre-open the pages used in the live journey so the first development compilation happens before the call.

## 9. If something fails

| Symptom | First check | During the meeting |
| --- | --- | --- |
| Docker engine not found | Open Docker Desktop, wait for Linux engine, repeat `docker compose ps` | Resolve before starting the demo |
| Port already allocated | Check the conflicting service and align Compose ports with every matching `.env` setting | Use the rehearsed setup; avoid changing ports live |
| Sign-in code does not arrive | Worker output, correct recipient, Mailpit at port 18025 | Use the already signed-in profiles |
| Photos fail to upload or load | Storage health, endpoint/public URL agreement, bucket setup and CORS origin | Use the ready approved product |
| Listing cannot be submitted | Ready photo, active variant, category/brand status, description and inherited HSN | Read validation; switch to the prepared draft if necessary |
| Screening or PDF remains pending | Worker running, `/admin/background-work`, failed job details | Show a ready rehearsal record and identify it |
| Online payment unavailable | All three Razorpay settings present, app restarted | Use cash on delivery and say online payment is not being demonstrated |
| Readiness passes but no webhook arrives | Current public URL, enabled Test Mode webhook, selected events, open tunnel | Do not claim webhook verification |
| Genuine webhook returns signature error | Dashboard webhook secret matches app webhook secret; restart after edits | Show prior verified evidence only if clearly labelled |
| Provider payment only authorised | Capture settings and payment status in Razorpay | Do not describe it as captured |
| Payment completes but order is pending | Check matching payment, webhook response and app output; refresh order | Open the paid rehearsal order; do not blindly pay again |
| Tunnel returns HTML | Actual delivery response, tunnel availability and readiness tunnel check | Use the earlier verified record or continue with cash on delivery |
| Return unavailable | Delivered line, remaining returnable quantity and configured return window | Show a prepared eligible return |
| Seller earnings differ from order total | Seller's own lines, commission and refund entries | Explain using the displayed entries |

If a step takes more than about 30 seconds unexpectedly, explain briefly and move to the prepared record.
Say: "This step is still processing; here is the completed rehearsal example so I can show the result."
Do not present a rehearsal record as the transaction just created.

Cash on delivery is the fallback for a payment-provider outage, not proof that online payment or the webhook works.
It still lets you show checkout, order creation, invoice, dispatch and delivery.
For cash on delivery, payment becomes captured when all required deliveries complete.

## 10. Final checklist before screen sharing

- [ ] Docker services are healthy.
- [ ] Web and worker are running with no startup failures.
- [ ] Health response shows `database: ok`.
- [ ] Administrator, Seller and Buyer profiles are ready and clearly distinguishable.
- [ ] Buyer cart is empty; saved address is ready.
- [ ] Draft product has a ready photo and enough stock.
- [ ] Backup approved product, paid order, invoice and completed return are bookmarked.
- [ ] Razorpay is in Test Mode and the chosen test method has worked in rehearsal.
- [ ] Tunnel is running; dashboard webhook points to its current URL.
- [ ] Readiness checks pass; a matching genuine test webhook delivery has been checked.
- [ ] Mailpit, invoice download and settlement CSV have been rehearsed.
- [ ] AI is omitted unless enabled and separately verified.
- [ ] Notifications and unrelated windows are hidden; `.env` files and secrets are closed.
- [ ] A 15-20 minute timer is ready.

## 11. After the demo

Stop the tunnel with Ctrl+C.
Disable the local test webhook in Razorpay if the tunnel will stay offline for an extended time, so deliveries do not keep targeting an unavailable endpoint.
Stop `pnpm dev` with Ctrl+C when finished.
If desired, use `pnpm db:down` to stop local services while keeping their stored data.
Do not delete Docker volumes to clean up the demo.
On the next run, start services and app again, start a new tunnel, update the webhook URL and repeat readiness checks.
