# Step 5: Seller operations and scheduled payouts

Prepared on 20 December 2026 from the meeting notes and main at `eeef6df`.
The meeting confirmed a successful card checkout and prompt confirmation email.
This phase adds seller visibility and payout controls to the existing marketplace.

Start with [the investigation and decisions](00-investigation.md).
The order visibility work can start while the payout eligibility and cutoff details are being finalised.

| Task | Scope | Depends on | Status |
| --- | --- | --- | --- |
| [01](01-admin-orders-grid.md) | Seller visibility and order monitoring grid | None | Complete |
| [02](02-product-seller-visibility.md) | Seller labels on product views | 00 | Complete locally |
| [03](03-seller-acknowledgement.md) | Seller acknowledgement and operations follow-up | 00, 01 | Planned |
| [04](04-verified-payment-settings.md) | Email OTP for payment split and payout cadence | 00 for rate policy | Planned |
| [05](05-payout-scheduler.md) | Durable schedule, eligible batches and next run | 00, 04 | Planned |
| [06](06-payout-execution.md) | Record and reconcile external payments | 00, 05 | Planned |
| [07](07-integration-and-evidence.md) | Integrated verification and handover | 01-06 | Planned |

Read the matching parts of the [system design](../../../docs/system-design.md), [backend specification](../../../docs/backend-spec.md) and [repository rules](../../../AGENTS.md) before each implementation task.
Record approved design decisions and the backend build plan before implementing backend changes.
Use existing services, server-side authorisation, integer paise, keyset pagination, PostgreSQL jobs and append-only ledger entries.
For UI changes, verify Chrome at 1440 × 900, 768 × 1024 and 390 × 844, including keyboard access, light/dark mode and horizontal overflow.
Record the commit, commands, exits and evidence in each task.
Run the final repository and browser checks sequentially.
Tasks 00 and 01 are delivered first. See each brief for current evidence.
