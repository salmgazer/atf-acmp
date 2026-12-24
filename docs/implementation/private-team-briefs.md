# Private team briefs and partner replacement correction

Requested 24 December 2026. Release order: tested code to staging and production,
verify both releases, then apply the audited production correction, and only
then deliver personalised email and in-app notices.

- [x] Remove public sharing from team-brief forms and enforce ownership in APIs.
- [x] Exclude team-origin briefs from automatic and staff-selected allocation.
- [x] Balance equally suitable partner allocations across briefs and verticals.
- [x] Preserve completed warmup submissions and assessments with scoped carryover.
- [x] Archive/reset affected proposals and grant seven days after replacement.
- [x] Preview and transactionally correct only current cross-team assignments.
- [x] Leave unsuitable/unmatched teams unassigned and report staff follow-up.
- [x] Deliver personalised notices from the approved no-reply sender, with replies to Samuel with durable delivery tracking.
- [ ] Verify migrations, regression tests, staging and production releases.
- [ ] Apply production data correction and verify invariants before delivery.
- [ ] Verify email/notification outcomes and update the scope workbook.

The creating teams retain their own briefs. Original proposal/evaluation data is
archived before reset. Completed warmup scores, publication snapshots, evidence
and submission versions are not rewritten. Carryover is tied to the exact old
submission and the new assignment so it cannot apply after another reassignment.

Maintenance commands (in the verified API image):

```sh
node scripts/correct-private-team-briefs.cjs --cohort UUID --actor UUID
node scripts/correct-private-team-briefs.cjs --cohort UUID --actor UUID --apply --snapshot HASH
node scripts/correct-private-team-briefs.cjs --actor UUID --verify --batch UUID
node scripts/correct-private-team-briefs.cjs --actor UUID --release --batch UUID
# Wait for email_sent_at on every active notice; then release in-app notices.
node scripts/correct-private-team-briefs.cjs --actor UUID --release-in-app --batch UUID
```

Both delivery phases use a PostgreSQL outbox and record their release in the audit
log. Applying the correction does not activate either phase. Failed deliveries
remain visible and retry with the same provider identity. A completed email is
not replayed when an in-app notification retries.

Local validation: 1,592 API tests passed against PostgreSQL (12 Redis-dependent tests skipped locally); type checks, lint and production builds passed. The full browser run passed 568 unaffected cases; after fixing legacy draft loading, all 61 programme-workflow browser cases passed, including the carryover case. CI also runs the Redis-dependent checks.

Sender approved by Salifu: noreply@atfchallenge.org. Reply-To and contact: samuel@africantechnologyforum.org.
