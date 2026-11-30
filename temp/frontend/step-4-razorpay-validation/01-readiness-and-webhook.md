# 01 - Test account and webhook readiness

Status: planned.
Depends on: None.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect apps/web/src/lib/razorpay.ts, apps/web/src/app/api/webhooks/razorpay/route.ts and packages/core/src/lib/razorpay.ts.

## Scope

- Confirm test keys, matching webhook secret, provider API endpoint and healthy local services without printing secrets.
- Start the tunnel command, confirm the current HTTPS URL and inspect the webhook the user registered.
- Confirm the three selected events, enabled status and capture settings. Note the available test payment methods.
- Prepare approved products and sellers with enough stock, buyer accounts and addresses, and baseline order/stock records.
- Observe an actual provider delivery from the first task 02 payment. Keep this task pending until that receipt is checked.

## Acceptance

The app starts with the intended test configuration.
The current tunnel reaches the webhook route.
Unsigned traffic is rejected.
A real provider notification has a valid signature, appears in dashboard delivery details and reaches EcoKart as JSON.
The normal basic flow and the worker are ready for task 02.

## Evidence to record

Record the candidate/fix commit, mode (provider Test Mode or controlled stand-in), commands, exit codes, redacted references, screenshots and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its required checks pass.
