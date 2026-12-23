# Warmup evidence failures and unscored historical results

Investigated 23 December 2026. Production's active cohort had 22 current warmup
evaluations with neither AI nor human scores but a completed, 100% job. Fourteen
had failed the public HTML check, seven had unavailable repository source, and
one exceeded the redirect limit. The worker swallowed the evidence failure or
continued without source, created an empty result and marked the job completed.
Fourteen submissions awaited approval; eight had an older automatic evidence-only
rejection. Neither condition was a completed assessment.

- [x] Evidence failures end as failed jobs with a recorded reason. They do not
  create empty results or make a pass/rejection decision. Existing results remain.
- [x] Transient network, HTTP 408/425/429 and server failures retain bounded queue
  retries; invalid evidence requires staff retry after correcting the evidence.
- [x] Only an actual scored warmup can be saved as completed/awaiting publication.
- [x] Staff list/detail use the latest job state instead of treating absent scores
  as permanently pending. A failed detail offers activity, retry and Human Score.
- [x] Retry refreshes detail/list state and continues to respect independent queue
  activation, submission-version checks, and publication controls.
- [x] PostgreSQL regressions cover deployment/source failures, transient retries,
  fresh retry success, human fallback, repair preview/idempotence, audit history,
  stale versions/assignments, newer jobs, staff decisions and released results.
- [x] Browser checks cover failure display, publication disabled without scores,
  human review, retry and updated queue state on desktop/mobile.

## Production repair

`scripts/repair-unscored-warmup.cjs` is a separate maintenance script; no schema
migration is required. Preview is read-only. Apply requires an explicit cohort
and the exact previewed job IDs, locks and rechecks the records, and commits all
changes and audit/activity entries together. It is safe to repeat with an empty
expected set after correction. A changed candidate set aborts the transaction.

The script only corrects current, unscored, unpublished warmup results with a known
evidence error and a completed latest job. It marks that job failed and restores
the submission to submitted so normal retries can select it. An old automatic
rejection is eligible only with its exact evidence reason, no staff reviewer or
rejection timestamp, no positive score, and no attributed rejection audit. Staff
rejections, scored/released work, changed submissions and newer jobs are excluded.

Submission content, URLs, files, versions, original submission times, evaluation
records, deadlines and queue activation are preserved. No job is enqueued, no
provider is called and no participant notification is sent by this repair.

## Verified production outcome

- [x] Applied on 23 December 2026, using the version-controlled repair from
  commit `6aef5f8`, after a read-only preview and local PostgreSQL verification.
- [x] Corrected 22 jobs and submissions: 14 pending-approval placeholders and
  eight automatic evidence-only rejections. Every correction has its own audit
  entry and evidence-unavailable activity event.
- [x] Live API verification at 07:17 UTC confirmed all 22 failed jobs and retryable
  submissions, with unchanged submission versions, evidence links, assessment
  data and publication state. The warmup queue had 138 completed and 22 failed
  current attempts; zero waiting/active attempts. No jobs were created by repair.
- [x] Final checks: 191 API tests passed (one Redis-dependent check skipped), 13
  desktop/mobile browser checks passed, all workspace type checks passed, API/web
  builds passed, lint had no errors (existing warnings remain).
- [ ] Deploy and verify API 0.1.56 / web 0.2.15 on staging and production.
  Release initiated 23 December 2026; the production data repair was already
  applied and verified independently.
