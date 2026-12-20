# 01: Admin order grid with seller visibility

Status: Complete.
Depends on: None. Integrate acknowledgement when task 03 is ready.

## Implementation

- Extend the existing admin order service and page. Review `packages/core/src/modules/orders/views.ts` and `apps/web/src/app/admin/orders/`.
- Show order number, seller name and link, order time, payment status and seller's fulfilment status from real lines and shipments. Keep the current details and refund actions reachable.
- Show one seller row per order and seller pair, within order cards. Page by order so co-sellers stay together. Handle multiple sellers and partially shipped orders. Label whole-order totals clearly and avoid double-counting across sellers.
- Add a seller filter alongside the existing order status filter. Preserve order number and refund search, with stable keyset pagination. Add supporting indexes where needed.
- Provide loading, empty, failure and refresh states. Use an explicit Refresh orders control.

## Acceptance

One admin grid answers who owns each order and what is outstanding.
A two-seller order shows correct seller-level shipment states without leaking one seller's private data to another.
Filtering, pagination, role checks, keyboard access and small-screen layout pass.

## Local verification

The API accepts sellerId and includes seller groups on each order. The server filters before applying the order cursor.
Seller rows reuse the existing Shiprocket pickup classification and hide co-sellers when a seller filter is active.
Choose Filter orders for a seller in the grid. The seller filter persists through order detail, pagination and the other order filters.

- pnpm lint and pnpm typecheck exited 0.
- pnpm --filter @ecokart/core test src/modules/orders/fulfilment.test.ts src/modules/orders/courier.test.ts exited 0 with 42 tests passing.
- The two-seller case exercised independent progress, matching and nonmatching seller filters, and invalid seller input.
- With E2E_CHROME=1, pnpm test:e2e --project=chrome-desktop --project=chrome-medium --project=chrome-phone admin-orders.spec.ts --grep AO01 exited 0. Run 8cde52063caf passed all three sizes in 5.7 minutes.
- The browser verified seller progress, keyboard filter activation, order detail and back navigation, light/dark accessibility and overflow, and admin access boundaries. The runner cleaned its database and bucket.
- Base commit: 3b5db7d. Implementation and evidence are local on codex/step-5-seller-operations.
