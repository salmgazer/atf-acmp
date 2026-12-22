# Independent evaluation stage controls

Each AI-evaluated stage has a durable activation record keyed by its stage UUID and validated against its cohort. Proposal, warmup and final MVP queues can remain active together. Starting or pausing one stage never deactivates another stage or pauses the shared BullMQ transport. A paused stage cannot claim new work; attempts already processing may finish.

The migration preserves the legacy selected stage and its active/paused state, without activating other stages or deleting jobs. Recovery uses a separate pagination cursor for each active stage. Activation survives API restarts; retry/requeue and automatically queued proposals still require their own stage activation. Warmup never starts proposal evaluation as a dependency.

Staff see all configured AI stage queues for the selected cohort with individual controls and current-attempt counts. Historical failures superseded by a retry are excluded. Table stage filters do not change queue activation. Queues continue to share the existing worker capacity; this release does not increase worker concurrency or provider limits.

Validation includes legacy migration replay, simultaneous proposal/warmup/final activation, single-stage pause, scope validation, restart recovery, recovery beyond 100 records, held dependencies and desktop/mobile browser controls. Original publication and evaluation filters remain covered by regressions.
