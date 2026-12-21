# Warmup assessment publication

Warmup has seven criteria, each scored from 0 to 3. A team passes only when
every criterion scores at least 2. An overall percentage cannot compensate for
a criterion below the pass mark.

An AI assessment is sufficient. Staff may alternatively start a human assessment
from Submissions Review. When both exist, a human score replaces the AI score for
that criterion; unreviewed criteria retain their AI score. A human-only assessment
must cover all seven criteria.

Publication applies the warmup decision and releases the result to participants.
There is no separate mandatory live-review approval. A failing publication returns
the submission with criterion feedback and a correction allowance. A passing
publication completes warmup and allows the programme to advance, subject to the
remaining proposal approval and learning requirements for the final build stage.

Staff can edit published results. Saving human scores creates an unpublished
revision; the previous stage decision remains effective until staff explicitly
republish. Republication reapplies the resolved criterion scores, including a
deliberate zero. Saved submission content is preserved if a revised assessment
no longer passes.

## Evidence and migration safeguards

Assessments snapshot the submission version, brief assignment, deployment URL,
repository URL and exercise configuration. Revised submissions, replacement brief
assignments and changed exercises require a fresh assessment. Workers, reviewers
and publishers serialize writes using team and evaluation locks.

`1797854400000-WarmupEvaluationContext.ts` adds the assessment snapshot column and
backfills only results whose existing feedback establishes the current evidence.

`1797854400001-ApplyPublishedWarmupDecisions.ts` applies this policy to previously
published, current warmup results that were waiting for mandatory live review.
It records each decision in the audit log, is idempotent, preserves completed live
reviews, and never publishes unreleased results. Teams newly qualifying for build
receive their allowance from the policy correction rather than an old publication
date. Unverifiable or obsolete assessments are skipped for staff review.

## Validation

PostgreSQL regression coverage exercises AI-only, human-only and mixed decisions;
high totals with an insufficient criterion; edits and republication; remaining
build gates; stale submissions and repeated brief assignments; concurrency;
correction windows; and migration idempotence and evidence checks. Browser checks
cover desktop and mobile publication and subsequent human revisions.
