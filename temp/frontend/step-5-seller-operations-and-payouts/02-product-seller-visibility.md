# 02: Seller identity on product screens

Status: Complete locally.
Depends on: Task 00. Scope is the administrator product moderation queue and review detail.

## Implementation

- Reproduce the missing label on the named screen. Inspect the admin moderation list and detail first. The public product detail already displays the seller name.
- Reuse the seller label and ID returned by catalogue services. Add a seller name and an admin-only link to the seller record where useful.
- If the reported gap is on a public catalogue surface, show the approved public display name only. Keep private contact, identity and banking data within their existing permission boundaries.

## Acceptance

The reported product screen identifies the correct seller, including products with similar names across sellers.
The admin link opens the correct business record.
Existing public product seller information and listing moderation still work.

## Findings

The queue response already contains each listing's seller ID and display name, but the queue card does not show them.
The review detail shows the name and business status as text.
The public product detail already shows the seller's display name.
Use the existing seller label in the two administrator views, with a link to the seller record based on the seller ID.

## Local evidence

Base commit: 2843db2 on codex/step-5-seller-operations.
The first Chrome desktop run, 7bb386d881cb, exited 1 because the review-queue card had no link for the listing's seller.
After the change, the browser checked the link in the queue and detail against the seller's independently fetched profile ID.
The keyboard opened that seller record and browser back returned to the review.
The existing moderation and storefront publication journey continued to pass.

- pnpm lint and pnpm typecheck exited 0.
- pnpm --filter @ecokart/web test src/app/api/admin/moderation/route.test.ts exited 0 with six tests passing.
- With E2E_CHROME=1, pnpm test:e2e --project=chrome-desktop --project=chrome-medium --project=chrome-phone catalogue-lifecycle.spec.ts exited 0 with three passes in 3.5 minutes (run 14b288e76c4a).
- The follow-up chrome-phone run a4ce3c104a9a passed the dark-mode accessibility check and full journey in 2.0 minutes with exit 0.
