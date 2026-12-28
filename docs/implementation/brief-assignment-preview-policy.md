# Brief assignment preview compatibility — 28 December 2026

## Confirmed cause

Production Web 0.2.18 and API 0.1.59 were both running the latest `main` release, `32fca16`. The saved preview endpoint returned HTTP 200 with the current `partner-only-brief-assignment-v3` policy, 82 proposed matches, the correct cohort and valid statistics/date fields. The portal validator still required `brief-assignment-v2`, so it rejected the response and disabled matching. Independent capacity and eligibility requests continued to populate the summary cards.

The partner-only assignment policy changed the API identifier without updating the portal or its browser fixtures. Those fixtures continued to supply the old identifier, masking this incompatibility.

## Correction

- [x] Export one `BRIEF_ASSIGNMENT_POLICY_VERSION` from the shared package and use it in API preview generation, retrieval/finalization checks and portal validation. Its value remains the current partner-only policy.
- [x] Use current-policy responses in assignment browser scenarios, including own-brief exclusion and explicit finalization.
- [x] Retain strict rejection of legacy and unknown policies, malformed previews and premature finalization.
- [x] Assert the current policy in the assignment service regression.
- [ ] Deploy when authorized.

No migration, assignment changes, cache deletion or new matching run is required by this correction. Production investigation used authenticated reads only; it did not finalize assignments or send notices.

Validation reproduced the same error locally before the correction using the current API policy. After the fix, all 24 assignment service/solver tests and 31 targeted browser checks passed. The browser checks cover loading/configuration/finalization, stale-policy rejection and team-created brief exclusions. The shared package and production web builds, API type checks, and changed web/test lint checks also passed. This repairs the existing feature and adds no scope charge.
