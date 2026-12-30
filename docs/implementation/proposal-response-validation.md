# Proposal response validation — 30 December 2026

- [x] Investigated Team 81's production proposal attempts without altering programme records. The latest three attempts reached the provider, then failed in `scoreAgainstRubric` with `Score is outside the configured rubric`. The generic parsing wrapper obscured this error. Raw provider responses were not retained, so the individual mismatched field could not be recovered.
- [x] Require a structured response for proposal scoring, keyed by the six exact criterion IDs. Names and maximum scores come from the server's rubric rather than provider-supplied metadata.
- [x] Preserve decimal proposal scores, the existing weighting and pass rule. Warmup retains its whole-number requirement.
- [x] Reject missing/unknown criteria, invalid scores and missing explanations with controlled, criterion-specific job diagnostics. Do not expose raw provider output or JSON parser snippets.
- [x] Verify that valid legacy-format scores and the new response format produce the same stored assessment. Existing successful published/unpublished evaluations and approved proposals are not automatically re-enqueued or changed.
- [x] Reproduce the regression against the previous implementation. All 123 targeted tests pass after the fix, including proposal response validation, successful-result preservation, warmup scoring, provider metering, job handling and staff guidance. API type-check, lint and production build pass.
- [ ] Optional live provider verification with Team 81's evidence. Automatic approval review requires explicit permission for this additional disclosure and usage charge; local tests use synthetic provider responses.
- [ ] Deploy when requested. No production jobs have been re-enqueued and no results have been saved or published during this fix.

No database migration, data correction, rubric version change or re-evaluation of successful results is required. Stored assessment shapes and publication rules are unchanged. This is a repair to the existing evaluation feature, with no additional out-of-scope fee.
