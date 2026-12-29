import { evaluationFailureGuidance, legacyWarmupFailure } from "./evaluation-failure";
import { hasWarmupCarryover } from "@/common/services/warmup-carryover";
import { ReevaluationRequest } from "@/database/entities/reevaluation-request.entity";
import { releasedEvaluation, releasedForSubmission, snapshotEvaluation } from "@/common/services/evaluation-publication";
import { applyPublishedProposalDecision } from "@/common/services/proposal-publication";
import { NotificationTriggersService } from "@/modules/notifications/notification-triggers.service";
import { redactEvaluationLog } from "./evaluation-job-log";
import { CURRENT_EVALUATION_JOB } from "./current-job";
import { EvaluationQueueControl, evaluationScopeIsActive } from "@/database/entities/evaluation-queue-control.entity";
import { PROPOSAL_EVALUATION_RUBRIC } from "./proposal-evaluation";
import { EvaluationTelemetryService, SpendSummary } from "./evaluation-telemetry.service";
import { Interval } from "@nestjs/schedule";
import { randomUUID } from "crypto";
import { afterCommit, Transactional } from "@/common/decorators/transactional.decorator";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Stage } from "@/database/entities/stage.entity";
import { evaluationRubric, evaluationScoreView, finalEvaluationScore, resolvedEvaluationScores } from "@/common/services/evaluation-scoring";
import { applyPublishedWarmupDecision, sameWarmupEvaluation, warmupEvaluationContext, warmupScoreDecision } from "@/common/services/warmup-evaluation";
import { assertProposalReadyForWarmup, warmupConfigIsCurrent } from "@/common/services/team-workflow";
import { WARMUP_RUBRIC } from "./warmup-rubric";
import {
  Injectable,
  Optional,
  NotFoundException,
  BadRequestException,
  Logger,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, In, Not, IsNull, EntityManager, MoreThan } from "typeorm";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { PROPOSAL_REVIEW_RUBRIC_VERSION } from "@acmp/shared";
import { latestProposalEvaluationJob, PROPOSAL_REVIEW_STATUSES, proposalEvaluationContext, sameProposalEvaluation } from "./proposal-evaluation";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import {
  Evaluation,
  EvaluationJob,
  EvaluationJobStatus,
} from "@/database/entities/evaluation.entity";
import { Submission, SubmissionStatus } from "@/database/entities/stage.entity";
import { Team, TeamMember, TeamMemberStatus } from "@/database/entities/team.entity";
import {
  TriggerEvaluationDto,
  TriggerSingleEvaluationDto,
  RequeueEvaluationJobsDto,
  EvaluationStageScopeDto,
  EvaluationSpendBreakdownDto,
  EvaluationQueryDto,
  JobQueryDto,
  SubmitHumanScoreDto,
  QueueStatusResponse,
  EvaluationStatsResponse,
} from "./dto/evaluation.dto";
import {
  EVALUATION_QUEUE_NAME,
  EVALUATION_JOB_TYPES,
  DEFAULT_JOB_OPTIONS,
} from "./evaluation.constants";
import { EvaluationJobData } from "./evaluation.processor";
import { OneSignalService } from "@/modules/notifications/onesignal.service";

@Injectable()
export class EvaluationsService {
  private readonly logger = new Logger(EvaluationsService.name);
  private pendingCursors = new Map<string, string | null>();
  private proposalCursor: string | null = null;
  private recovering = false;
  private backfilling = false;

  constructor(
    @InjectRepository(Evaluation)
    private evaluationRepo: Repository<Evaluation>,
    @InjectRepository(EvaluationJob)
    private evaluationJobRepo: Repository<EvaluationJob>,
    @InjectRepository(Submission)
    private submissionRepo: Repository<Submission>,
    @InjectRepository(Team)
    private teamRepo: Repository<Team>,
    @InjectRepository(TeamMember)
    private teamMemberRepo: Repository<TeamMember>,
    @InjectRepository(Stage) private stageRepo: Repository<Stage>,
    @InjectQueue(EVALUATION_QUEUE_NAME)
    private evaluationQueue: Queue<EvaluationJobData>,
    private oneSignalService: OneSignalService,
    @Optional() private readonly telemetry?: EvaluationTelemetryService,
    @Optional() private readonly notificationTriggers?: NotificationTriggersService,
  ) {}

  // ============ Trigger Methods ============

  async triggerBatchEvaluation(dto: TriggerEvaluationDto): Promise<{ queued: number; skipped: number; jobs: EvaluationJob[] }> {
    const stage = await this.stageRepo.findOne({ where: { id: dto.stageId, cohortId: dto.cohortId } });
    if (!stage?.isActive || !stage.requiresAiEvaluation) throw new BadRequestException("Stage is not eligible for AI evaluation");
    if (dto.activate) await this.resumeQueue({ cohortId: dto.cohortId, stageId: dto.stageId });
    const allowed = stage.workflowKey === "proposal" ? PROPOSAL_REVIEW_STATUSES : stage.workflowKey === "warmup"
      ? [SubmissionStatus.SUBMITTED, SubmissionStatus.LATE] : stage.requiresManualApproval
      ? [SubmissionStatus.APPROVED, SubmissionStatus.EVALUATED] : [SubmissionStatus.SUBMITTED, SubmissionStatus.APPROVED, SubmissionStatus.LATE, SubmissionStatus.EVALUATED];
    const submissions = await this.submissionRepo.find({ where: { stageId: stage.id, status: In(allowed) } });
    const jobs: EvaluationJob[] = [];
    let skipped = 0;
    for (const submission of submissions) {
      if (dto.teamIds?.length && !dto.teamIds.includes(submission.teamId)) continue;
      if (stage.workflowKey === "proposal") {
        const job = await this.queueExistingProposal(submission.teamId, stage.id);
        if (job) jobs.push(job);
        else skipped++;
        continue;
      }
      const existing = await this.evaluationRepo.findOne({ where: { teamId: submission.teamId, stageId: stage.id } });
      if (existing?.aiEvaluatedAt) { skipped++; continue; }
      const pending = await this.evaluationJobRepo.findOne({ where: { teamId: submission.teamId, stageId: stage.id, status: In([EvaluationJobStatus.PENDING, EvaluationJobStatus.PROCESSING]) } });
      if (pending) { skipped++; continue; }
      jobs.push(await this.triggerSingleEvaluation({ teamId: submission.teamId, stageId: stage.id }));
    }
    return { queued: jobs.length, skipped, jobs };
  }

  async triggerSingleEvaluation(dto: TriggerSingleEvaluationDto): Promise<EvaluationJob> {
    const { teamId, stageId } = dto;
    const team = await this.teamRepo.findOne({ where: { id: teamId } });
    if (!team || team.status === "disqualified") throw new NotFoundException("Eligible team not found");
    const stage = await this.stageRepo.findOne({ where: { id: stageId, cohortId: team.cohortId } });
    if (!stage?.isActive || !stage.requiresAiEvaluation) throw new BadRequestException("Stage is not eligible for AI evaluation");
    if (stage.workflowKey === "proposal") {
      const job = await this.queueExistingProposal(teamId, stageId);
      if (!job) throw new BadRequestException("The proposal is already scored, queued, or no longer eligible for AI review");
      return job;
    }
    const submission = await this.submissionRepo.findOne({ where: { teamId, stageId } });
    const allowed = stage.workflowKey === "warmup" ? [SubmissionStatus.SUBMITTED, SubmissionStatus.LATE] : stage.requiresManualApproval
      ? [SubmissionStatus.APPROVED, SubmissionStatus.EVALUATED] : [SubmissionStatus.SUBMITTED, SubmissionStatus.APPROVED, SubmissionStatus.LATE, SubmissionStatus.EVALUATED];
    if (!submission || !allowed.includes(submission.status)) throw new BadRequestException("An eligible submitted or approved submission is required");
    const existing = await this.evaluationJobRepo.findOne({ where: { teamId, stageId, status: In([EvaluationJobStatus.PENDING, EvaluationJobStatus.PROCESSING]) } });
    if (existing) throw new BadRequestException("Evaluation already in progress for this team");
    const id = randomUUID();
    const record = this.evaluationJobRepo.create({ id, bullJobId: id, teamId, stageId, cohortId: team.cohortId, status: EvaluationJobStatus.PENDING,
      submissionContext: { submissionId: submission.id, submissionVersion: submission.version } });
    await this.evaluationJobRepo.save(record);
    const control = await this.evaluationJobRepo.manager.findOneBy(EvaluationQueueControl, { id: stageId });
    return evaluationScopeIsActive(control, record) ? this.enqueue(record) : record;
  }

  private async queueExistingProposal(teamId: string, stageId: string) {
    const job = await this.evaluationJobRepo.manager.transaction(async manager => {
      await manager.query("SELECT id FROM teams WHERE id = $1 FOR UPDATE", [teamId]);
      const team = await manager.findOneBy(Team, { id: teamId });
      const stage = await manager.findOneBy(Stage, { id: stageId });
      const submission = await manager.findOneBy(Submission, { teamId, stageId });
      if (team && stage && submission && await manager.existsBy(Cohort, { id: team.cohortId, status: In([CohortStatus.ACTIVE, CohortStatus.EVALUATION]) })) return this.recordProposalJob(manager, stage, team, submission);
    });
    if (job) await this.dispatchPendingJob(job.id).catch(() => this.logger.warn(`Proposal job ${job.id} will be dispatched by queue reconciliation`));
    return job;
  }

  /** Called in a transaction that holds the team lock, including during submission. */
  async recordProposalJob(manager: EntityManager, stage: Stage, team: Team, submission: Submission) {
    const context = proposalEvaluationContext(stage, team, submission);
    if (!context || submission.approvedAt || !PROPOSAL_REVIEW_STATUSES.includes(submission.status)) return;
    if (!await manager.existsBy(Brief, { id: context.briefId, cohortId: team.cohortId, status: BriefStatus.APPROVED })) return;
    const existing = await manager.findOneBy(Evaluation, { teamId: team.id, stageId: stage.id });
    if (existing?.aiEvaluatedAt && sameProposalEvaluation(context, existing.proposalContext)) return;
    const pending = await manager.findOneBy(EvaluationJob, { teamId: team.id, stageId: stage.id,
      status: In([EvaluationJobStatus.PENDING, EvaluationJobStatus.PROCESSING]) });
    if (pending && sameProposalEvaluation(context, pending.proposalContext)) return;
    if (pending) await manager.update(EvaluationJob, pending.id, { status: EvaluationJobStatus.CANCELLED, error: "A newer proposal replaced this review" });
    const id = randomUUID();
    return manager.save(EvaluationJob, manager.create(EvaluationJob, { id, bullJobId: id, teamId: team.id,
      stageId: stage.id, cohortId: team.cohortId, status: EvaluationJobStatus.PENDING, proposalContext: context,
      submissionContext: { submissionId: submission.id, submissionVersion: submission.version } }));
  }

  async getProposalReview(submissionId: string) {
    const submission = await this.submissionRepo.findOne({ where: { id: submissionId }, relations: ["stage", "team", "team.brief"] });
    if (!submission?.stage || submission.stage.workflowKey !== "proposal") throw new NotFoundException("Proposal not found");
    const context = submission.team?.brief?.status === BriefStatus.APPROVED
      ? proposalEvaluationContext(submission.stage, submission.team, submission) : undefined;
    if (!context) return { evaluation: null, job: null, canQueue: false };
    const [evaluation, job] = await Promise.all([
      this.evaluationRepo.findOneBy({ teamId: submission.teamId, stageId: submission.stageId }),
      latestProposalEvaluationJob(this.evaluationJobRepo.manager, submission.teamId, submission.stageId, context),
    ]);
    const current = sameProposalEvaluation(context, evaluation?.proposalContext) ? evaluation : null;
    return { evaluation: current, job: job ? { status: job.status, progress: job.progress } : null,
      canQueue: !current && !submission.approvedAt && PROPOSAL_REVIEW_STATUSES.includes(submission.status) &&
        (!job || ![EvaluationJobStatus.PENDING, EvaluationJobStatus.PROCESSING].includes(job.status)) };
  }

  async dispatchPendingJob(id: string): Promise<void> {
    const record = await this.evaluationJobRepo.findOne({ where: { id, status: EvaluationJobStatus.PENDING } });
    const control = await this.evaluationJobRepo.manager.findOneBy(EvaluationQueueControl, { id: record?.stageId });
    if (record && evaluationScopeIsActive(control, record) && !await this.evaluationQueue.getJob(record.bullJobId || id)) await this.enqueue(record);
  }

  private async enqueue(record: EvaluationJob): Promise<EvaluationJob> {
    if (record.bullJobId !== record.id) {
      record.bullJobId = record.id;
      await this.evaluationJobRepo.update({ id: record.id, status: EvaluationJobStatus.PENDING }, { bullJobId: record.id });
    }
    try {
      await this.evaluationQueue.add(EVALUATION_JOB_TYPES.EVALUATE_SUBMISSION,
        { teamId: record.teamId, stageId: record.stageId, cohortId: record.cohortId, evaluationJobId: record.id },
        { ...DEFAULT_JOB_OPTIONS, jobId: record.id, ...(record.proposalContext ? { priority: 10 } : {}) });
      return record;
    } catch (error) {
      await this.evaluationJobRepo.update({ id: record.id, status: EvaluationJobStatus.PENDING }, { error: "Queue enqueue failed: " + (error as Error).message });
      throw error;
    }
  }

  @Interval(30000)
  async reconcilePendingJobs(): Promise<void> {
    if (this.recovering) return;
    this.recovering = true;
    try {
      const controls = await this.evaluationJobRepo.manager.find(EvaluationQueueControl, { where: { isActive: true } });
      for (const control of controls) {
        if (!control.cohortId || !control.stageId || control.id !== control.stageId) continue;
        const cursor = this.pendingCursors.get(control.stageId);
        const records = await this.evaluationJobRepo.find({ where: { cohortId: control.cohortId, stageId: control.stageId, status: EvaluationJobStatus.PENDING, ...(cursor ? { id: MoreThan(cursor) } : {}) }, order: { id: "ASC" }, take: 100 });
        for (const record of records) {
          const queued = await this.evaluationQueue.getJob(record.bullJobId || record.id);
          if (!queued) await this.enqueue(record);
          else if (queued.data?.heldForActivation && await queued.getState() === "delayed") await queued.promote();
        }
        this.pendingCursors.set(control.stageId, records.length === 100 ? records.at(-1)!.id : null);
      }
    } catch (error) { this.logger.error("Queue reconciliation failed: " + (error as Error).message); }
    finally { this.recovering = false; }
  }

  async backfillStageProposals(stageId: string): Promise<void> {
    let cursor: string | null = null;
    do {
      const records: Submission[] = await this.submissionRepo.find({ where: { stageId, status: In(PROPOSAL_REVIEW_STATUSES), ...(cursor ? { id: MoreThan(cursor) } : {}) }, order: { id: "ASC" }, take: 100 });
      for (const record of records) await this.queueExistingProposal(record.teamId, stageId);
      cursor = records.length === 100 ? records.at(-1)!.id : null;
    } while (cursor);
  }

  @Interval(60000)
  async reconcileUnqueuedProposals(): Promise<void> {
    if (this.backfilling) return;
    this.backfilling = true;
    try {
      const records = await this.submissionRepo.createQueryBuilder("submission").innerJoinAndSelect("submission.stage", "stage")
        .innerJoinAndSelect("submission.team", "team").innerJoin("team.cohort", "cohort")
        .where("stage.workflowKey='proposal' AND stage.isActive=true AND stage.requiresAiEvaluation=true")
        .andWhere("cohort.status IN (:...ongoing)", { ongoing: ["active", "evaluation"] })
        .andWhere("submission.status IN (:...statuses) AND submission.approvedAt IS NULL", { statuses: PROPOSAL_REVIEW_STATUSES })
        .andWhere(this.proposalCursor ? "submission.id > :cursor" : "1=1", { cursor: this.proposalCursor }).orderBy("submission.id", "ASC").take(100).getMany();
      for (const submission of records) {
        const context = proposalEvaluationContext(submission.stage!, submission.team!, submission);
        if (!context) continue;
        const job = await latestProposalEvaluationJob(this.evaluationJobRepo.manager, submission.teamId, submission.stageId, context);
        if (!job || job.status === EvaluationJobStatus.COMPLETED) await this.queueExistingProposal(submission.teamId, submission.stageId);
      }
      this.proposalCursor = records.length === 100 ? records.at(-1)!.id : null;
    } catch (error) { this.logger.error("Proposal review backfill failed: " + (error as Error).message); }
    finally { this.backfilling = false; }
  }

  async retryFailedJob(jobId: string): Promise<EvaluationJob> {
    const job = await this.evaluationJobRepo.findOne({ where: { id: jobId } });
    if (!job) throw new NotFoundException("Job not found");
    let skipReason = "This job is no longer eligible";
    const replacement = await this.createReplacementJob(job, reason => { skipReason = reason; });
    if (!replacement) throw new BadRequestException(skipReason);
    await this.deliverReplacementJob(replacement);
    return replacement;
  }

  async requeueJobs(dto: RequeueEvaluationJobsDto) {
    const stage = await this.stageRepo.findOne({ where: { id: dto.stageId, cohortId: dto.cohortId } });
    if (!stage?.isActive || !stage.requiresAiEvaluation) throw new BadRequestException("Stage is not eligible for AI evaluation");
    const statuses = dto.statuses ?? [EvaluationJobStatus.FAILED, EvaluationJobStatus.CANCELLED];
    const candidates = await this.evaluationJobRepo.createQueryBuilder("job")
      .select(["job.id", "job.teamId", "job.stageId", "job.cohortId"])
      .where("job.cohortId = :cohortId AND job.stageId = :stageId", dto)
      .andWhere("job.status IN (:...statuses)", { statuses })
      .andWhere(`NOT EXISTS (SELECT 1 FROM evaluation_jobs newer WHERE newer.team_id = job.team_id
        AND newer.stage_id = job.stage_id AND newer.deleted_at IS NULL
        AND (newer.created_at > job.created_at OR (newer.created_at = job.created_at AND newer.id > job.id)))`)
      .orderBy("job.id", "ASC").getMany();
    let queued = 0, skipped = 0, failed = 0;
    const skipReasons: Record<string, number> = {};
    for (const candidate of candidates) {
      try {
        const replacement = await this.createReplacementJob(candidate, reason => { skipReasons[reason] = (skipReasons[reason] ?? 0) + 1; });
        if (!replacement) { skipped++; continue; }
        queued++;
        await this.deliverReplacementJob(replacement);
      } catch (error) {
        failed++;
        this.logger.warn(`Could not re-enqueue evaluation job ${candidate.id}: ${(error as Error).message}`);
      }
    }
    return { queued, skipped, failed, skipReasons };
  }

  /** Lock the team just as submission and worker paths do. Never erase failed attempts or revive obsolete work. */
  private async createReplacementJob(candidate: Pick<EvaluationJob, "id" | "teamId" | "stageId" | "cohortId">, onSkip?: (reason: string) => void) {
    const skip = (reason: string) => { onSkip?.(reason); return null; };
    return this.evaluationJobRepo.manager.transaction(async manager => {
      await manager.query("SELECT id FROM teams WHERE id = $1 FOR UPDATE", [candidate.teamId]);
      const previous = await manager.findOneBy(EvaluationJob, { id: candidate.id });
      if (!previous || ![EvaluationJobStatus.FAILED, EvaluationJobStatus.CANCELLED].includes(previous.status)) return skip("Job is no longer failed or cancelled");
      const latest = await manager.findOne(EvaluationJob, { where: { teamId: previous.teamId, stageId: previous.stageId }, order: { createdAt: "DESC", id: "DESC" } });
      if (latest?.id !== previous.id) return skip("A newer evaluation job already exists");
      const team = await manager.findOneBy(Team, { id: previous.teamId });
      const stage = await manager.findOneBy(Stage, { id: previous.stageId, cohortId: previous.cohortId });
      const submission = await manager.findOneBy(Submission, { teamId: previous.teamId, stageId: previous.stageId });
      if (!team || team.cohortId !== previous.cohortId || team.status === "disqualified" || !stage?.isActive || !stage.requiresAiEvaluation || !submission ||
        !await manager.existsBy(Cohort, { id: previous.cohortId, status: In([CohortStatus.ACTIVE, CohortStatus.EVALUATION]) })) return skip("Team, stage, cohort or submission is no longer eligible");
      if (previous.submissionContext && (previous.submissionContext.submissionId !== submission.id || previous.submissionContext.submissionVersion !== submission.version)) {
        return skip("Submission has changed since this evaluation");
      }
      const reviewRequest = previous.reevaluationRequestId ? await manager.findOneBy(ReevaluationRequest, { id: previous.reevaluationRequestId, status: "re_enqueued", jobId: previous.id }) : null;
      if (previous.reevaluationRequestId && (!reviewRequest || reviewRequest.submissionId !== submission.id || reviewRequest.submissionVersion !== submission.version || reviewRequest.briefAssignmentId !== (team.briefAssignmentId || null))) return skip("Re-evaluation request or assignment has changed");
      let proposalContext = undefined;
      if (stage.workflowKey === "proposal") {
        proposalContext = proposalEvaluationContext(stage, team, submission);
        if (!proposalContext || (!reviewRequest && (submission.approvedAt || !PROPOSAL_REVIEW_STATUSES.includes(submission.status))) ||
          !sameProposalEvaluation(proposalContext, previous.proposalContext) ||
          !await manager.existsBy(Brief, { id: proposalContext.briefId, cohortId: team.cohortId, status: BriefStatus.APPROVED })) return skip("Proposal is already approved or its submission, brief or rubric has changed");
      } else {
        const allowed = stage.workflowKey === "warmup" ? [SubmissionStatus.SUBMITTED, SubmissionStatus.LATE] : stage.requiresManualApproval
          ? [SubmissionStatus.APPROVED, SubmissionStatus.EVALUATED] : [SubmissionStatus.SUBMITTED, SubmissionStatus.APPROVED, SubmissionStatus.LATE, SubmissionStatus.EVALUATED];
        if (!allowed.includes(submission.status) && (!reviewRequest || submission.status === SubmissionStatus.DRAFT)) return skip("Submission is not awaiting evaluation");
        if (!previous.submissionContext) {
          if (stage.workflowKey === "warmup") {
            // Legacy warmup jobs were created in the submission transaction. PostgreSQL now()
            // is its start time, so createdAt can PRECEDE submittedAt by milliseconds.
            // Revisions cancel old jobs and final resubmission creates a newer job; retain both
            // safeguards above and below. startedAt is recorded after the worker takes the team lock.
            if (previous.error === "Warmup revised; the previous evaluation no longer applies" ||
                previous.error === "A newer submission replaced this review" ||
                (previous.startedAt && submission.submittedAt && submission.submittedAt > previous.startedAt)) {
              return skip("Submission has changed since this evaluation");
            }
          } else if (submission.submittedAt && submission.submittedAt > previous.createdAt) {
            return skip("Submission has changed since this evaluation");
          }
        }
        const result = await manager.findOneBy(Evaluation, { teamId: team.id, stageId: stage.id });
        if (!reviewRequest && result?.aiEvaluatedAt && (!submission.submittedAt || result.aiEvaluatedAt >= submission.submittedAt)) return skip("Current submission is already evaluated");
      }
      const id = randomUUID();
      const replacement = await manager.save(EvaluationJob, manager.create(EvaluationJob, { id, bullJobId: id, teamId: team.id, stageId: stage.id,
        cohortId: team.cohortId, status: EvaluationJobStatus.PENDING, attempts: 0, maxAttempts: DEFAULT_JOB_OPTIONS.attempts, proposalContext,
        reevaluationRequestId: previous.reevaluationRequestId || null,
        submissionContext: { submissionId: submission.id, submissionVersion: submission.version } }));
      if (reviewRequest) await manager.update(ReevaluationRequest, reviewRequest.id, { jobId: replacement.id });
      return replacement;
    });
  }

  private async deliverReplacementJob(job: EvaluationJob) {
    // The DB record is durable even if Redis is temporarily unavailable; reconciliation dispatches it later.
    const control = await this.evaluationJobRepo.manager.findOneBy(EvaluationQueueControl, { id: job.stageId });
    if (evaluationScopeIsActive(control, job)) await this.enqueue(job).catch(() => this.logger.warn(`Evaluation job ${job.id} is saved and awaiting queue reconciliation`));
  }

  @Transactional("evaluation-result")
  async cancelJob(jobId: string): Promise<EvaluationJob> {
    const job = await this.evaluationJobRepo.findOne({ where: { id: jobId } });
    if (!job) {
      throw new NotFoundException("Job not found");
    }

    if (job.status === EvaluationJobStatus.COMPLETED) {
      throw new BadRequestException("Cannot cancel completed job");
    }

    // Try to remove from BullMQ queue
    const bullJob = await this.evaluationQueue.getJob(job.bullJobId || job.id);
    if (bullJob) {
      try { await bullJob.remove(); } catch { /* A running worker observes the persisted cancellation before commit. */ }
    }

    job.status = EvaluationJobStatus.CANCELLED;
    return this.evaluationJobRepo.save(job);
  }


  // ============ Query Methods ============

  async getEvaluations(query: EvaluationQueryDto): Promise<{
    data: Evaluation[];
    total: number;
    page: number;
    limit: number;
  }> {
    const { cohortId, stageId, teamId, search, needsHumanReview, isPublished, page = 1, limit = 20 } = query;

    const qb = this.currentEvaluations();

    if (cohortId) {
      qb.andWhere("evaluation.cohortId = :cohortId", { cohortId });
    }

    if (stageId) {
      qb.andWhere("evaluation.stageId = :stageId", { stageId });
    }

    if (teamId) {
      qb.andWhere("evaluation.teamId = :teamId", { teamId });
    }

    if (needsHumanReview === true) {
      qb.andWhere("evaluation.aiEvaluatedAt IS NOT NULL")
        .andWhere("evaluation.humanEvaluatedAt IS NULL");
    }

    if (isPublished !== undefined) {
      qb.andWhere("evaluation.isPublished = :isPublished", { isPublished });
    }

    if (search?.trim()) qb.andWhere("team.name ILIKE :teamSearch", { teamSearch: `%${search.trim().replace(/[\\%_]/g, "\\$&")}%` });
    qb.orderBy("evaluation.createdAt", "DESC").addOrderBy("evaluation.id", "DESC");

    const [data, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const spend = await this.telemetry?.forEvaluations(data.map(item => item.id));
    const proposalIds = data.flatMap(item => item.proposalContext?.submissionId ? [item.proposalContext.submissionId] : []);
    const decisions = proposalIds.length ? await this.submissionRepo.find({ where: { id: In(proposalIds) }, select: { id: true, status: true } }) : [];
    const decisionsById = new Map(decisions.map(submission => [submission.id, { submissionId: submission.id, status: submission.status }]));
    const latestJobs = await this.latestEvaluationJobs(data);
    return { data: data.map(item => Object.assign(item, { spend: spend?.[item.id] ?? null,
      latestJob: latestJobs.get(`${item.teamId}:${item.stageId}`) ?? null,
      proposalDecision: item.proposalContext ? decisionsById.get(item.proposalContext.submissionId) ?? null : undefined })), total, page, limit };
  }

  /** Fetch current-attempt state in one bounded query; never infer a running job from missing scores. */
  private async latestEvaluationJobs(evaluations: Pick<Evaluation, "teamId" | "stageId">[]) {
    if (!evaluations.length) return new Map<string, Pick<EvaluationJob, "id" | "status" | "progress" | "currentStep" | "error">>();
    const jobs = await this.evaluationJobRepo.createQueryBuilder("job")
      .select(["job.id", "job.teamId", "job.stageId", "job.status", "job.progress", "job.currentStep", "job.error"])
      .where("job.teamId IN (:...teamIds) AND job.stageId IN (:...stageIds)", {
        teamIds: [...new Set(evaluations.map(e => e.teamId))], stageIds: [...new Set(evaluations.map(e => e.stageId))],
      })
      .distinctOn(["job.teamId", "job.stageId"])
      .orderBy("job.teamId").addOrderBy("job.stageId").addOrderBy("job.createdAt", "DESC").addOrderBy("job.id", "DESC").getMany();
    return new Map(jobs.map(job => [`${job.teamId}:${job.stageId}`, {
      id: job.id, status: job.status, progress: job.progress, currentStep: job.currentStep, error: redactEvaluationLog(job.error),
    }]));
  }

  private currentEvaluations() {
    return this.evaluationRepo.createQueryBuilder("evaluation")
      .leftJoinAndSelect("evaluation.team", "team")
      .leftJoinAndSelect("evaluation.stage", "stage")
      .andWhere(`(stage.workflow_key IS DISTINCT FROM 'proposal' OR EXISTS (
        SELECT 1 FROM submissions s JOIN briefs b ON b.id = team.brief_id AND b.deleted_at IS NULL AND b.status = 'approved'
        WHERE s.id::text = evaluation.proposal_context->>'submissionId' AND s.deleted_at IS NULL
          AND s.team_id = evaluation.team_id AND s.stage_id = evaluation.stage_id AND s.submitted_at IS NOT NULL
          AND s.status <> 'draft' AND (s.status <> 'rejected' OR s.feedback->>'proposalDecisionSource' = 'ai') AND team.status <> 'disqualified'
          AND s.version::text = evaluation.proposal_context->>'submissionVersion'
          AND b.id::text = evaluation.proposal_context->>'briefId'
          AND s.content->>'briefId' = b.id::text
          AND team.brief_assignment_id::text = evaluation.proposal_context->>'briefAssignmentId'
          AND evaluation.proposal_context->>'rubricVersion' = :proposalRubricVersion
      ))`, { proposalRubricVersion: String(PROPOSAL_REVIEW_RUBRIC_VERSION) })
      .andWhere(`(stage.workflow_key IS DISTINCT FROM 'warmup' OR evaluation.warmup_context IS NULL OR EXISTS (
        SELECT 1 FROM submissions s LEFT JOIN briefs b ON b.id=team.brief_id AND b.deleted_at IS NULL AND b.status='approved'
        WHERE s.id::text=evaluation.warmup_context->>'submissionId' AND s.deleted_at IS NULL
          AND s.team_id=evaluation.team_id AND s.stage_id=evaluation.stage_id AND s.status <> 'draft'
          AND s.submitted_at IS NOT NULL AND team.status <> 'disqualified'
          AND s.version::text=evaluation.warmup_context->>'submissionVersion'
          AND ((s.content->>'briefId'=b.id::text AND b.id::text=evaluation.warmup_context->>'briefId'
            AND team.brief_assignment_id::text=evaluation.warmup_context->>'briefAssignmentId') OR (
            team.warmup_carryover->>'submissionId'=s.id::text AND team.warmup_carryover->>'submissionVersion'=s.version::text
            AND s.content->>'briefId'=team.warmup_carryover->>'sourceBriefId'
            AND evaluation.warmup_context->>'briefId'=team.warmup_carryover->>'sourceBriefId'
            AND evaluation.warmup_context->>'briefAssignmentId'=team.warmup_carryover->>'sourceAssignmentId'
            AND team.warmup_carryover->>'targetBriefId' IS NOT DISTINCT FROM team.brief_id::text
            AND team.warmup_carryover->>'targetAssignmentId' IS NOT DISTINCT FROM team.brief_assignment_id::text))
          AND s.content->>'deploymentUrl'=evaluation.warmup_context->>'deploymentUrl'
          AND s.github_url=evaluation.warmup_context->>'repositoryUrl'
      ))`);
  }

  async getEvaluation(id: string): Promise<Evaluation & { spend: SpendSummary | null; latestJobId: string | null;
    brief: { id: string; title: string } | null;
    submission: { id: string; status: string; fileUrls: Submission["fileUrls"]; githubUrl?: string; videoUrl?: string; deploymentUrl?: string } | null }> {
    const evaluation = await this.evaluationRepo.findOne({
      where: { id },
      relations: ["team", "team.brief", "stage"],
    });

    if (!evaluation) {
      throw new NotFoundException("Evaluation not found");
    }
    if (["proposal", "warmup"].includes(evaluation.stage?.workflowKey || "") && !await this.currentEvaluations().andWhere("evaluation.id = :id", { id }).getExists()) {
      throw new NotFoundException(`This review belongs to a previous ${evaluation.stage?.workflowKey === "proposal" ? "proposal" : "submission"} version`);
    }

    const scoreView = evaluationScoreView(evaluation.stage?.workflowKey === "proposal"
      ? { ...evaluation, scoringRubric: PROPOSAL_EVALUATION_RUBRIC.criteria } : evaluation);
    const spend = await this.telemetry?.forEvaluations([id]);
    const latestJob = (await this.latestEvaluationJobs([evaluation])).get(`${evaluation.teamId}:${evaluation.stageId}`) ?? null;
    const current = await this.submissionRepo.findOne({ where: { teamId: evaluation.teamId, stageId: evaluation.stageId } });
    const submission = current ? {
      id: current.id, status: current.status, fileUrls: current.fileUrls || [], videoUrl: current.videoUrl,
      githubUrl: evaluation.stage?.workflowKey === "warmup"
        ? current.githubUrl || current.content?.repositoryUrl
        : evaluation.team?.githubRepoUrl || current.githubUrl,
      deploymentUrl: current.content?.deploymentUrl,
    } : null;
    const brief = evaluation.team?.brief ? { id: evaluation.team.brief.id, title: evaluation.team.brief.title } : null;
    return Object.assign(evaluation, { spend: spend?.[id] ?? null, latestJobId: latestJob?.id ?? null, latestJob, submission, brief, ...scoreView });
  }

  async getEvaluationForTeam(teamId: string, stageId: string): Promise<Evaluation | null> {
    const evaluation = await this.evaluationRepo.findOne({
      where: { teamId, stageId },
      relations: ["stage"],
    });
    if (!evaluation) return null;
    const released = releasedEvaluation(evaluation);
    if (!released) return null;
    const submission = await this.submissionRepo.findOneBy({ teamId, stageId });
    const team = await this.teamRepo.findOneBy({ id: teamId });
    if (!submission || !releasedForSubmission(evaluation, submission, team, evaluation.stage)) return null;
    return Object.assign(released, evaluationScoreView(released));
  }

  async getJobs(query: JobQueryDto): Promise<{
    data: EvaluationJob[];
    total: number;
    page: number;
    limit: number;
  }> {
    const { cohortId, stageId, status, search, page = 1, limit = 20 } = query;

    const qb = this.evaluationJobRepo
      .createQueryBuilder("job")
      .leftJoinAndSelect("job.team", "team")
      .leftJoinAndSelect("job.stage", "stage");

    if (cohortId) {
      qb.andWhere("job.cohortId = :cohortId", { cohortId });
    }

    if (stageId) {
      qb.andWhere("job.stageId = :stageId", { stageId });
    }

    if (status) {
      qb.andWhere("job.status = :status", { status });
    }

    if (query.latestOnly ?? status === EvaluationJobStatus.FAILED) qb.andWhere(CURRENT_EVALUATION_JOB);

    if (search?.trim()) qb.andWhere("team.name ILIKE :teamSearch", { teamSearch: `%${search.trim().replace(/[\\%_]/g, "\\$&")}%` });
    qb.orderBy("job.createdAt", "DESC").addOrderBy("job.id", "DESC");

    const [data, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const spend = await this.telemetry?.forJobs(data.map(item => item.id));
    return { data: data.map(item => Object.assign(item, { error: redactEvaluationLog(item.error), errorStack: redactEvaluationLog(item.errorStack), failureGuidance: evaluationFailureGuidance(item), spend: spend?.[item.id] ?? null })), total, page, limit };
  }

  async getJob(id: string): Promise<EvaluationJob & { failureGuidance: ReturnType<typeof evaluationFailureGuidance> }> {
    const job = await this.evaluationJobRepo.findOne({
      where: { id },
      relations: ["team", "stage"],
    });

    if (!job) {
      throw new NotFoundException("Job not found");
    }

    return Object.assign(job, { error: redactEvaluationLog(job.error), errorStack: redactEvaluationLog(job.errorStack), failureGuidance: evaluationFailureGuidance(job) });
  }


  async getActivity(id: string) {
    const job = await this.getJob(id);
    const activity = await this.telemetry!.activity(id);
    // Present historical evidence failures without changing their job, assessment or publication.
    let recordedError = job.error;
    if (!recordedError && job.status === EvaluationJobStatus.COMPLETED && job.stage?.workflowKey === "warmup") {
      const submission = await this.submissionRepo.findOne({ where: { teamId: job.teamId, stageId: job.stageId } });
      recordedError = redactEvaluationLog(legacyWarmupFailure(job, submission) || undefined);
    }
    const failureGuidance = evaluationFailureGuidance({ ...job, error: recordedError });
    // Staff can inspect the latest recorded failure; credentials in logs are redacted.
    return { ...activity, job: { id: job.id, status: job.status, progress: job.progress,
      currentStep: job.currentStep, attempts: job.attempts, maxAttempts: job.maxAttempts, error: recordedError, errorStack: job.errorStack, failureGuidance, startedAt: job.startedAt, completedAt: job.completedAt, team: job.team && { id: job.team.id, name: job.team.name },
      stage: job.stage && { id: job.stage.id, name: job.stage.name, number: job.stage.number }, createdAt: job.createdAt } };
  }

  async getSpend(cohortId?: string, stageId?: string) {
    return this.telemetry!.spend(cohortId, stageId);
  }

  async getSpendBreakdown(query: EvaluationSpendBreakdownDto) {
    return this.telemetry!.breakdown(query);
  }

  // ============ Queue Status Methods ============

  async getQueueStatus(): Promise<QueueStatusResponse> {
    const [waiting, active, completed, failed, delayed, prioritized] = await Promise.all([
      this.evaluationQueue.getWaitingCount(),
      this.evaluationQueue.getActiveCount(),
      this.evaluationQueue.getCompletedCount(),
      this.evaluationJobRepo.createQueryBuilder("job")
        .where("job.status = :failed", { failed: EvaluationJobStatus.FAILED })
        .andWhere(CURRENT_EVALUATION_JOB).getCount(),
      this.evaluationQueue.getDelayedCount(),
      this.evaluationQueue.getPrioritizedCount(),
    ]);

    const [controls, stages, counts, transportPaused] = await Promise.all([
      this.evaluationJobRepo.manager.find(EvaluationQueueControl),
      this.stageRepo.find({ where: { isActive: true, requiresAiEvaluation: true }, order: { number: "ASC" } }),
      this.evaluationJobRepo.createQueryBuilder("job").select("job.cohortId", "cohortId").addSelect("job.stageId", "stageId")
        .addSelect("job.status", "status").addSelect("COUNT(*)", "count").where(CURRENT_EVALUATION_JOB)
        .groupBy("job.cohortId").addGroupBy("job.stageId").addGroupBy("job.status").getRawMany(),
      this.evaluationQueue.isPaused(),
    ]);
    const scopes = stages.map(stage => {
      const control = controls.find(c => c.id === stage.id && c.stageId === stage.id && c.cohortId === stage.cohortId);
      const count = (status: string) => Number(counts.find(c => c.stageId === stage.id && c.cohortId === stage.cohortId && c.status === status)?.count || 0);
      return { cohortId: stage.cohortId, stageId: stage.id, stageName: stage.name, stageNumber: stage.number,
        paused: !control?.isActive || transportPaused, waiting: count("pending"), active: count("processing"), completed: count("completed"), failed: count("failed") };
    });
    const running = scopes.filter(s => !s.paused);
    const isPaused = !running.length;
    return {
      waiting: waiting + prioritized,
      active,
      completed,
      failed,
      delayed,
      paused: isPaused,
      scopes,
      activeScope: running[0] || null,
    };
  }

  async pauseQueue(dto: EvaluationStageScopeDto): Promise<void> {
    const stage = await this.stageRepo.findOneBy({ id: dto.stageId, cohortId: dto.cohortId });
    if (!stage) throw new NotFoundException("Stage not found in this cohort");
    await this.evaluationJobRepo.manager.upsert(EvaluationQueueControl, { id: stage.id, isActive: false, cohortId: dto.cohortId, stageId: stage.id }, ["id"]);
    // Do not pause the shared transport: independently active stages must keep running.
  }

  async resumeQueue(dto: EvaluationStageScopeDto): Promise<void> {
    const stage = await this.stageRepo.findOne({ where: { id: dto.stageId, cohortId: dto.cohortId } });
    if (!stage?.isActive || !stage.requiresAiEvaluation || !await this.evaluationJobRepo.manager.existsBy(Cohort, { id: dto.cohortId, status: In([CohortStatus.ACTIVE, CohortStatus.EVALUATION]) })) {
      throw new BadRequestException("Select an eligible stage in an active cohort before activating evaluation");
    }
    await this.evaluationJobRepo.manager.upsert(EvaluationQueueControl, { id: stage.id, isActive: true, cohortId: dto.cohortId, stageId: stage.id }, ["id"]);
    this.pendingCursors.delete(stage.id);
    await this.evaluationQueue.resume();
    await this.reconcilePendingJobs();
  }

  async clearQueue(): Promise<number> {
    await this.evaluationQueue.drain(true);
    await this.evaluationJobRepo.update({ status: EvaluationJobStatus.PENDING }, { status: EvaluationJobStatus.CANCELLED });
    return 0;
  }

  // ============ Stats Methods ============

  async getStageStats(cohortId: string, stageId: string): Promise<EvaluationStatsResponse> {
    const stage = await this.stageRepo.findOne({ where: { id: stageId, cohortId } });
    const isProposal = stage?.workflowKey === "proposal";
    const submissions = isProposal ? await this.submissionRepo.createQueryBuilder("proposal")
      .where("proposal.stageId = :stageId", { stageId })
      .andWhere("(proposal.status IN (:...statuses) OR (proposal.status = :rejected AND proposal.feedback->>'proposalDecisionSource' = 'ai'))", {
        statuses: [...PROPOSAL_REVIEW_STATUSES, SubmissionStatus.APPROVED],
        rejected: SubmissionStatus.REJECTED,
      })
      .getCount() : await this.submissionRepo.count({
      where: { stageId, status: In([SubmissionStatus.SUBMITTED, SubmissionStatus.LATE]) },
    });

    const evaluations = isProposal ? await this.currentEvaluations()
      .andWhere("evaluation.cohortId = :cohortId AND evaluation.stageId = :stageId", { cohortId, stageId })
      .select(["evaluation.id", "evaluation.aiEvaluatedAt", "evaluation.finalScore"]).getMany() : await this.evaluationRepo.find({
      where: { cohortId, stageId },
      select: ["id", "aiEvaluatedAt", "finalScore"],
    });

    const evaluated = evaluations.filter((e) => e.aiEvaluatedAt != null).length;

    const jobs = await this.evaluationJobRepo.find({
      where: { cohortId, stageId },
      select: ["status", "processingTimeMs"],
    });

    const failedJobs = await this.evaluationJobRepo.createQueryBuilder("job")
      .where("job.cohortId = :cohortId AND job.stageId = :stageId", { cohortId, stageId })
      .andWhere("job.status = :failed", { failed: EvaluationJobStatus.FAILED })
      .andWhere(CURRENT_EVALUATION_JOB).getCount();

    const completedJobs = jobs.filter(
      (j) => j.status === EvaluationJobStatus.COMPLETED && j.processingTimeMs,
    );
    const avgProcessingTime =
      completedJobs.length > 0
        ? completedJobs.reduce((sum, j) => sum + (j.processingTimeMs || 0), 0) / completedJobs.length
        : 0;

    const scores = evaluations.filter((e) => e.finalScore != null).map((e) => Number(e.finalScore));
    const avgScore = scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;

    return {
      totalTeams: submissions,
      evaluated,
      pending: Math.max(0, submissions - evaluated),
      failed: failedJobs,
      averageScore: Math.round(avgScore * 100) / 100,
      averageProcessingTime: Math.round(avgProcessingTime),
    };
  }

  // ============ Human Scoring Methods ============

  @Transactional("prepare-human-warmup")
  async prepareWarmupHumanReview(submissionId: string): Promise<Evaluation> {
    const initial = await this.submissionRepo.findOneBy({ id: submissionId });
    if (!initial) throw new NotFoundException("Submission not found");
    const manager = this.evaluationRepo.manager;
    await manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [initial.teamId]);
    const submission = await this.submissionRepo.findOneByOrFail({ id: submissionId });
    const stage = await this.stageRepo.findOneByOrFail({ id: submission.stageId });
    const team = await this.teamRepo.findOneOrFail({ where: { id: submission.teamId }, relations: ["brief", "cohort"] });
    const context = warmupEvaluationContext(stage, team, submission);
    if (!team.registeredAt || team.status === "disqualified" || team.brief?.status !== "approved" || team.brief.cohortId !== team.cohortId ||
        ![CohortStatus.ACTIVE, CohortStatus.EVALUATION].includes(team.cohort.status)) throw new BadRequestException("The current team and approved brief must be active before scoring");
    if (!hasWarmupCarryover(team, submission)) await assertProposalReadyForWarmup(manager, team);
    if (await this.evaluationJobRepo.existsBy({ teamId: team.id, stageId: stage.id, status: EvaluationJobStatus.PROCESSING })) {
      throw new BadRequestException("Wait for the running warmup assessment to finish before starting human scoring");
    }
    await this.evaluationJobRepo.update({ teamId: team.id, stageId: stage.id, status: EvaluationJobStatus.PENDING },
      { status: EvaluationJobStatus.CANCELLED, error: "Staff chose human scoring for this warmup" });
    let evaluation = await this.evaluationRepo.findOneBy({ teamId: team.id, stageId: stage.id });
    if (evaluation && sameWarmupEvaluation(evaluation.warmupContext, stage, team, submission)) return evaluation;
    evaluation ||= this.evaluationRepo.create({ teamId: team.id, stageId: stage.id, cohortId: team.cohortId });
    Object.assign(evaluation, { warmupContext: context, scoringRubric: WARMUP_RUBRIC.criteria, aiScores: null, aiOverallScore: null,
      aiFeedback: null, aiStrengths: null, aiImprovements: null, aiEvaluatedAt: null, humanScores: null, humanOverallScore: null,
      humanFeedback: null, humanEvaluatedAt: null, humanEvaluatorId: null, finalScore: null, isPublished: false });
    return this.evaluationRepo.save(evaluation);
  }

  @Transactional("human-evaluation")
  async submitHumanScore(
    evaluationId: string,
    dto: SubmitHumanScoreDto,
    evaluatorId: string,
  ): Promise<Evaluation> {
    await this.lockEvaluationTeams([evaluationId]);
    await this.evaluationRepo.manager.query("SELECT id FROM evaluations WHERE id=$1 FOR UPDATE", [evaluationId]);
    const evaluation = await this.evaluationRepo.findOne({
      where: { id: evaluationId },
      relations: ["stage"],
    });

    if (!evaluation) {
      throw new NotFoundException("Evaluation not found");
    }

    if (!evaluation.stage) throw new BadRequestException("Evaluation stage is missing");
    if (evaluation.stage.workflowKey === "warmup" && (!evaluation.warmupContext || !warmupConfigIsCurrent(evaluation.warmupContext.configHash, evaluation.stage))) {
      throw new BadRequestException("The warmup exercise changed. Start a new assessment for the current exercise");
    }
    if (!await this.currentEvaluations().andWhere("evaluation.id = :id", { id: evaluationId })
      .andWhere(`NOT EXISTS (SELECT 1 FROM evaluation_jobs j WHERE j.team_id = evaluation.team_id AND j.stage_id = evaluation.stage_id
        AND j.deleted_at IS NULL AND j.status IN ('pending', 'processing'))`).getExists()) {
      throw new BadRequestException("Only a completed evaluation for the current submission can be edited");
    }
    evaluation.scoringRubric = evaluationRubric(evaluation);
    // Merge only after validating the submitted subset, including a deliberate zero.
    const effectiveScores = resolvedEvaluationScores({ ...evaluation, humanScores: dto.scores });
    const calculatedScore = finalEvaluationScore({ ...evaluation, humanScores: dto.scores });

    evaluation.humanScores = effectiveScores.filter(s => s.source === "human").map(s => ({
      criterionId: s.criterionId, criterionName: s.criterionName, score: s.score, maxScore: s.maxScore, comment: s.comment,
    }));
    evaluation.humanOverallScore = dto.scores.length ? calculatedScore! : null as any;
    evaluation.humanFeedback = dto.feedback ?? null as any;
    evaluation.humanEvaluatedAt = new Date();
    evaluation.humanEvaluatorId = evaluatorId;

    // Store the resolved total for publication and leaderboards.
    evaluation.finalScore = calculatedScore ?? undefined;
    // Staff explicitly republish revisions, including edits to an already released result.
    evaluation.isPublished = false;

    const saved = await this.evaluationRepo.save(evaluation);
    await this.evaluationRepo.manager.update(ReevaluationRequest, { evaluationId: evaluation.id, status: "human_review", ...((evaluation.proposalContext || evaluation.warmupContext) ? { submissionId: (evaluation.proposalContext || evaluation.warmupContext)!.submissionId, submissionVersion: (evaluation.proposalContext || evaluation.warmupContext)!.submissionVersion } : {}) }, { status: "completed" });
    return saved;
  }

  @Transactional("publish-evaluations")
  async publishEvaluations(evaluationIds: string[], publisherId?: string): Promise<number> {
    return this.publishCurrentEvaluations(evaluationIds, publisherId);
  }

  private async assertPublicationStage(scope: EvaluationStageScopeDto) {
    const stage = await this.stageRepo.findOneBy({ id: scope.stageId, cohortId: scope.cohortId });
    if (!stage?.isActive || !stage.requiresAiEvaluation) throw new BadRequestException("Select an active AI-evaluated stage in this cohort");
  }

  private completedAssessments() {
    return this.currentEvaluations()
      .andWhere("((evaluation.aiEvaluatedAt IS NOT NULL AND evaluation.aiOverallScore IS NOT NULL) OR evaluation.humanEvaluatedAt IS NOT NULL)")
      .andWhere("stage.isActive = true AND stage.requiresAiEvaluation = true AND team.cohortId = evaluation.cohortId AND team.status <> 'disqualified'")
      .andWhere(`(stage.workflow_key IS DISTINCT FROM 'warmup' OR (
        team.registered_at IS NOT NULL AND EXISTS (SELECT 1 FROM cohorts c WHERE c.id=team.cohort_id AND c.deleted_at IS NULL AND c.status IN ('active','evaluation'))
        AND (team.warmup_carryover IS NOT NULL OR EXISTS (SELECT 1 FROM stages ps JOIN submissions p ON p.stage_id=ps.id AND p.team_id=team.id
          WHERE ps.cohort_id=team.cohort_id AND ps.workflow_key='proposal' AND ps.is_active=true AND ps.deleted_at IS NULL
            AND p.deleted_at IS NULL AND p.status <> 'draft' AND p.submitted_at IS NOT NULL AND p.content->>'briefId'=team.brief_id::text))
      ))`)
      .andWhere(`EXISTS (SELECT 1 FROM submissions s WHERE s.team_id = evaluation.team_id AND s.stage_id = evaluation.stage_id
        AND s.deleted_at IS NULL AND s.status <> 'draft' AND s.submitted_at IS NOT NULL AND s.submitted_at <= COALESCE(evaluation.human_evaluated_at,evaluation.ai_evaluated_at))`)
      .andWhere(`NOT EXISTS (SELECT 1 FROM evaluation_jobs j WHERE j.team_id = evaluation.team_id AND j.stage_id = evaluation.stage_id AND j.deleted_at IS NULL
        AND (j.status IN ('pending', 'processing') OR (j.created_at > COALESCE(evaluation.human_evaluated_at,evaluation.ai_evaluated_at) AND j.status <> 'completed')))`);
  }

  private publicationCandidates() {
    return this.completedAssessments().andWhere("evaluation.isPublished = false");
  }

  private publicationScore(evaluation: Evaluation): number | null {
    try {
      // A saved total alone does not prove that every criterion has a valid score.
      evaluation.scoringRubric = evaluationRubric(evaluation);
      if (evaluation.stage?.workflowKey === "warmup") {
        if (!evaluation.warmupContext || !warmupConfigIsCurrent(evaluation.warmupContext.configHash, evaluation.stage)) return null;
        warmupScoreDecision(evaluation);
      }
      resolvedEvaluationScores(evaluation);
      const score = finalEvaluationScore(evaluation);
      return score != null && Number.isFinite(score) && score >= 0 && score <= 100 ? score : null;
    } catch { return null; }
  }

  async getPublicationReadiness(scope: EvaluationStageScopeDto) {
    await this.assertPublicationStage(scope);
    const candidates = await this.publicationCandidates().andWhere("evaluation.cohortId = :cohortId AND evaluation.stageId = :stageId", scope).getMany();
    return { ready: candidates.filter(evaluation => this.publicationScore(evaluation) !== null).length };
  }

  @Transactional("publish-stage")
  async publishStageEvaluations(scope: EvaluationStageScopeDto, publisherId?: string) {
    await this.assertPublicationStage(scope);
    const candidates = await this.publicationCandidates().select("evaluation.id")
      .andWhere("evaluation.cohortId = :cohortId AND evaluation.stageId = :stageId", scope).getMany();
    const published = candidates.length ? await this.publishCurrentEvaluations(candidates.map(evaluation => evaluation.id), publisherId) : 0;
    return { published };
  }

  private async lockEvaluationTeams(ids: string[]) {
    // Workers, revisions and score edits all lock the team before the evaluation.
    await this.evaluationRepo.manager.query(`SELECT id FROM teams WHERE id IN
      (SELECT team_id FROM evaluations WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL) ORDER BY id FOR UPDATE`, [ids]);
  }

  private async publishCurrentEvaluations(evaluationIds: string[], publisherId?: string): Promise<number> {
    if (!evaluationIds.length) return 0;
    await this.lockEvaluationTeams(evaluationIds);
    await this.evaluationRepo.manager.query("SELECT id FROM evaluations WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE", [evaluationIds]);
    // Re-read after taking locks; a revision or another publisher may have won the race.
    const candidates = await this.publicationCandidates().andWhere("evaluation.id IN (:...evaluationIds)", { evaluationIds }).getMany();
    const selected: Evaluation[] = [];
    const now = new Date();
    for (const evaluation of candidates) {
      const score = this.publicationScore(evaluation);
      if (score === null) continue;
      evaluation.finalScore = score;
      evaluation.isPublished = true;
      evaluation.publishedAt = now;
      const releasedSubmission = evaluation.stage?.workflowKey === "warmup"
        ? await applyPublishedWarmupDecision(this.evaluationRepo.manager, evaluation, publisherId)
        : evaluation.stage?.workflowKey === "proposal"
          ? await applyPublishedProposalDecision(this.evaluationRepo.manager, evaluation, publisherId)
          : await this.submissionRepo.findOneByOrFail({ teamId: evaluation.teamId, stageId: evaluation.stageId });
      evaluation.publishedResult = snapshotEvaluation(evaluation, releasedSubmission);
      selected.push(evaluation);
    }
    if (!selected.length) return 0;
    await this.evaluationRepo.save(selected);

    // Send push notifications to team members
    afterCommit(this, () => this.notifyTeamsOfPublishedEvaluations(selected.map(evaluation => evaluation.id)));

    return selected.length;
  }

  private async notifyTeamsOfPublishedEvaluations(evaluationIds: string[]): Promise<void> {
    try {
      // Publication notifications run after commit; use unscoped repositories
      // rather than the now-completed transaction's query runner.
      const evaluationRepo = this.evaluationRepo.manager.connection?.getRepository(Evaluation) || this.evaluationRepo;
      const teamMemberRepo = this.teamMemberRepo.manager.connection?.getRepository(TeamMember) || this.teamMemberRepo;
      // Get published evaluations with stage info
      const evaluations = await evaluationRepo.find({
        where: { id: In(evaluationIds), isPublished: true },
        relations: ["stage"],
      });

      // Group by team to avoid duplicate notifications
      const teamIds = [...new Set(evaluations.map((e) => e.teamId))];
      
      if (teamIds.length === 0) return;

      // Get team members for all teams
      const teamMembers = await teamMemberRepo.find({
        where: { teamId: In(teamIds), status: TeamMemberStatus.CONFIRMED },
      });

      // Keep decision notices in-app; push delivery remains batched below.
      // Bound concurrency so a whole-stage publication does not serialize thousands of writes.
      if (this.notificationTriggers) for (let offset = 0; offset < evaluations.length; offset += 8) {
        await Promise.all(evaluations.slice(offset, offset + 8).map(async evaluation => {
          if (!["proposal", "warmup"].includes(evaluation.stage?.workflowKey || "")) return;
          const result = evaluation.publishedResult?.submissionResult;
          if (!result) return;
          const notice = { teamMemberIds: teamMembers.filter(m => m.teamId === evaluation.teamId).map(m => m.participantId),
            teamId: evaluation.teamId, stageName: evaluation.stage?.name || "Stage" };
          if (!notice.teamMemberIds.length) return;
          if ([SubmissionStatus.APPROVED, SubmissionStatus.EVALUATED].includes(result.status)) await this.notificationTriggers!.onSubmissionApproved(notice, { sendPush: false });
          else if (result.status === SubmissionStatus.REJECTED) await this.notificationTriggers!.onSubmissionRejected({ ...notice, rejectionReason: result.rejectionReason || "Review the published assessment." }, { sendPush: false });
        }));
      }

      // Group members by team
      const membersByTeam = new Map<string, string[]>();
      for (const member of teamMembers) {
        if (!membersByTeam.has(member.teamId)) {
          membersByTeam.set(member.teamId, []);
        }
        membersByTeam.get(member.teamId)!.push(`participant:${member.participantId}`);
      }

      // A stage can contain hundreds of teams. Batch its audience instead of
      // waiting for one provider request per team in the publication response.
      const audiences = new Map<string, { name: string; members: Set<string>; evaluations: string[] }>();
      for (const evaluation of evaluations) {
        const members = membersByTeam.get(evaluation.teamId) || [];
        if (!members.length) continue;
        const audience = audiences.get(evaluation.stageId) || { name: evaluation.stage?.name || "Stage", members: new Set<string>(), evaluations: [] };
        members.forEach(id => audience.members.add(id));
        audience.evaluations.push(evaluation.id);
        audiences.set(evaluation.stageId, audience);
      }
      const deliveries: Promise<unknown>[] = [];
      for (const [stageId, audience] of audiences) {
        const members = [...audience.members];
        for (let offset = 0; offset < members.length; offset += 1000) {
          deliveries.push(this.oneSignalService.sendToExternalUserIds(members.slice(offset, offset + 1000), {
            title: "📊 Evaluation Published",
            body: `Your submission for ${audience.name} has been evaluated! Check your results.`,
            data: { type: "evaluation_published", stageId, stageName: audience.name,
              ...(audience.evaluations.length === 1 ? { evaluationId: audience.evaluations[0] } : {}) },
            url: "/participant/submissions",
          }));
        }
      }
      await Promise.all(deliveries);
    } catch (error) {
      this.logger.error(`Failed to send evaluation published notifications: ${error.message}`);
    }
  }

  @Transactional("withdraw-evaluations")
  async unpublishEvaluations(evaluationIds: string[]): Promise<number> {
    await this.lockEvaluationTeams(evaluationIds);
    const evaluations = await this.evaluationRepo.find({ where: { id: In(evaluationIds) }, relations: ["stage"] });
    for (const evaluation of evaluations) {
      const submission = await this.submissionRepo.findOneBy({ teamId: evaluation.teamId, stageId: evaluation.stageId });
      if (submission && evaluation.publishedResult && releasedForSubmission(evaluation, submission, await this.teamRepo.findOneBy({ id: evaluation.teamId }), evaluation.stage)) {
        await this.evaluationRepo.manager.query(`INSERT INTO audit_logs(action,entity_type,entity_id,description,before,metadata)
          VALUES ('update','Evaluation',$1,'Withdrew published assessment',$2::jsonb,$3::jsonb)`,
          [evaluation.id, JSON.stringify(evaluation.publishedResult), JSON.stringify({ source: "publication_withdrawal" })]);
        Object.assign(submission, { status: SubmissionStatus.PENDING_APPROVAL, score: null, feedback: null, evaluationNotes: null,
          evaluatedAt: null, approvedAt: null, approvalNotes: null, rejectedAt: null, rejectionReason: null });
        await this.submissionRepo.save(submission);
      }
      Object.assign(evaluation, { isPublished: false, publishedAt: null, publishedResult: null });
      await this.evaluationRepo.save(evaluation);
    }
    return evaluations.length;
  }

  async updateAIWeight(evaluationId: string, aiWeight: number): Promise<Evaluation> {
    const evaluation = await this.evaluationRepo.findOne({
      where: { id: evaluationId },
    });

    if (!evaluation) {
      throw new NotFoundException("Evaluation not found");
    }

    throw new BadRequestException("AI/human blending is no longer supported. Human scores override AI per criterion.");
  }
}
