# Analytics & Reports

Implementation: `/staff/reports`. Existing `/staff/dashboard/analytics` bookmarks open the same screen. The staff navigation and dashboard link to Reports. No change to participant, partner or mentor portal access.

## Contract and scope

The signed **11 August 2026 Statement of Work, section 2.1**, includes real-time dashboards/KPIs, team count, stage progression, dropout reporting, a performance heatmap and date filtering. This feature is the programme reporting deliverable. It is not added as a new charge in the out-of-scope workbook. Summaries of previously added workflows do not create a second charge for those features.

## Report areas

| Area | Evidence and follow-up |
| --- | --- |
| Programme overview | Unique participants, onboarding rate, exclusive current stages, confirmed team membership, final submissions, country outcomes, country/sector performance, attention list and team/lead links. |
| Participants & learning | Full register, country/import group/institution/gender breakdowns, learning completion and missing certificate IDs, explicit opt-outs and final-build learning gaps. |
| Formation & builders | Shared formation reasons, pending request ages and lead contacts, confirmed/unconfirmed/potential builders regardless of proficiency, preferred languages and roles. No preview/finalization is run. |
| Briefs & partners | Actual allocation capacity, private team-created briefs kept separate, country/sector demand indicators, missing classifications, partner sign-in evidence and scheduled brief events. |
| Stages & deadlines | Current-context effective clocks, overdue/due-in-48h team actions, extension history, submission-ready opportunities and submission flows. Submitted work awaiting review is not an overdue participant action. |
| Evaluations & spend | Official published snapshots, criterion-level passes, unpublished backlog, independently activated queues, latest job attempt per team/stage, model spend and token ledger including retries. |
| Mentorship & payments | Chosen team capacity, active connections, eligible teams without mentors, booked-call outcomes and earnings from completed booked calls only. Completed payments follow the session IDs covered. |
| Engagement & outcomes | Successful recorded participant writes and weekly distinct participants, 14-day follow-up list, and programme completion by competition country. Absence of logs is not dropout. |

## Consistent scoping

- One selected cohort, including non-active cohorts. All four staff roles may read and export; non-staff roles are denied.
- Country means participant residence, confirmed team member representation, or brief/partner country. Mentor country is not stored, so country filtering uses connected teams. Team representations overlap across countries and must not be added as unique teams.
- Sector matches the assigned brief or a member's first/backup sector preference, with the same sector aliases used by matching. Supply/demand counts are diagnostic, not a promise of assignment.
- A stage filter uses the **current earliest unfinished stage**, through the same `teamProgrammeProgress` calculation as the Teams page. Warmup may be available in parallel while a proposal is awaiting approval.
- Import groups apply only to participant, formation, builder and engagement reports. They do not assign a group to teams.
- UTC dates filter labelled activity flows: new participant records, submitted-at events, scheduled brief events, bookings and AI calls. Current counts, outcomes and balances are not historical as-of-date reconstructions.
- Report/export snapshots include timestamp and filters. The client refreshes once a minute; the server shares a short-lived snapshot (15 seconds, at most four cached scopes) for summary, pages and exports.

## Outcomes and denominators

Official results come from immutable current-context published snapshots. Human draft amendments do not change published reports before republishing. Proposal passes require every criterion >=3/5; current warmup passes require every criterion >=2/3 with published human overrides where supplied. Missing or unsupported legacy scores remain unknown.

Pending membership is not confirmed membership. Participant and builder numbers are distinct records, and stage totals are mutually exclusive. Explicit opt-outs are shown as the count and percentage of scoped participants, independently of team disqualification or missing activity.

Submission readiness covers submission-requiring stages, not every team multiplied by every stage. Submitted work includes pending approval. Final build prerequisite readiness also requires learning completion and published proposal/warmup approval. Passive stages do not create submission opportunities.

Available partner places use actual active assignments across the whole cohort, even when the reporting filter selects a subset of teams. Team-origin briefs never contribute to shared supply.

## Read-only data access and exports

`GET /api/admin/reports` returns metrics, charts and five preview rows per table. `GET /api/admin/reports/rows` provides validated page/limit/search. `GET /api/admin/reports/export` returns either a summary PDF, summary CSV, or every filtered row of a selected report. CSV cells are quoted and protected against spreadsheet formula injection. Export does not require mutation permissions.

Data is read in a PostgreSQL `REPEATABLE READ`, `READ ONLY` transaction with a bounded query count independent of the number of country/sector cells. Reads never reconcile or persist clocks, create assignments, queue evaluations, send communications or alter publication.

No migration is needed: all metrics use existing production entities and telemetry tables. The integration regression runs the entire existing migration chain against a fresh disposable database before exercising report queries.

## Coverage limits

Rolling deadline reports use stored clocks for the current brief context, including extensions. A missing stored clock is unknown and is disclosed; reporting does not manufacture a date or mutate a team's schedule. Learning reflects manual imports and includes the latest known import timestamp.

No historical state is invented. Email opens, actual meeting attendance, real-world verified impact and historical ranking-at-assignment attribution are not inferred from today’s records. Spend is estimated USD using recorded provider usage; unpriced calls remain unknown and retries remain included. Mentor balances follow current configured rates, as on the payments page, and are not an accounting ledger.

## Validation

- Calculation regressions cover country normalization and distinct membership; participant-only group scope; named/legacy sectors; beginner and potential builders; activity-period semantics; published snapshots and draft amendments; per-criterion passes; stale submission contexts; overdue/current-context clocks; private brief exclusion and real capacity; opt-outs; null costs; completed booked calls and scoped payments; all-row CSV export/formula protection; PDF generation and pagination.
- HTTP tests cover all permitted staff roles, forbidden portal roles, query validation, page limits, download headers and GET-only endpoints.
- Database tests use real entities/migrations, confirm latest successful attempts replace historical failures, exclude another cohort's mentors/partners, retain partners without briefs, load only skinny submission content, and prove report reads leave team records unchanged.
- Browser tests exercise all eight areas, filters, date bounds, participant links, search, pagination, CSV/PDF downloads, empty/error recovery, old URL compatibility and mobile overflow.
