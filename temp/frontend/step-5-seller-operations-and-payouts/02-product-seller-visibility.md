# 02: Seller identity on product screens

Status: Planned.
Depends on: Confirm the affected product screen with the project lead.

## Implementation

- Reproduce the missing label on the named screen. Inspect the admin moderation list and detail first. The public product detail already displays the seller name.
- Reuse the seller label and ID returned by catalogue services. Add a seller name and an admin-only link to the seller record where useful.
- If the reported gap is on a public catalogue surface, show the approved public display name only. Keep private contact, identity and banking data within their existing permission boundaries.

## Acceptance

The reported product screen identifies the correct seller, including products with similar names across sellers.
The admin link opens the correct business record.
Existing public product seller information and listing moderation still work.
