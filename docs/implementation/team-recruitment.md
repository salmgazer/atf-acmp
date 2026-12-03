# Team recruitment and member counts

- [x] Add an explicit, reversible recruitment preference: open by default, or marked complete by the current confirmed team lead.
- [x] Closed teams leave discovery and stop receiving new join requests or automatic backfills.
- [x] Guard direct invitation-code joins, invitations and staff additions in the API, including races against closure. Confirmations racing closure cannot resurrect deleted requests.
- [x] Recheck closure when finalizing a backfill preview and flag closed-team placements as stale in follow-up reports.
- [x] Atomically delete pending join requests when the lead marks the team complete, keeping confirmed members and registration intact and freeing applicants to find another team.
- [x] Count confirmed members plus pending applications as reserved places during automatic backfill preview and finalization; honor the smaller cohort/preview size limit.
- [x] Keep registration, programme progress and brief assignment independent of recruitment status.
- [x] Show confirmed counts and pending counts separately on staff lists, details and CSV exports. Calculate the average from confirmed members.
- [x] Audit new join requests and lead recruitment changes with the authenticated principal.
- [x] Include an additive migration, PostgreSQL concurrency/upgrade checks, real HTTP authorization checks and desktop/mobile browser coverage.

`1796299200000-TeamRecruitmentStatus` adds `teams.recruitment_open`, defaulting to true without changing existing rosters, requests, briefs or registrations. A closed team is not automatically reopened when a member leaves; the lead controls reopening. Recruitment status does not certify eligibility or register a team.

Marking a team complete clears its active pending membership rows in the same transaction as closing recruitment. The response and audit log include the number removed. Reopening does not restore deleted requests. Participant profiles and eligibility data are preserved, so released applicants can find another team. New invitations and acceptance of outstanding invitations require reopening; invitations are retained and can still be declined or cancelled. Staff can see recruitment status but use the existing lead approval process rather than overriding closure through automatic or manual additions.

There may be more than five membership rows because applications are stored as pending rows. Only confirmed rows are actual members and consume the confirmed roster's five-person limit. Automatic backfill also reserves space for existing pending rows, while an open team may receive multiple voluntary applications for the same remaining place. Legacy requests did not persist their origin, so historical source attribution must use available audit and application logs rather than guessing.

Release: API **0.1.29**, web **0.1.35**. The user authorized simultaneous staging and production deployments on 3 December 2026. The release also corrects the partner onboarding organization name to African Technology Forum.

Validation: all **1,256 API checks across 91 suites** and **29 targeted browser checks** passed. Workspace type checks, both production builds and lint completed successfully; lint reported existing warnings and no errors. Tests cover pending-request cleanup and rollback, lead-only authorization, closure/admission races, stale backfill previews, reserved pending capacity, migration compatibility and separate confirmed/pending counts.

The brief-assignment review was read-only; this release does not alter assignment settings or existing assignments.
