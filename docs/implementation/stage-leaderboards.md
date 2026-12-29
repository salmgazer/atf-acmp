# Stage leaderboards — 29 December 2026

- [x] Participant and staff tabs for each evaluation stage, plus overall ranking.
- [x] Published, current-submission results only; unpublished amendments leave the previous published score unchanged until republished.
- [x] Equal displayed scores share competition positions: 1, 1, 3. Names and evaluation times never decide position. Team IDs only stabilize row display within a tie.
- [x] Teams awaiting a published result have no score or position, rather than a fabricated zero. A published score of zero remains a real scored result.
- [x] Staff cohort selection, team-name search, country/vertical filters, pagination and export of all filtered rows.
- [x] Participant “My team’s country” toggle and a pinned own-team position, including teams outside the current page.
- [x] Public/internal-only and scores-visible/ranks-only settings remain supported.
- [x] Accessible keyboard tabs and a responsive table, with a staff navigation entry.
- [x] Database, service and browser regressions; API/web builds and type checks.
- [x] Release authorized: web 0.2.20 / API 0.1.61; simultaneous staging and production deployment requested. Live rollout verification is recorded separately.

## Ranking scope

Each selected evaluation stage is ranked independently from its published final score, rounded to the same two decimal places shown in the interface. Partial human overrides are already resolved by evaluation publication. Draft assessments, obsolete submission versions, replaced proposal contexts and invalidated warmup evidence cannot contribute. Authorized warmup carryover uses the existing publication/context checks.

The country filter uses the team's competition country, not the nationality of the participant opening the page or every represented member country. For older teams without a competition country, the existing confirmed-member primary country is used as a fallback. A participant's own-country button uses the team's country, not their personal profile country.

Country and vertical filters define the ranked population. Search is applied after ranking, so searching for one team does not give it first place. Pagination likewise never renumbers standings or separates tied positions. The own-team card uses the selected stage and country/vertical scope. Pending join requests do not count as confirmed membership or activate an own-team highlight.

## Overall ranking

The final programme formula is not agreed and is not needed until March/April 2027. Overall returns an explicit `overall_pending` state, with no calculated positions or scores. It does not reuse the old stage-weighted average, apply missing scores as zero, or turn itself on on a hardcoded date. Certificate generation consequently receives no invented overall rank or score.

## Data and visibility

No schema migration or data correction is required. Stage names/IDs, standings and totals share a typed API/portal contract. The public response contains no evaluation provider fields, internal assessment details or feedback. Public/internal visibility and score hiding are enforced in the API, including the own-team rank endpoint. All four staff roles may read and export any cohort; only super admins and programme managers can change visibility settings.

Only configured evaluation stages or stages with published evaluation history appear. Historical stages with zero overall weight remain valid individual-stage tabs. No programme records are changed when viewing standings. Staff CSV exports cover all matching rows, preserve positions and protect spreadsheet cells against formula injection.

## Verification

The full local API suite passed 1,667 tests; 12 Redis-only checks were skipped because this work does not use Redis. This includes 11 leaderboard rule tests, five new real-database cases, publication/carryover regressions, and updated legacy leaderboard integration coverage. A final targeted run passed all 12 leaderboard rule tests, including participant-safe evaluation labels. All 11 targeted browser/navigation checks passed. Visual inspection covered staff desktop and participant mobile layouts. Existing unrelated lint warnings remain; changed code is checked separately.

Leaderboard management and its public/internal visibility were already included in SOW 2.1. This completes the existing deliverable without adding a new out-of-scope charge.
