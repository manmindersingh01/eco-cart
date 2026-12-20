# 04: Email confirmation for payment settings

Status: Planned.
Depends on: Approved split basis, override and rollout rules in task 00.

## Implementation

- Reuse the platform settings and admin audit flow. Express the split in basis points with the seller share derived from the platform share. Plan 1000 basis points platform share for the approved rollout.
- Present cadence choices of 1, 5 and 7 days. Show the currently active rate and cadence separately from pending edits.
- On Save, create a short-lived verification request tied to the signed-in administrator, their verified email, the proposed values and current setting revision. Send the code through the existing email outbox. Validate, throttle and consume it on successful confirmation.
- Reuse existing OTP primitives where suitable with a separate purpose for settings approval. Keep codes out of logs and audit records.
- Apply settings and audit before/after values atomically on confirmation. Enforce this rule server-side on every path that can update protected settings, including the existing direct update route. Remove the seller-specific override from the effective-rate path and retire its edit controls. Protect the global split on every write path.

## Acceptance

The proposed values have no effect until the administrator confirms by email.
Wrong, expired, replayed, stale and cross-account codes cannot save changes.
Only the valid proposal is applied, including under concurrent edits.
The new split applies according to the agreed rollout, with historical amounts preserved.
