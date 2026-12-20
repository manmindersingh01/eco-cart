# 00: Investigation and decisions

## Meeting requirements

- Platform share starts at 10% and the seller share at 90%.
- An administrator enters the proposed split or payout interval and clicks Save to request an email code. The setting takes effect only after the code is confirmed.
- Cadence options are 1, 5 and 7 days. Daily remains available. The meeting did not select a default.
- Operations needs one grid to monitor orders by seller, operational status and seller acknowledgement at any hour.

## What main already provides

- `/admin/orders` lists orders by status, order number and refund requirement. The detail already shows seller names on lines. The list has no seller filter or acknowledgement state.
- The public product detail already shows the seller display name. The admin moderation service returns a seller label in its product views. Confirm where the missing product seller label was seen before changing the buyer storefront.
- Sellers can record dispatch or mark a parcel ready to ship for Shiprocket. These are fulfilment actions. The requested acknowledgement needs an agreed meaning independent of courier booking.
- Checkout reads `commission_bps` and currently honours seller-specific overrides. The rate and amount are frozen per order line. Admin settings currently use a direct update route.
- Admin payouts show balances and record transfers made outside the app. The seller ledger already supports payouts, adjustments and reversals.

## Design questions from the initial investigation

1. **Money movement.** Confirm whether the scheduler prepares batches for operations to pay, releases already allocated settlements, or sends bank transfers itself. For automatic movement, confirm the provider product and account access before selecting the integration. Razorpay Route uses linked seller accounts. Razorpay documents RazorpayX as an option for disbursements after collection into the platform account. A provider settlement date and the app's next run are different events. [Razorpay Route API](https://razorpay.com/docs/api/payments/route) · [Razorpay Route FAQs](https://razorpay.com/docs/payments/route/faqs) · [Settlement schedules](https://razorpay.com/docs/payments/route/schedule-settlement)
2. **Basis and scope.** Confirm whether 10% applies to each seller's post-discount lines, as the design recommends today, or to a different base. Confirm treatment of delivery, GST, fees, coupons, COD, refunds and existing seller overrides. Agree whether rollout applies only to future orders and how existing balances are handled. Preserve frozen historical amounts.
3. **Schedule.** Choose a default or require initial setup. Agree whether the interval is a recurring batch or a wait per eligible order, the India-time cutoff and first run, which funds are payable, how the return window and refund holds work, and what happens after a missed run or cadence change.
4. **Visibility and acknowledgement.** Confirm the affected products screen, and whether operations staff use existing admin accounts or need a new role. Confirm whether the seller explicitly presses Acknowledge, what orders become eligible, and whether cancellation or reopening changes the acknowledgement. Proposed grid grain is one order per seller, so each seller in a shared checkout can be followed up independently. Confirm whether periodic refresh is needed and any acknowledgement SLA.

The decisions below supersede the initial questions where they cover the same point.

## Decisions recorded for implementation

Status: Complete for planning. Reviewed again on local branch codex/step-5-seller-operations at main commit 3b5db7d.
The project lead confirmed that each run prepares a batch for operations to pay through the existing external payment process.
A failed run retries once automatically. If it fails again, it stays failed and an administrator can retry the same run from the payouts page.
The 10% platform share applies uniformly to each seller. Seller-specific overrides will be removed from the effective-rate path in task 04. The existing post-discount line basis and frozen historical amounts are the starting point.
The scheduler will default to five days, with 1 and 7 days available. This default avoids daily runs and is a planning choice for task 05.
Keep existing admin permissions. Display one row per seller within each order, with pagination by order so each checkout stays together.
Use explicit seller acknowledgement in task 03. Historical orders have no acknowledgement until a real action is recorded. Acknowledgement is independent of courier status.
Start with the admin products/moderation views for task 02. Retain the public product seller label already in place.
Task 05 uses 09:00 India time on the date one, five or seven days after setup or a cadence change, then repeats at that interval.
After downtime, one batch uses the latest missed cutoff and the next run stays on cadence.
Existing balances are eligible under the same paid, delivered and return-window checks as new balances.
An open return holds the full affected line, debits reduce availability, and an existing reservation keeps a seller out of subsequent batches until reconciled.
Each preparation failure gets one automatic retry after five minutes, then a manual retry of the same run becomes available.
