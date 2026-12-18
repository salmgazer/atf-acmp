import "reflect-metadata";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import * as path from "path";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { Queue, Worker, QueueEvents } from "bullmq";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Stage, StageType, Submission, SubmissionStatus } from "@/database/entities/stage.entity";
import { Team, TeamMember } from "@/database/entities/team.entity";
import { Evaluation, EvaluationJob, EvaluationJobStatus as Status } from "@/database/entities/evaluation.entity";
import { EvaluationQueueControl } from "@/database/entities/evaluation-queue-control.entity";
import { EvaluationsService } from "@/modules/evaluations/evaluations.service";
import { RequeueEvaluationJobsDto } from "@/modules/evaluations/dto/evaluation.dto";
import { EvaluationProcessor } from "@/modules/evaluations/evaluation.processor";
import { proposalEvaluationContext } from "@/modules/evaluations/proposal-evaluation";

const url = process.env.ACMP_TEST_DATABASE_URL;
(url ? describe : describe.skip)("Evaluation job re-enqueueing", () => {
  let db: DataSource, service: EvaluationsService, cohort: Cohort, warmup: Stage, proposal: Stage;
  const queue = { add: jest.fn(), getJob: jest.fn(), pause: jest.fn(), resume: jest.fn() };
  beforeAll(async () => {
    const target = new URL(url!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(target.pathname) || !["localhost", "127.0.0.1"].includes(target.hostname)) throw new Error("Disposable local database required");
    db = await new DataSource({ type: "postgres", url, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await db.runMigrations();
    service = new EvaluationsService(db.getRepository(Evaluation), db.getRepository(EvaluationJob), db.getRepository(Submission), db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(Stage), queue as any, {} as any);
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  beforeEach(async () => {
    queue.add.mockReset().mockResolvedValue({}); queue.getJob.mockReset().mockResolvedValue(null);
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    warmup = await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: "warmup", number: 4, name: "Warmup", type: StageType.MIXED, isActive: true, requiresAiEvaluation: true, deadline: new Date("2040-01-01") });
    proposal = await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: "proposal", number: 3, name: "Proposal", type: StageType.MIXED, isActive: true, requiresAiEvaluation: true, deadline: new Date("2040-01-01") });
    await db.manager.upsert(EvaluationQueueControl, { id: "global", isActive: true, cohortId: cohort.id, stageId: warmup.id }, ["id"]);
  });
  async function fixture(status: Status, stage = warmup) {
    const team = await db.getRepository(Team).save({ cohortId: stage.cohortId, name: randomUUID(), inviteCode: randomUUID().slice(0, 8) });
    const submission = await db.getRepository(Submission).save({ teamId: team.id, stageId: stage.id, status: SubmissionStatus.SUBMITTED,
      content: {}, submittedAt: new Date("2026-12-17T10:00Z") });
    const job = await db.getRepository(EvaluationJob).save({ cohortId: stage.cohortId, stageId: stage.id, teamId: team.id, status, attempts: 3, maxAttempts: 3,
      error: "Synthetic original error", errorStack: "Synthetic original trace", createdAt: new Date("2026-12-18T10:00Z") });
    return { team, submission, job };
  }
  it("re-enqueues every failed/cancelled team across more than one UI page, retaining old history and stage scope", async () => {
    const records = [];
    for (let i = 0; i < 28; i++) records.push(await fixture(i % 2 ? Status.FAILED : Status.CANCELLED));
    const otherStage = await fixture(Status.FAILED, proposal);
    const anotherCohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    const anotherStage = await db.getRepository(Stage).save({ ...warmup, id: randomUUID(), cohortId: anotherCohort.id });
    const otherCohortJob = await fixture(Status.FAILED, anotherStage);
    expect(await service.requeueJobs({ cohortId: cohort.id, stageId: warmup.id })).toEqual({ queued: 28, skipped: 0, failed: 0 });
    expect(queue.add).toHaveBeenCalledTimes(28);
    expect(queue.add.mock.calls.every(call => call[1].stageId === warmup.id && call[1].cohortId === cohort.id)).toBe(true);
    for (const record of records) {
      const old = await db.getRepository(EvaluationJob).findOneByOrFail({ id: record.job.id });
      expect(old.status).toBe(record.job.status); expect(old.attempts).toBe(3); expect(old.errorStack).toBe("Synthetic original trace");
      const next = await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: record.team.id, status: Status.PENDING });
      expect(next.id).not.toBe(old.id); expect(next.attempts).toBe(0); expect(next.maxAttempts).toBe(3);
    }
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: otherStage.job.id })).status).toBe(Status.FAILED);
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: otherCohortJob.job.id })).status).toBe(Status.FAILED);
    expect(await service.requeueJobs({ cohortId: cohort.id, stageId: warmup.id })).toEqual({ queued: 0, skipped: 0, failed: 0 });
  });
  it("skips superseded work, drafts, already assessed work and repeated historical failures", async () => {
    const newer = await fixture(Status.FAILED);
    await db.getRepository(EvaluationJob).save({ ...newer.job, id: randomUUID(), status: Status.COMPLETED, createdAt: new Date("2026-12-18T11:00Z") });
    const draft = await fixture(Status.CANCELLED);
    await db.getRepository(Submission).update(draft.submission.id, { status: SubmissionStatus.DRAFT });
    const scored = await fixture(Status.FAILED);
    await db.getRepository(Evaluation).save({ teamId: scored.team.id, stageId: warmup.id, cohortId: cohort.id, aiEvaluatedAt: new Date("2026-12-18T11:00Z") });
    const multiple = await fixture(Status.FAILED);
    await db.getRepository(EvaluationJob).save({ ...multiple.job, id: randomUUID(), status: Status.CANCELLED, createdAt: new Date("2026-12-18T11:00Z") });
    expect(await service.requeueJobs({ cohortId: cohort.id, stageId: warmup.id })).toEqual({ queued: 1, skipped: 2, failed: 0 });
    expect(queue.add).toHaveBeenCalledTimes(1);
  });
  it("serializes simultaneous staff retries so only one replacement job is created", async () => {
    const { job, team } = await fixture(Status.FAILED);
    const outcomes = await Promise.allSettled([service.retryFailedJob(job.id), service.retryFailedJob(job.id)]);
    expect(outcomes.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(await db.getRepository(EvaluationJob).countBy({ teamId: team.id, status: Status.PENDING })).toBe(1);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });
  it("keeps a durable replacement when Redis delivery fails and recovers it later", async () => {
    const { job } = await fixture(Status.CANCELLED);
    queue.add.mockRejectedValueOnce(new Error("Synthetic Redis unavailable"));
    const replacement = await service.retryFailedJob(job.id);
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: replacement.id })).status).toBe(Status.PENDING);
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: job.id })).status).toBe(Status.CANCELLED);
    await service.dispatchPendingJob(replacement.id);
    expect(queue.add).toHaveBeenCalledTimes(2);
  });
  it("only retries the current unapproved proposal version and supports failed-only filtering", async () => {
    const ready = await fixture(Status.FAILED, proposal), stale = await fixture(Status.CANCELLED, proposal);
    const brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: "Synthetic problem", description: "Synthetic evidence", problemStatement: "Synthetic problem", expectedOutcomes: "Synthetic result", status: BriefStatus.APPROVED });
    for (const record of [ready, stale]) {
      await db.getRepository(Team).update(record.team.id, { briefId: brief.id, registeredAt: new Date() });
      const team = await db.getRepository(Team).findOneByOrFail({ id: record.team.id });
      await db.getRepository(Submission).update(record.submission.id, { status: SubmissionStatus.PENDING_APPROVAL, content: { briefId: brief.id } });
      const submission = await db.getRepository(Submission).findOneByOrFail({ id: record.submission.id });
      const proposalContext = proposalEvaluationContext(proposal, team, submission)!;
      expect(proposalContext).toBeDefined();
      await db.getRepository(EvaluationJob).update(record.job.id, { proposalContext });
    }
    await db.getRepository(Submission).increment({ id: stale.submission.id }, "version", 1);
    await db.manager.upsert(EvaluationQueueControl, { id: "global", isActive: true, cohortId: cohort.id, stageId: proposal.id }, ["id"]);
    expect(await service.requeueJobs({ cohortId: cohort.id, stageId: proposal.id, statuses: [Status.FAILED] })).toEqual({ queued: 1, skipped: 0, failed: 0 });
    expect(await service.requeueJobs({ cohortId: cohort.id, stageId: proposal.id, statuses: [Status.CANCELLED] })).toEqual({ queued: 0, skipped: 1, failed: 0 });
    const replacement = await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: ready.team.id, status: Status.PENDING });
    expect(replacement.proposalContext?.submissionId).toBe(ready.submission.id);
  });
  it("validates required stage/cohort and rejects successful or live statuses", async () => {
    expect(await validate(plainToInstance(RequeueEvaluationJobsDto, {}))).not.toHaveLength(0);
    for (const statuses of [[Status.COMPLETED], [Status.PROCESSING], [], [Status.FAILED, Status.FAILED]])
      expect(await validate(plainToInstance(RequeueEvaluationJobsDto, { cohortId: cohort.id, stageId: warmup.id, statuses }))).not.toHaveLength(0);
    await expect(service.requeueJobs({ cohortId: randomUUID(), stageId: warmup.id })).rejects.toThrow("Stage is not eligible");
  });
  it("holds both automatic proposals and warmups until their own stage is manually activated", async () => {
    const proposalJob = await fixture(Status.PENDING, proposal), warmupJob = await fixture(Status.PENDING);
    await db.manager.update(EvaluationQueueControl, { id: "global" }, { isActive: false });
    await service.dispatchPendingJob(proposalJob.job.id); await service.dispatchPendingJob(warmupJob.job.id);
    expect(queue.add).not.toHaveBeenCalled();
    await service.resumeQueue({ cohortId: cohort.id, stageId: warmup.id });
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add.mock.calls[0][1].stageId).toBe(warmup.id);
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: proposalJob.job.id })).status).toBe(Status.PENDING);
    queue.add.mockClear();
    await service.reconcilePendingJobs();
    expect(queue.add.mock.calls.every(call => call[1].stageId === warmup.id)).toBe(true);
    await service.pauseQueue();
    expect((await db.manager.findOneByOrFail(EvaluationQueueControl, { id: "global" })).isActive).toBe(false);
  });
  it("skips a warmup lacking a submitted current-brief proposal and never starts a proposal dependency", async () => {
    const pendingProposal = await fixture(Status.PENDING, proposal), pendingWarmup = await fixture(Status.PENDING);
    await db.getRepository(Stage).update(warmup.id, { requirements: { exerciseUrl: "https://example.test/exercise" } });
    const brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: "Synthetic problem", description: "Synthetic evidence", problemStatement: "Synthetic problem", expectedOutcomes: "Synthetic result", status: BriefStatus.APPROVED });
    await db.getRepository(Team).update(pendingWarmup.team.id, { briefId: brief.id });
    await db.getRepository(Submission).update(pendingWarmup.submission.id, { content: { briefId: brief.id } });
    const ai = { isAvailable: () => true, evaluateSubmission: jest.fn() };
    const processor = new EvaluationProcessor(db.getRepository(Evaluation), db.getRepository(EvaluationJob), db.getRepository(Submission), db.getRepository(Team), db.getRepository(Stage), ai as any, {} as any, {} as any, {} as any);
    const run = (job: EvaluationJob) => processor.process({ id: job.id, data: { evaluationJobId: job.id, teamId: job.teamId, stageId: job.stageId, cohortId: job.cohortId }, attemptsMade: 0, opts: { attempts: 3 }, moveToDelayed: jest.fn(), updateData: jest.fn() } as any);
    await expect(run(pendingProposal.job)).rejects.toThrow("bullmq:movedToDelayed");
    await run(pendingWarmup.job);
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: pendingWarmup.job.id })).status).toBe(Status.CANCELLED);
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: pendingProposal.job.id })).status).toBe(Status.PENDING);
    expect(ai.evaluateSubmission).not.toHaveBeenCalled();
    expect(await db.getRepository(Evaluation).countBy({ cohortId: cohort.id })).toBe(0);
  });

  (process.env.ACMP_TEST_REDIS_URL ? it : it.skip)("real workers hold the inactive proposal backlog while warmup runs, without consuming retries", async () => {
    const redis = new URL(process.env.ACMP_TEST_REDIS_URL!);
    if (!["localhost", "127.0.0.1"].includes(redis.hostname)) throw new Error("Disposable local Redis required");
    const connection = { host: redis.hostname, port: Number(redis.port || 6379) };
    const name = `acmp-stage-isolation-${randomUUID()}`;
    const realQueue = new Queue(name, { connection });
    const events = new QueueEvents(name, { connection });
    const pendingProposal = await fixture(Status.PENDING, proposal), pendingWarmup = await fixture(Status.PENDING);
    await db.getRepository(Stage).update(warmup.id, { requirements: { exerciseUrl: "https://example.test/exercise" } });
    const brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: "Synthetic problem", description: "Synthetic evidence", problemStatement: "Synthetic problem", expectedOutcomes: "Synthetic result", status: BriefStatus.APPROVED });
    await db.getRepository(Team).update(pendingWarmup.team.id, { briefId: brief.id });
    await db.getRepository(Submission).update(pendingWarmup.submission.id, { content: { briefId: brief.id } });
    const ai = { isAvailable: () => true, evaluateSubmission: jest.fn() };
    const processor = new EvaluationProcessor(db.getRepository(Evaluation), db.getRepository(EvaluationJob), db.getRepository(Submission), db.getRepository(Team), db.getRepository(Stage), ai as any, {} as any, {} as any, {} as any);
    const data = (job: EvaluationJob) => ({ evaluationJobId: job.id, cohortId: job.cohortId, stageId: job.stageId, teamId: job.teamId });
    let worker: Worker | undefined;
    try {
      await events.waitUntilReady();
      const held = await realQueue.add("evaluate", data(pendingProposal.job), { jobId: pendingProposal.job.id, attempts: 3, priority: 1 });
      const warmupRun = await realQueue.add("evaluate", data(pendingWarmup.job), { jobId: pendingWarmup.job.id, attempts: 3, priority: 10 });
      worker = new Worker(name, (job, token) => processor.process(job, token), { connection, concurrency: 1 });
      await warmupRun.waitUntilFinished(events, 10000);
      expect(await held.getState()).toBe("delayed");
      const heldAgain = await realQueue.getJob(held.id!);
      expect(heldAgain?.attemptsMade).toBe(0);
      expect(heldAgain?.data.heldForActivation).toBe(true);
      expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: pendingProposal.job.id })).status).toBe(Status.PENDING);
      expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: pendingWarmup.job.id })).status).toBe(Status.CANCELLED);
      expect(ai.evaluateSubmission).not.toHaveBeenCalled();
    } finally {
      await worker?.close(); await events.close(); await realQueue.obliterate({ force: true }); await realQueue.close();
    }
  }, 20000);
});
