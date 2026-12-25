# Correcting an approved partner brief's classification

Staff can open **Briefs → an approved partner brief → Edit vertical & tags**.
Country leads (evaluator role), programme managers and super admins can use this
action. Viewers and partner/participant/mentor accounts cannot.

The dedicated form edits the vertical and matching tags without requiring missing
legacy fields, reopening approval, recalculating suitability or changing any team
assignment, proposal, warmup or notification. Optional edit notes and the
authenticated staff identity are saved in revision history.

The vertical must be active and belong to the brief's cohort. Capacity is checked
against actual submitted, in-review and approved briefs. Concurrent saves lock the
affected rows, and stale brief versions are rejected rather than overwriting a
newer edit. The current vertical can remain selected when only tags change, even
when that vertical is full. A successful save refreshes the brief catalogue,
vertical counts and matching queries.

After correcting classification, staff must generate and review a fresh brief
assignment preview. Editing classification does not assign a brief automatically
or guarantee a suitable match.

No database migration or automatic production classification correction is
required: the existing vertical, tag, version and revision tables are reused.

Regression coverage:

- `apps/api/test/integration/brief-classification.spec.ts`: legacy imports,
  preserved approval/assignments, cohort/activity/capacity restrictions, concurrent
  saves, revisions, no-op updates, cache invalidation and validation.
- `apps/api/src/common/staff-permissions.spec.ts`: classification access remains
  separate from full brief editing and non-staff/viewer access is denied.
- `apps/web/tests/brief-classification.spec.ts`: staff role variants, form saving,
  data refresh, concurrent-edit feedback, restricted controls and mobile layout.
