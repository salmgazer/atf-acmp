# Staff team programme monitoring

Implemented 22 December 2026. Release: API 0.1.55 / web 0.2.14.

`/staff/teams` displays each team's current programme stage, replacing the old lifecycle status column. Lifecycle statuses remain in the database for existing operational rules; no team records or progression events are rewritten.

## Current stage

The list uses one primary stage per team: its earliest unfinished step, based on current brief context and released results. This is deliberately **current-stage**, not “has ever reached stage”, filtering. Cohort stage counts therefore count each team once.

- Form a team: no confirmed members; optionally narrow to teams with pending members.
- Choose a problem: team needs registration or an approved assigned brief. Filters distinguish awaiting registration, awaiting partner assignment, and own-brief draft/review/revision/decline states.
- Submit a proposal: approved results have not yet been released for the current brief/submission. Warmup availability is shown separately because it opens on submission, in parallel with proposal review.
- Team warmup: proposal approval has been released, but a passing warmup has not yet been released.
- Pass evaluation: automatic completion with the published warmup pass; normally teams move straight through this step. The filter explains why its count may be zero.
- Build and submit: proposal and warmup release gates passed; final work is outstanding or awaiting assessment. This does not bypass final build eligibility or certify learning completion.
- Completed: final submission has a released approved/evaluated result.
- Disqualified / programme not configured remain separate categories, rather than inventing an active stage for them.

A formed team awaiting registration appears under Choose a problem, matching the participant roadmap's existing completion rule for Form a team. Missing legacy workflow configuration is labelled explicitly.

## Narrowing and publication

The stage parent works without any child filters. Stage state and publication narrow it with AND semantics; invalid stage/state combinations are rejected. Changing the stage or cohort clears dependent filters and resets pagination.

Proposal/warmup state uses the current assessment and human criterion overrides where present. A passing draft assessment is shown as approved/passed and unpublished, but does not advance the current stage. Published previous results continue to govern progress while staff edit a new draft. Stale submissions, assignments and warmup exercise contexts cannot advance a team or count as a current assessment.

Published means a released result matches the current submission and the current staff assessment is marked published. Manual-only stages have no separate evaluation-publication state.

## Data access and performance

The staff list opts into programme metadata with `includeProgramme=true`. Non-staff cannot request this metadata, its draft outcome filters, or its cohort counts. Existing participant and partner team endpoints keep their access restrictions.

The backend batches slim team, roster, stage, submission and assessment projections; it never calls the per-team workflow/clock reconciliation service during listing. Matched IDs restrict the database query **before** pagination. Filtered totals and multi-page CSV exports use the same query. Ordering includes the unique team ID to stabilize pagination when timestamps match. Cohort counts represent the whole selected cohort, independent of search and child filters.

## Validation and migration

PostgreSQL regressions cover parent filtering across multiple pages, review/publication combinations, human overrides, existing published snapshots during edits, assignment/version changes, search/brief composition, fixed query count, soft-deleted memberships and cohort isolation. HTTP checks cover staff roles, non-staff denial and query validation. Browser checks cover desktop/mobile layout, dependent reset, paging and CSV filters. Related team/recruitment/workflow/re-evaluation regressions are also exercised.

No schema changes or data migration are required for this feature; progress is derived from existing records. The separate re-evaluation-request feature in this working tree has its own migration.
