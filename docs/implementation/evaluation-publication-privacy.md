# Evaluation publication and participant wording

Evaluation workers prepare a private assessment. Publication releases the complete
result: decision, scores, feedback and participant notifications. A proposal with
six scores of at least 3/5 is approved on publication; warmup requires at least
2/3 on all seven criteria. Existing non-learning team eligibility rules still apply.
Certification remains a requirement for the final build stage.

Submitting a proposal continues to open warmup and the evaluation step immediately.
Mentor access requires published proposal approval. Final build access additionally
requires published warmup success and learning completion.

## Released results and revisions

`Evaluation.publishedResult` stores an immutable released snapshot separately from
the mutable staff assessment. Human edits remain private until republished. All
participant submission endpoints, the roadmap, evaluation detail and leaderboard
use released results. Version, brief assignment and warmup exercise checks prevent
obsolete results from being reused. Explicit withdrawal removes the released
result and its decision, while retaining an audit copy and all submitted work.

Non-staff portals use neutral evaluation/review wording. Their responses exclude
AI/human attribution, evaluator identities, provider information and internal stage
prompts. Existing generated approval notes and notifications are neutralized when
read. Model feedback instructions use the same neutral wording, without claiming
that a human performed the assessment. AI programme branding, subject-matter
criteria and participant project descriptions are preserved. Staff retain the
full AI assessment, activity, errors and cost information.

## Migration

`1797864000000-EvaluationPublishedResult.ts` adds the released snapshot, preserves
current published results and audits the withdrawal of prematurely released,
unpublished proposal decisions. Associated in-app decision notices are withdrawn;
already delivered messages cannot be recalled. Affected build clocks are reset so
teams are not penalized for waiting for publication. Assessment scores and authored
submission data remain intact. Repeating the correction does not duplicate audits
or replace existing released snapshots.

The earlier warmup data migration adds the new nullable column if missing when
replayed against a fresh database, because it runs shared helpers with current
entity mappings. Existing deployments receive the column through the new migration.

## Verification

Regression coverage includes private versus published participant responses,
publication decisions, notifications, mentor/build gates, per-criterion human
edits, immutable releases during editing, withdrawal, stale versions and brief
assignments, concurrency, historical correction and idempotence. Browser coverage
checks participant statuses and published feedback alongside staff assessment tools.
