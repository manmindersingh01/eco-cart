# 04 - Dismissal, Pay now and uncertain confirmation

Status: planned.
Depends on: 02.

## Read first

Read [the shared scope and completion rules](README.md), root AGENTS.md, and docs/system-design.md sections 6.3-6.6.
Inspect apps/web/src/components/buyer/order-actions.tsx, apps/web/src/components/buyer/checkout-manager.tsx and apps/web/src/lib/razorpay-checkout.ts.

## Scope

- Close the hosted window without paying, refresh the buyer order and use Pay now.
- Verify the same gateway order id and amount are resumed while the order remains eligible.
- Reproduce an unavailable checkout script and a lost browser confirmation through controlled browser/network checks.
- Let a valid webhook confirm an already-paid order after browser confirmation fails. Refresh to recover the confirmed state.
- Check Pay now after payment, cancellation and expiry through existing services and API checks.

## Acceptance

Closing checkout preserves a recoverable pending order.
Pay now resumes the original payment.
Uncertain confirmation explains the current state and permits refresh.
A captured payment is reconciled once even if the browser return fails.
Final or expired orders refuse an inappropriate resume.
Keyboard focus and controls remain usable after dismissal and errors.

## Evidence to record

Record the candidate/fix commit, mode (provider Test Mode or controlled stand-in), commands, exit codes, redacted references, screenshots and observed state changes.
Record failures and the repeated passing reproduction after a fix.
Keep this task planned until execution starts and pending until its required checks pass.
