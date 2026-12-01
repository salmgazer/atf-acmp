# Partner brief assignment notifications

Confirmed team members receive an in-app and push notice when a partner-origin brief is assigned. No email is added. Team-created briefs are excluded, including team briefs shared with other teams. Builder confirmation and language proficiency are not notification gates.

- [x] Queue recipient records in the same transaction as manual and automatic brief assignment.
- [x] Cover the retained legacy formation assignment paths without enabling brief assignment during team formation.
- [x] Deduplicate by team, brief, participant and exact assignment event; preserve PostgreSQL timestamp precision for legacy assignments.
- [x] Persist pending delivery in PostgreSQL and resume after restart; use stable notification/provider IDs.
- [x] Respect independent in-app/push preferences and defer pushes during quiet hours.
- [x] Recheck the current brief, membership, account and cohort before delivery; cancel stale notices.
- [x] Add a staff preview and explicit confirmation for historical assignments. Migrations never broadcast historical notices.
- [x] Exclude recipients already requested for the same assignment and limit enqueueing to the reviewed participant IDs.
- [x] Link previewed teams and briefs to their staff detail pages; show queue/failure history.
- [x] Add database, permission, provider-idempotency and browser regressions.

## Staff flow

Open **Teams → Assign briefs** (`/staff/matching`), select the cohort, then choose **Notify assigned teams**. Review the team/brief links and recipient counts, and choose **Send assignment notifications**. Cancelling sends nothing. If membership, assignments or earlier requests change, reload the preview before confirming. The result is the number of notices queued, rather than an assertion that every device received a push. Already queued notices are not duplicated.

New assignments create their own delivery requests automatically. A new assignment event may generate another notice; assigning the same brief again without changing its assignment event does not. Current members added after an earlier assignment can be included in a subsequent reviewed historical notification run.

## Migration and delivery

`1796133600000-BriefAssignmentNotices` adds only the durable delivery table and its due-job index. Existing assignments remain untouched and no historical notices are queued by migration. Keep the additive migration if rolling back application code so delivery history cannot be lost.

The worker checks pending records at startup and every 30 seconds. A PostgreSQL advisory lock serializes replicas, and each request uses its persisted UUID for in-app and provider idempotency. Quiet hours and temporary push failures are deferred in five-minute increments with bounded attempts. Recipients who leave, opt out, are deactivated, lose their assignment, or belong to an archived cohort do not receive pending notices. Historical requests require Super Admin or Program Manager access and are audited.

Notification links use the environment's configured `FRONTEND_URL` and open the participant brief detail page. No new environment values are required.
