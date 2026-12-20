# 03: Seller acknowledgement and follow-up

Status: Planned.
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
