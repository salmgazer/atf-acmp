# Brief assignment corrections

- [x] Replace greedy allocation with maximum-cardinality, maximum-score allocation and optional distribution tie-breaking.
- [x] Use current first-choice/backup sector answers, preserving legacy vertical preferences.
- [x] Preserve country-union rules, own-brief exclusions and existing assignments, without builder-confirmation or Python gates.
- [x] Add versioned preview IDs and team/brief snapshots; revalidate before writing.
- [x] Align capacity calculations and exclude disqualified teams from occupied slots.
- [x] Add staff presets and controls for interests/skills, ranked-only versus fallback, sector restrictions, minimum fit and team selection.
- [x] Allow individual exclusions and show full finalization failures and per-team unmatched reasons.
- [x] Strengthen automated tests, including real database/concurrency and rolling-stage behavior.
- [x] Complete type checks, lint, production builds and browser tests.
- [ ] Deploy this follow-up when authorized; the earlier API 0.1.24/web 0.1.29 deployment remains separate.

Builder confirmation, proficiency and programme groups do not determine eligibility for partner brief assignment. Allocation optimizes the number of teams served first, then fit/preferences, then optional balance among equally suitable solutions. Ranking, country and capacity changes after preview are checked at finalization rather than silently applying an outdated plan.

Staff use **Configure → Use these settings → Run Matching → review/exclude matches → Finalize Assignments**. Presets include balanced fit, ranked briefs only, sector/interests first, and required sector alignment. Staff can select all eligible teams, teams with current rankings, or teams without them. They can also adjust weights, minimum fit and a teams-per-brief ceiling. The ceiling cannot increase a brief's real capacity. Scores and their contributions are normalized to 100 for the chosen settings; they are fit scores, not success probabilities.

The new sector answers contribute even when legacy programme-vertical fields are empty. Interests can match the brief's sector even if imported briefs have no tags. Legacy vertical preferences continue to work. Private team briefs remain private; explicitly shared team briefs can participate in the pool.

Finalization requires the exact versioned preview ID. Team roster/preferences and brief content/country/capacity snapshots are checked again. Stale or failed assignments are reported in full. A replacement preview closes the confirmation dialog and requires explicit review. Completed preview IDs are marked individually after the database commit, so finishing an old run cannot erase a newer preview. Manual/automatic capacity decisions share row locks and exclude disqualified teams consistently.

No schema migration is needed: this change uses existing profile fields and temporary preview-cache metadata. API 0.1.25 and web 0.1.30 include these follow-up changes. Previously cached previews from the old assignment policy are deliberately discarded; staff must run a fresh preview.

Validation includes exhaustive enumeration of small allocation scenarios, the cross-country scarcity counterexample, explicit false-option validation, current-roster changes, simultaneous preview requests, manual/automatic capacity contention, multi-team finalization to one brief and real rolling proposal clocks. A local benchmark assigned 400 synthetic teams across 75 briefs (30,000 candidate pairs) in about 405 ms. All 42 targeted browser scenarios passed across the final assignment/formation/access runs; all 19 loading/control cases were rerun on the final build. Both production builds, workspace type checks and changed-file lint passed; existing API lint warnings remain.

The final clean PostgreSQL/Redis run passed **all 1,131 API checks across 80 suites**, with zero failures or skips. Temporary regression databases contain synthetic data only; no production assignments or real emails were created by these tests.

The prior API 0.1.24/web 0.1.29 release completed on staging and production. Production read-only browser verification confirmed the matching loading fix and partner onboarding visibility without assigning briefs or sending emails. This follow-up branch is separate and has not been deployed.
