# Team lead rejection of assigned briefs

- [x] Only the current confirmed lead can reject; co-leads, members, pending leads and staff cannot use this participant action.
- [x] Require a trimmed 10–2000 character reason and the exact current brief ID, then confirm explicitly.
- [x] Record the brief, lead, timestamp and reason in an additive migration without changing existing assignments.
- [x] Atomically unassign the brief, release capacity, cancel pending assignment notices and reset problem completion.
- [x] Preserve team membership, registration, existing draft answers and original problem-selection clock.
- [x] Protect submitted work and started challenges; teams contact ATF for changes after submission.
- [x] Exclude the team's rejected briefs from ranking, matching candidates, manual reassignment and preview overrides.
- [x] Revalidate rejection history when finalizing a preview; retained formation assignment paths also enforce it.
- [x] Display the action on the assigned brief card, brief detail and problem stage. Staff see linked rejection history on team details.
- [x] Add real PostgreSQL, HTTP authorization and browser coverage for permissions, concurrency, drafts, clocks and UI failure recovery.

Rejecting a brief releases it immediately. No staff approval is required. A team may rank alternative briefs or have its lead choose the own-brief route on the team page. A team cannot use this action to reject its own problem statement. Shared briefs created by another team are treated as external assignments.

`1796212800000-TeamBriefRejections` creates the durable history and per-team/per-brief uniqueness constraint. Rejection is serialized with assignment and proposal submission using the team row lock; the lead's membership is locked as well. Its history must be retained if application code is rolled back. No new environment values are required and migration does not send messages.
