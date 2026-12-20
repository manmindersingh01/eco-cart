# 03: Seller acknowledgement and follow-up

Status: Complete locally.
Depends on: Acknowledgement meaning agreed in task 00. Connect to task 01.

## Implementation

- If explicit acknowledgement is confirmed, add it for each order and seller pair using the order service, a migration and seller-scoped permissions. Record actor, time and order event in one transaction.
- Provide the seller action on eligible orders. A repeated click returns the same acknowledgement. Define handling for cancelled and historic orders according to the agreed policy.
- Add awaiting acknowledgement and acknowledged states, time and filtering to the operations grid.
- Use shipment states for dispatch and courier tracking. Keep acknowledgement distinct from those states.

## Acceptance

Each seller can acknowledge their own part of a shared checkout independently.
Other roles and sellers cannot acknowledge that seller's order.
Repeated or concurrent actions produce one acknowledgement.
Operations can identify outstanding sellers without opening each order.

## Implementation

Sellers on confirmed orders can acknowledge their own part from the order detail page.
The response is stored once per order and seller, with the acting user and timestamp. A repeated request returns the original timestamp.
The order event is written in the same transaction and linked to the seller's own line.
Existing responses remain visible when an order closes. The awaiting filter applies to confirmed orders with an active seller line.
The admin list keeps its order cursor and applies the seller and acknowledgement filters together. It displays only seller rows that match the filters.
Older orders have no acknowledgement until a seller takes the action. Dispatch and courier changes do not imply acknowledgement.

## Evidence

Base: 5c7ac5a on codex/step-5-seller-operations.
Migration: 0049_order_acknowledgements.sql.
pnpm lint and pnpm typecheck exited 0.
pnpm --filter @ecokart/core test src/db/schema-rules.test.ts src/modules/orders/fulfilment.test.ts exited 0 with 30 passing tests.
The tests checked the migrated schema, concurrent repeat requests, separate seller responses, permission boundaries and the joint seller and acknowledgement filters.
The first browser run passed the admin journey at all three sizes and the seller journey on desktop.
The tablet and phone seller tests pressed Enter before the control was enabled and reported no acknowledgement. The tablet trace showed no POST request.
The test now waits for the button to be enabled before using the keyboard.
With E2E_CHROME=1, pnpm test:e2e --project=chrome-desktop --project=chrome-medium --project=chrome-phone admin-orders.spec.ts seller-orders.spec.ts --grep '[AS]O01' ran as 5cb99db00fa1 and exited 1 due to the two test timing failures above.
The focused pnpm test:e2e --project=chrome-medium --project=chrome-phone seller-orders.spec.ts --grep SO01 rerun (21cce33b4f5d) exited 0 with two passes.
The combined evidence covers both admin and seller journeys at all three sizes, including keyboard access, light and dark layout and permission checks.
Both launchers cleaned their disposable resources. Apply pnpm db:migrate before using acknowledgement on the development database.
