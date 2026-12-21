import { participantSubmissionView } from "@/common/services/evaluation-publication";
import { grantStageCorrection, stageBriefContext } from "@/common/services/stage-corrections";
import { warmupConfigHash } from "@/common/services/team-workflow";
import { applyTeamStageTiming, resolveTeamStageTiming } from "@/common/services/team-stage-timing";
import { reconcileTeamBuildActivation } from "@/common/services/team-rules";
import { Optional } from "@nestjs/common";
import { randomUUID } from "crypto";
import { EvaluationsService } from "../evaluations/evaluations.service";
import { EvaluationJob, EvaluationJobStatus } from "@/database/entities/evaluation.entity";
import { assertProposalReadyForWarmup, warmupEvidenceIsCurrent } from "@/common/services/team-workflow";
import { afterCommit } from "@/common/decorators/transactional.decorator";
import { assertProblemChosen, assertProposalPassed } from "@/common/services/team-workflow";
import { isLearningCertificationIssue, PROPOSAL_FIELDS, PROPOSAL_REVIEW_CRITERIA, validateProgrammeForm, WARMUP_REVIEW_CHECKS } from "@acmp/shared";
import { parseStageTimestamp } from "@/common/services/stage-time";
import { assertChallengeStarted } from "@/common/services/team-rules";
import { Transactional } from "@/common/decorators/transactional.decorator";
import { scoreAgainstRubric } from "@/common/services/rubric-scoring";
import { UploadService } from "@/common/services/upload.service";
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { In, Repository } from "typeorm";
import {
  Stage,
  Submission,
  SubmissionHistory,
  SubmissionStatus,
  StageRequirements,
  TeamStageTiming,
} from "@/database/entities/stage.entity";
import { Cohort } from "@/database/entities/cohort.entity";
import { Team, TeamMember } from "@/database/entities/team.entity";
import { User, Role } from "@/database/entities/user.entity";
import { NotificationTriggersService } from "@/modules/notifications/notification-triggers.service";
import {
  CreateStageDto,
  UpdateStageDto,
  SaveSubmissionDraftDto,
  SubmitSubmissionDto,
  EvaluateSubmissionDto,
  StageQueryDto,
  SubmissionQueryDto,
  ApproveSubmissionDto,
  RejectSubmissionDto,
  SubmissionApprovalQueryDto,
} from "./dto/submission.dto";

@Injectable()
export class SubmissionsService {
  constructor(
    @InjectRepository(Stage)
    private stageRepository: Repository<Stage>,
    @InjectRepository(Submission)
    private submissionRepository: Repository<Submission>,
    @InjectRepository(SubmissionHistory)
    private historyRepository: Repository<SubmissionHistory>,
    @InjectRepository(Team)
    private teamRepository: Repository<Team>,
    @InjectRepository(TeamMember)
    private teamMemberRepository: Repository<TeamMember>,
    @InjectRepository(User)
    private userRepository: Repository<User>,
    private notificationTriggers: NotificationTriggersService,
    private uploads: UploadService,
    @Optional() private readonly evaluations?: EvaluationsService,
  ) {}

  // ============ Stage Operations ============

  async createStage(dto: CreateStageDto): Promise<Stage> {
    if (await this.stageRepository.exists({ where: { cohortId: dto.cohortId, workflowKey: "team" } })) throw new BadRequestException("ATF cohorts use six fixed steps; edit their dates and instructions instead");
    if (dto.evaluationCriteria) scoreAgainstRubric(dto.evaluationCriteria, dto.evaluationCriteria.map(item => ({ criterionId: item.id, score: 0 })));
    const stage = this.stageRepository.create({
      ...dto,
      startDate: dto.startDate ? parseStageTimestamp(dto.startDate) : undefined,
      deadline: parseStageTimestamp(dto.deadline),
    });
    return this.stageRepository.save(stage);
  }

  @Transactional()
  async updateStage(id: string, dto: UpdateStageDto): Promise<Stage> {
    if (dto.evaluationCriteria) scoreAgainstRubric(dto.evaluationCriteria, dto.evaluationCriteria.map(item => ({ criterionId: item.id, score: 0 })));
    const stage = await this.stageRepository.findOne({ where: { id } });
    if (!stage) {
      throw new NotFoundException("Stage not found");
    }

    const previousWarmupHash = stage.workflowKey === "warmup" ? warmupConfigHash(stage) : undefined;
    const oldExercise = stage.requirements?.exerciseUrl;
    const oldAccepted = stage.requirements?.warmupAcceptedConfigHashes || [];
    const wasAi = stage.requiresAiEvaluation;
    const wasAutomatic = stage.requirements?.proposalAiAutoApproval;
    if (!stage.workflowKey && await this.stageRepository.exists({ where: { cohortId: stage.cohortId, workflowKey: "team" } })) throw new BadRequestException("Historical stages are read-only");
    if (stage.workflowKey) {
      const allowed = new Set(["deadline", "startDate", "instructions", "description", "allowLateSubmissions"]);
      if (stage.workflowKey !== "warmup") allowed.add("evaluationCriteria");
      if (["problem", "proposal", "warmup"].includes(stage.workflowKey)) allowed.add("requirements");
      if (stage.workflowKey === "proposal") allowed.add("requiresAiEvaluation");
      if (Object.entries(dto).some(([key, value]) => value !== undefined && !allowed.has(key))) {
        throw new BadRequestException("Only dates, instructions, late-submission policy and review criteria can change for fixed steps, along with step-specific settings");
      }
      if (stage.workflowKey === "proposal" && dto.requiresAiEvaluation === null) throw new BadRequestException("Select whether to enable AI proposal review");
    }
    if (stage.workflowKey === "problem" && dto.requirements && (Object.keys(dto.requirements).some(key => key !== "minimumConsultations") || !Number.isInteger(dto.requirements.minimumConsultations) || dto.requirements.minimumConsultations! < 0 || dto.requirements.minimumConsultations! > 100)) throw new BadRequestException("Set a consultation minimum between 0 and 100");
    if (stage.workflowKey && dto.requirements === null) throw new BadRequestException("Stage requirements must be an object");
    if (stage.workflowKey === "proposal") {
      if (dto.requirements && (Object.keys(dto.requirements).length !== 1 || typeof dto.requirements.proposalAiAutoApproval !== "boolean")) {
        throw new BadRequestException("Select whether AI makes proposal decisions");
      }
      const automatic = dto.requirements?.proposalAiAutoApproval ?? stage.requirements?.proposalAiAutoApproval;
      if (automatic && !(dto.requiresAiEvaluation ?? stage.requiresAiEvaluation)) {
        throw new BadRequestException("Enable AI evaluation before enabling automatic proposal decisions");
      }
      if (dto.requirements) dto.requirements = { ...stage.requirements, ...dto.requirements };
    }
    if (stage.workflowKey === "warmup" && dto.requirements) {
      if (Object.keys(dto.requirements).some(key => key !== "exerciseUrl")) throw new BadRequestException("Only the warmup exercise URL can be configured");
      if (dto.requirements.exerciseUrl !== undefined && (typeof dto.requirements.exerciseUrl !== "string" || dto.requirements.exerciseUrl.length > 2000)) throw new BadRequestException("Provide an HTTPS exercise URL up to 2000 characters");
      if (dto.requirements.exerciseUrl) { try { const url = new URL(dto.requirements.exerciseUrl); if (url.protocol !== "https:" || url.username || url.password) throw new Error(); } catch { throw new BadRequestException("Provide an HTTPS exercise URL"); } }
    }
    if (stage.workflowKey) await this.stageRepository.manager.query("SELECT id FROM cohorts WHERE id=$1 FOR UPDATE", [stage.cohortId]);
    const cohort = stage.workflowKey ? await this.stageRepository.manager.findOneBy(Cohort, { id: stage.cohortId }) : null;
    if (cohort?.stageTimingMode === "rolling" && (dto.deadline !== undefined || dto.startDate !== undefined)) throw new BadRequestException("This cohort uses rolling timing; configure its day allowances instead of stage dates");
    Object.assign(stage, {
      ...Object.fromEntries(Object.entries(dto).filter(([, value]) => value !== undefined)),
      startDate: dto.startDate === null ? null : dto.startDate ? parseStageTimestamp(dto.startDate) : stage.startDate,
      deadline: dto.deadline ? parseStageTimestamp(dto.deadline) : stage.deadline,
    });

    if (cohort?.stageTimingMode !== "rolling" && stage.startDate && stage.startDate > stage.deadline) throw new BadRequestException("The opening date must not follow the deadline");
    if (cohort?.stageTimingMode !== "rolling" && (stage.workflowKey === "team" || stage.workflowKey === "proposal")) {
      const other = await this.stageRepository.findOne({ where: { cohortId: stage.cohortId, workflowKey: stage.workflowKey === "team" ? "proposal" : "team" } });
      if (other && (stage.workflowKey === "team" ? stage.deadline > other.deadline : stage.deadline < other.deadline)) throw new BadRequestException("The learning-certification deadline cannot precede team joining");
    }
    if (stage.workflowKey === "warmup") {
      const editorial = oldExercise === stage.requirements?.exerciseUrl;
      stage.requirements = { ...stage.requirements, warmupAcceptedConfigHashes: editorial
        ? [...new Set([...oldAccepted, ...(previousWarmupHash ? [previousWarmupHash] : [])])] : [] };
    }
    const saved = await this.stageRepository.save(stage);
    if (saved.workflowKey === "proposal" && saved.requiresAiEvaluation && (!wasAi || (!wasAutomatic && saved.requirements?.proposalAiAutoApproval))) {
      afterCommit(this, () => this.evaluations?.backfillStageProposals(saved.id));
    }
    return saved;
  }

  async deleteStage(id: string): Promise<void> {
    const stage = await this.stageRepository.findOne({ where: { id } });
    if (!stage) {
      throw new NotFoundException("Stage not found");
    }

    if (stage.workflowKey) throw new BadRequestException("The six ATF steps cannot be deleted");
    // Check for submissions
    const submissionCount = await this.submissionRepository.count({
      where: { stageId: id },
    });
    if (submissionCount > 0) {
      throw new BadRequestException("Cannot delete stage with existing submissions");
    }

    await this.stageRepository.remove(stage);
  }

  async getStage(id: string): Promise<Stage> {
    const stage = await this.stageRepository.findOne({
      where: { id },
      relations: ["cohort"],
    });
    if (!stage) {
      throw new NotFoundException("Stage not found");
    }
    return stage;
  }

  async personalizeStages(stages: Stage[], user?: { role: string; id: string; cohortId?: string }): Promise<Stage[]> {
    if (user?.role !== "participant") return stages;
    const team = await this.getTeamForParticipant(user.id);
    const clocks = team ? await resolveTeamStageTiming(this.teamRepository.manager, team) : new Map();
    const corrections = team && !clocks.size ? await this.teamRepository.manager.find(TeamStageTiming, { where: { teamId: team.id } }) : [];
    const cohort = !team && user.cohortId ? await this.teamRepository.manager.findOneBy(Cohort, { id: user.cohortId }) : null;
    for (const stage of stages) {
      if (stage.cohortId !== user.cohortId) throw new ForbiddenException("Stage must belong to your cohort");
      const clock = clocks.get(stage.id);
      if (clock) { stage.teamTiming = clock; stage.startDate = clock.startedAt ? new Date(clock.startedAt) : null; if (clock.dueAt) stage.deadline = new Date(clock.dueAt); }
      else if (team) {
        const correction = corrections.find(record => record.stageId === stage.id && record.contextBriefId === stageBriefContext(stage, team))?.correctionDueAt;
        if (correction && correction > stage.deadline) stage.deadline = correction;
      } else {
        if (cohort?.stageTimingMode === "rolling") stage.teamTiming = { mode: "rolling", startedAt: null, dueAt: null, completedAt: null, allowedDays: stage.allowedDays,
          previousStageId: stage.previousStageId, previousStageName: stages.find(item => item.id === stage.previousStageId)?.name || null, unlocked: stage.workflowKey === "team" && cohort.formationOpen };
      }
    }
    return stages;
  }

  async getStages(query: StageQueryDto): Promise<Stage[]> {
    const qb = this.stageRepository.createQueryBuilder("stage");

    if (query.cohortId) {
      qb.andWhere("stage.cohort_id = :cohortId", { cohortId: query.cohortId });
    }

    if (query.activeOnly) {
      qb.andWhere("stage.is_active = true");
    }

    qb.orderBy("stage.sort_order", "ASC").addOrderBy("stage.number", "ASC");

    const stages = await qb.getMany();
    if (query.activeOnly === false) return stages;
    const fixedCohorts = new Set(stages.filter(stage => stage.workflowKey).map(stage => stage.cohortId));
    return stages.filter(stage => stage.workflowKey || !fixedCohorts.has(stage.cohortId));
  }

  async getStagesWithStats(cohortId: string): Promise<Array<Stage & { stats: any }>> {
    const stages = await this.getStages({ cohortId, activeOnly: false });

    const stagesWithStats: Array<Stage & { stats: any }> = await Promise.all(
      stages.map(async (stage) => {
        const stats = await this.submissionRepository
          .createQueryBuilder("s")
          .select("s.status", "status")
          .addSelect("COUNT(*)", "count")
          .where("s.stage_id = :stageId", { stageId: stage.id })
          .groupBy("s.status")
          .getRawMany();

        const statusCounts = stats.reduce(
          (acc, { status, count }) => {
            acc[status] = parseInt(count, 10);
            return acc;
          },
          { draft: 0, submitted: 0, late: 0, pending_approval: 0, approved: 0, rejected: 0, evaluated: 0 },
        );

        return {
          ...stage,
          stats: {
            ...statusCounts,
            total: Object.values(statusCounts).reduce((a: number, b: number) => a + b, 0),
          },
        } as Stage & { stats: any };
      }),
    );

    return stagesWithStats;
  }

  // ============ Submission Operations ============

  async getTeamForParticipant(participantId: string): Promise<Team | null> {
    if (!participantId) throw new ForbiddenException("Participant authentication is required");
    const membership = await this.teamMemberRepository.findOne({
      where: { participantId, status: "confirmed" as any },
      relations: ["team"],
    });
    return membership?.team || null;
  }

  @Transactional()
  async saveDraft(
    participantId: string,
    dto: SaveSubmissionDraftDto,
  ): Promise<Submission> {
    const team = await this.getTeamForParticipant(participantId);
    if (!team) {
      throw new ForbiddenException("You must be part of a team to submit");
    }

    await this.teamRepository.manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [team.id]);
    Object.assign(team, await this.teamRepository.findOneByOrFail({ id: team.id }));
    const stage = await applyTeamStageTiming(this.teamRepository.manager, await this.getStage(dto.stageId), team);
    
    // Check existing submission to see if it's rejected (allows editing)
    const existingSubmission = await this.submissionRepository.findOne({
      where: { teamId: team.id, stageId: dto.stageId },
    });
    this.assertRevision(existingSubmission, dto.expectedVersion);
    await this.assertEvaluationIdle(team.id, stage.id);
    const forNewBrief = !!stage.workflowKey && !!existingSubmission?.content.briefId && existingSubmission.content.briefId !== team.briefId;
    const isRejectedSubmission = existingSubmission?.status === SubmissionStatus.REJECTED;
    this.assertSubmissionAllowed(team, stage, isRejectedSubmission);
    await this.assertWorkflowSubmission(team, stage, dto.content, false, participantId);
    if (dto.fileUrls) dto.fileUrls = await this.uploads.validateSubmissionDocuments(dto.fileUrls, team.id, stage.requirements.documentMaxSize, stage.requirements.documentTypes);
    if (dto.videoUrl) await this.uploads.validateSubmissionVideo(dto.videoUrl, team.id, stage.requirements.videoMaxSize, stage.requirements.videoMaxDuration);
    
    // Allow editing if stage is open OR if submission was rejected (for resubmission)
    if (!stage.isOpen() && !isRejectedSubmission) {
      throw new BadRequestException("Stage is not open for submissions");
    }

    let submission = existingSubmission;

    if (submission) {
      // Warmup revisions are allowed while the personalized stage window is open.
      if (submission.status !== SubmissionStatus.DRAFT && submission.status !== SubmissionStatus.REJECTED && !forNewBrief && stage.workflowKey !== "warmup") {
        throw new BadRequestException("Cannot edit a submitted submission");
      }

      // Save history before update
      await this.saveHistory(submission, participantId);

      // Update existing draft (or rejected submission being revised)
      submission.content = dto.content || submission.content;
      submission.fileUrls = dto.fileUrls || submission.fileUrls;
      submission.videoUrl = dto.videoUrl ?? submission.videoUrl;
      submission.version += 1;
      submission.lastSavedAt = new Date();
      if (forNewBrief) { submission.status = SubmissionStatus.DRAFT; Object.assign(submission, { submittedAt: null, submittedBy: null, isLate: false, lateMinutes: 0, approvedAt: null, approvedBy: null, approvalNotes: null, evaluatedAt: null, evaluatedBy: null, evaluationNotes: null, feedback: null, score: null, rejectedAt: null, rejectedBy: null, rejectionReason: null }); }
      // If it was rejected, keep it as rejected until they resubmit
    } else {
      // Create new draft
      submission = this.submissionRepository.create({
        teamId: team.id,
        stageId: dto.stageId,
        status: SubmissionStatus.DRAFT,
        content: dto.content || {},
        fileUrls: dto.fileUrls || [],
        videoUrl: dto.videoUrl,
        lastSavedAt: new Date(),
      });
    }

    if (stage.workflowKey === "proposal") submission.content = { ...submission.content, briefId: team.briefId, schemaVersion: 1 };
    if (stage.workflowKey === "warmup") {
      submission.status = SubmissionStatus.DRAFT;
      Object.assign(submission, { submittedAt: null, submittedBy: null, isLate: false, lateMinutes: 0 });
      await this.resetWarmupReview(submission, team);
    }
    const saved = await this.submissionRepository.save(submission);
    if (stage.workflowKey === "warmup" && stage.teamTiming) await resolveTeamStageTiming(this.teamRepository.manager, team);
    return saved;
  }

  @Transactional()
  async submit(
    participantId: string,
    dto: SubmitSubmissionDto,
  ): Promise<Submission> {
    const team = await this.getTeamForParticipant(participantId);
    if (!team) {
      throw new ForbiddenException("You must be part of a team to submit");
    }

    await this.teamRepository.manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [team.id]);
    Object.assign(team, await this.teamRepository.findOneByOrFail({ id: team.id }));
    const stage = await applyTeamStageTiming(this.teamRepository.manager, await this.getStage(dto.stageId), team);
    
    // Check if stage allows submissions
    const now = new Date();
    const isPastDeadline = now > stage.deadline;
    
    let submission = await this.submissionRepository.findOne({
      where: { teamId: team.id, stageId: dto.stageId },
    });

    this.assertRevision(submission, dto.expectedVersion);
    await this.assertEvaluationIdle(team.id, stage.id);
    // Rejected programme submissions use their automatic correction window.
    const forNewBrief = !!stage.workflowKey && !!submission?.content.briefId && submission.content.briefId !== team.briefId;
    const isResubmission = submission?.status === SubmissionStatus.REJECTED;
    this.assertSubmissionAllowed(team, stage, isResubmission);
    await this.assertWorkflowSubmission(team, stage, dto.content || submission?.content, true, participantId);
    
    if (isPastDeadline && !stage.allowLateSubmissions && !isResubmission) {
      throw new BadRequestException("Deadline has passed and late submissions are not allowed");
    }

    if (submission && submission.status !== SubmissionStatus.DRAFT && submission.status !== SubmissionStatus.REJECTED && !forNewBrief && !["proposal", "warmup", "build"].includes(stage.workflowKey || "")) {
      throw new BadRequestException("Submission has already been submitted");
    }

    // Validate required fields
    const content = dto.content || submission?.content || {};
    const fileUrls = await this.uploads.validateSubmissionDocuments(dto.fileUrls || submission?.fileUrls || [], team.id, stage.requirements.documentMaxSize, stage.requirements.documentTypes);
    const videoUrl = dto.videoUrl ?? submission?.videoUrl;
    await this.uploads.validateSubmissionVideo(videoUrl, team.id, stage.requirements.videoMaxSize, stage.requirements.videoMaxDuration);

    if (stage.workflowKey === "build") {
      await this.uploads.validateSubmissionVideo(videoUrl, team.id, 100, undefined, true);
      if (!fileUrls.some(file => /\.pptx?(?:$|\?)/i.test(file.url) && ["application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation"].includes(file.type))) throw new BadRequestException("Upload PowerPoint slides (PPT or PPTX)");
      if (content.acceptApacheLicense !== true) throw new BadRequestException("Confirm that the submitted code is under Apache 2.0");
    }
    // For GitHub requirement, check team's githubRepoUrl
    this.validateRequirements(stage.requirements, {
      content,
      fileUrls,
      githubRepoUrl: team.githubRepoUrl,
      videoUrl,
    });

    // Calculate late minutes
    let isLate = false;
    let lateMinutes = 0;
    if (isPastDeadline) {
      isLate = true;
      lateMinutes = Math.ceil((now.getTime() - stage.deadline.getTime()) / 60000);
    }

    if (submission) {
      // Save history
      await this.saveHistory(submission, participantId);

      submission.content = content;
      submission.fileUrls = fileUrls;
      submission.videoUrl = videoUrl;
      // If stage requires manual approval, set to pending_approval instead of submitted/late
      if ((stage.requiresManualApproval || stage.workflowKey === "proposal") && stage.workflowKey !== "warmup") {
        submission.status = SubmissionStatus.PENDING_APPROVAL;
      } else {
        submission.status = isLate ? SubmissionStatus.LATE : SubmissionStatus.SUBMITTED;
      }
      submission.submittedAt = now;
      submission.submittedBy = participantId;
      submission.isLate = isLate;
      submission.lateMinutes = lateMinutes;
      submission.version += 1;
    } else {
      // Determine status based on whether stage requires manual approval
      let status: SubmissionStatus;
      if ((stage.requiresManualApproval || stage.workflowKey === "proposal") && stage.workflowKey !== "warmup") {
        status = SubmissionStatus.PENDING_APPROVAL;
      } else {
        status = isLate ? SubmissionStatus.LATE : SubmissionStatus.SUBMITTED;
      }

      submission = this.submissionRepository.create({
        teamId: team.id,
        stageId: dto.stageId,
        status,
        content,
        fileUrls,
        videoUrl,
        submittedAt: now,
        submittedBy: participantId,
        isLate,
        lateMinutes,
      });
    }

    if (stage.workflowKey === "proposal") {
      submission.content = { ...submission.content, briefId: team.briefId, schemaVersion: 1 };
      Object.assign(submission, { approvedAt: null, approvedBy: null, approvalNotes: null, evaluatedAt: null, evaluatedBy: null, evaluationNotes: null, feedback: null, score: null, rejectedAt: null, rejectedBy: null, rejectionReason: null });
    }
    if (stage.workflowKey === "build") {
      submission.githubUrl = team.githubRepoUrl;
      submission.content = { ...submission.content, briefId: team.briefId, schemaVersion: 1 };
      Object.assign(submission, { evaluatedAt: null, evaluatedBy: null, evaluationNotes: null, feedback: null, score: null, approvedAt: null, approvedBy: null, approvalNotes: null, rejectedAt: null, rejectedBy: null, rejectionReason: null });
    }
    if (stage.workflowKey === "warmup") {
      await this.resetWarmupReview(submission, team);
    }
    if (stage.workflowKey !== "warmup") await this.submissionRepository.manager.update(EvaluationJob,
      { teamId: team.id, stageId: stage.id, status: In([EvaluationJobStatus.PENDING, EvaluationJobStatus.FAILED]) },
      { status: EvaluationJobStatus.CANCELLED, error: "A newer submission replaced this review" });
    const savedSubmission = await this.submissionRepository.save(submission);
    if (stage.teamTiming) await resolveTeamStageTiming(this.teamRepository.manager, team);
    if (stage.workflowKey === "proposal" && stage.requiresAiEvaluation && this.evaluations) {
      const job = await this.evaluations.recordProposalJob(this.submissionRepository.manager, stage, team, savedSubmission);
      if (job) afterCommit(this, () => this.evaluations!.dispatchPendingJob(job.id));
    }
    if (stage.workflowKey === "warmup") {
      const manager = this.submissionRepository.manager;
      const id = randomUUID();
      await manager.save(EvaluationJob, manager.create(EvaluationJob, { id, bullJobId: id, teamId: team.id, stageId: stage.id, cohortId: team.cohortId, status: EvaluationJobStatus.PENDING,
        submissionContext: { submissionId: savedSubmission.id, submissionVersion: savedSubmission.version } }));
      if (this.evaluations) afterCommit(this, () => this.evaluations!.dispatchPendingJob(id));
    }


    // If stage requires manual approval, notify staff
    if ((stage.requiresManualApproval || stage.workflowKey === "proposal") && stage.workflowKey !== "warmup" && !(stage.workflowKey === "proposal" && stage.requirements.proposalAiAutoApproval)) {
      await this.notifyStaffOfPendingApproval(savedSubmission, team, stage);
    }

    return savedSubmission;
  }

  private assertRevision(submission: Submission | null, expected?: number): void {
    if (expected !== undefined && expected !== (submission?.version || 0)) throw new ConflictException("A teammate saved a newer version. Your changes are preserved; reload and review the latest submission before saving.");
  }

  private async assertEvaluationIdle(teamId: string, stageId: string): Promise<void> {
    if (await this.submissionRepository.manager.existsBy(EvaluationJob, { teamId, stageId, status: EvaluationJobStatus.PROCESSING })) {
      throw new ConflictException("Evaluation is in progress. Wait for it to finish before editing or resubmitting.");
    }
  }

  private async withEvaluationStatus(submission: Submission | null): Promise<Submission | null> {
    if (submission && await this.submissionRepository.manager.existsBy(EvaluationJob, { teamId: submission.teamId, stageId: submission.stageId, status: EvaluationJobStatus.PROCESSING })) submission.evaluationStatus = "processing";
    return submission;
  }

  private async resetWarmupReview(submission: Submission, team: Team): Promise<void> {
    const content = submission.content;
    submission.content = { deploymentUrl: content.deploymentUrl, repositoryUrl: content.repositoryUrl, testAccountShared: content.testAccountShared === true, briefId: team.briefId, schemaVersion: 2 };
    submission.githubUrl = content.repositoryUrl;
    Object.assign(submission, { evaluatedAt: null, evaluatedBy: null, evaluationNotes: null, feedback: null, score: null, approvedAt: null, approvedBy: null, approvalNotes: null, rejectedAt: null, rejectedBy: null, rejectionReason: null });
    // Queued and running workers observe cancellation before committing their result.
    await this.submissionRepository.manager.update(EvaluationJob, {
      teamId: team.id, stageId: submission.stageId,
      status: In([EvaluationJobStatus.PENDING, EvaluationJobStatus.PROCESSING, EvaluationJobStatus.FAILED]),
    }, { status: EvaluationJobStatus.CANCELLED, error: "Warmup revised; the previous evaluation no longer applies" });
  }

  private async assertWorkflowSubmission(team: Team, stage: Stage, content: Record<string, any> | undefined, final: boolean, participantId: string) {
    if (stage.workflowKey) {
      const member = await this.teamMemberRepository.findOne({ where: { teamId: team.id, participantId, status: "confirmed" as any } });
      if (!member || !["lead", "co_lead"].includes(member.role)) throw new ForbiddenException("Only the confirmed team lead or co-lead can submit");
    }
    if (stage.workflowKey === "proposal") {
      await assertProblemChosen(this.teamRepository.manager, team.id);
      if (content?.briefId && content.briefId !== team.briefId) throw new BadRequestException("The proposal must address the team's assigned brief");
      const errors = validateProgrammeForm(PROPOSAL_FIELDS, content || {}, final);
      if (errors.length) throw new BadRequestException(errors.join("; "));
    } else if (stage.workflowKey === "warmup") {
      await assertProposalReadyForWarmup(this.teamRepository.manager, team);
      const { report } = await assertProblemChosen(this.teamRepository.manager, team.id);
      const warmupIssues = report.challengeIssues.filter(issue => !isLearningCertificationIssue(issue));
      if (warmupIssues.length) throw new BadRequestException(warmupIssues.map(issue => issue.message).join("; "));
      if (!stage.requirements.exerciseUrl) throw new BadRequestException("ATF has not configured the warmup exercise link yet");
      if (final) {
        try { if (typeof content?.deploymentUrl !== "string" || content.deploymentUrl.length > 2000) throw new Error(); const url = new URL(content.deploymentUrl); if (url.protocol !== "https:" || url.username || url.password || url.port && url.port !== "443") throw new Error(); } catch { throw new BadRequestException("Provide the public HTTPS URL of your deployed warmup web app"); }
        try {
          if (typeof content?.repositoryUrl !== "string" || content.repositoryUrl.length > 500) throw new Error();
          const url = new URL(content.repositoryUrl);
          if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash || url.pathname === "/") throw new Error();
        } catch { throw new BadRequestException("Provide the HTTPS link to the warmup source repository"); }
        if (content?.testAccountShared !== undefined && content.testAccountShared !== true) throw new BadRequestException("Confirm that you shared a disposable test account with ATF");
      }
    } else if (stage.workflowKey === "build") {
      await assertProposalPassed(this.teamRepository.manager, team);
      await assertChallengeStarted(this.teamRepository.manager, team.id);
    } else if (stage.workflowKey) throw new BadRequestException("This step is completed by team membership, brief approval or staff review; it has no submission form");
    else {
      if (await this.stageRepository.exists({ where: { cohortId: team.cohortId, workflowKey: "team" } })) throw new BadRequestException("Historical submissions are read-only; use the six ATF steps");
      await assertChallengeStarted(this.teamRepository.manager, team.id);
    }
  }

  private assertSubmissionAllowed(team: Team, stage: Stage, resubmission: boolean): void {
    if (team.cohortId !== stage.cohortId) throw new ForbiddenException("Stage and team must belong to the same cohort");
    if (team.status === "disqualified") throw new ForbiddenException("Disqualified teams cannot submit");
    if (!stage.isActive || (stage.startDate && stage.startDate > new Date())) throw new BadRequestException("Stage is not open for submissions");
    if ((!resubmission || stage.workflowKey) && !stage.isOpen()) throw new BadRequestException("Stage is not open for submissions");
  }

  private validateRequirements(
    requirements: StageRequirements,
    data: {
      content: Record<string, any>;
      fileUrls: any[];
      githubRepoUrl?: string;
      videoUrl?: string;
    },
  ): void {
    const errors: string[] = [];
    const text = String(data.content?.textContent || "").trim();
    if (requirements.textRequired && !text) errors.push("Text content is required");
    if (requirements.textMinLength && text.length < requirements.textMinLength) errors.push("Text content is too short");
    if (requirements.textMaxLength && text.length > requirements.textMaxLength) errors.push("Text content is too long");
    if (requirements.urlRequired) {
      try {
        const url = new URL(String(data.content?.customUrl || ""));
        if (!["http:", "https:"].includes(url.protocol)) throw new Error();
      } catch { errors.push("A valid HTTP(S) URL is required"); }
    }
    for (const file of data.fileUrls) {
      if (requirements.documentMaxSize && (!Number.isFinite(file.size) || file.size > requirements.documentMaxSize * 1024 * 1024)) errors.push("Document exceeds the allowed size");
      const extension = String(file.name || "").split(".").pop()?.toLowerCase();
      if (requirements.documentTypes?.length && !requirements.documentTypes.includes(extension || "")) errors.push("Document type is not allowed");
    }

    // Minimum validation: must have at least one file OR some content
    const hasFiles = data.fileUrls && data.fileUrls.length > 0;
    const hasContent = data.content && Object.keys(data.content).some(key => {
      const value = data.content[key];
      return value !== null && value !== undefined && value !== '';
    });
    const hasGithub = !!data.githubRepoUrl;
    const hasVideo = !!data.videoUrl;

    if (!hasFiles && !hasContent && !hasGithub && !hasVideo) {
      errors.push("Submission must include at least one file, content, GitHub URL, or video URL");
    }

    // Stage-specific requirements
    if (requirements.documentRequired && data.fileUrls.length === 0) {
      errors.push("Document upload is required");
    }

    if (requirements.githubRequired && !data.githubRepoUrl) {
      errors.push("Team must have a GitHub repository URL set");
    }

    if (requirements.videoRequired && !data.videoUrl) {
      errors.push("Video URL is required");
    }

    if (requirements.additionalFields) {
      for (const field of requirements.additionalFields) {
        if (field.type === "url" && data.content[field.name]) {
          try { if (!["http:", "https:"].includes(new URL(data.content[field.name]).protocol)) throw new Error(); } catch { errors.push(`${field.label} must be an HTTP(S) URL`); }
        }
        if (field.required && !data.content[field.name]) {
          errors.push(`${field.label} is required`);
        }
      }
    }

    if (errors.length > 0) {
      throw new BadRequestException(errors.join(", "));
    }
  }

  private async saveHistory(
    submission: Submission,
    savedBy: string,
  ): Promise<void> {
    const history = this.historyRepository.create({
      submissionId: submission.id,
      version: submission.version,
      content: submission.content,
      fileUrls: submission.fileUrls,
      videoUrl: submission.videoUrl,
      githubUrl: submission.githubUrl,
      savedBy,
    });
    await this.historyRepository.save(history);
  }

  async getSubmission(id: string): Promise<Submission> {
    const submission = await this.submissionRepository.findOne({
      where: { id },
      relations: ["stage", "team"],
    });
    if (!submission) {
      throw new NotFoundException("Submission not found");
    }
    return (await this.withEvaluationStatus(submission))!;
  }

  async participantView(submission: Submission | null) {
    return participantSubmissionView(this.submissionRepository.manager, submission);
  }

  async getTeamSubmissions(participantId: string): Promise<Submission[]> {
    const team = await this.getTeamForParticipant(participantId);
    if (!team) {
      return [];
    }

    const submissions = await this.submissionRepository.find({
      where: { teamId: team.id }, relations: ["stage"], order: { createdAt: "DESC" },
    });
    return Promise.all(submissions.map(s => participantSubmissionView(this.submissionRepository.manager, s))) as Promise<Submission[]>;
  }

  async getTeamSubmissionForStage(
    participantId: string,
    stageId: string,
  ): Promise<Submission | null> {
    const team = await this.getTeamForParticipant(participantId);
    if (!team) {
      return null;
    }

    return this.participantView(await this.withEvaluationStatus(await this.submissionRepository.findOne({
      where: { teamId: team.id, stageId }, relations: ["stage"],
    })));
  }

  async getSubmissions(query: SubmissionQueryDto): Promise<{
    submissions: Submission[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = query.page || 1;
    const limit = query.limit || 20;

    const qb = this.submissionRepository
      .createQueryBuilder("submission")
      .leftJoinAndSelect("submission.stage", "stage")
      .leftJoinAndSelect("submission.team", "team");

    if (query.stageId) {
      qb.andWhere("submission.stage_id = :stageId", { stageId: query.stageId });
    }

    if (query.teamId) {
      qb.andWhere("submission.team_id = :teamId", { teamId: query.teamId });
    }

    if (query.status) {
      qb.andWhere("submission.status = :status", { status: query.status });
    }

    // Joined pagination resolves entity properties before generating SQL.
    // Database column names here make TypeORM's DISTINCT ordering fail.
    qb.orderBy("submission.submittedAt", "DESC", "NULLS LAST")
      .addOrderBy("submission.createdAt", "DESC")
      .addOrderBy("submission.id", "DESC");

    const [submissions, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return { submissions, total, page, limit };
  }

  // ============ Evaluation Operations ============

  @Transactional()
  async evaluateSubmission(
    id: string,
    evaluatorId: string,
    dto: EvaluateSubmissionDto,
  ): Promise<Submission> {
    let submission = await this.getSubmission(id);
    if (["proposal", "warmup", "build"].includes(submission.stage?.workflowKey || "")) {
      await this.teamRepository.manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [submission.teamId]);
      submission = await this.getSubmission(id);
    }
    if (submission.stage?.workflowKey === "build") this.assertRevision(submission, dto.expectedVersion);

    if (submission.status === SubmissionStatus.DRAFT) {
      throw new BadRequestException("Cannot evaluate a draft submission");
    }

    if (submission.stage?.workflowKey === "warmup") throw new BadRequestException("Warmup results are recorded by AI evaluation");
    if (submission.stage?.workflowKey === "proposal") {
      if (submission.stage.requirements?.proposalAiAutoApproval) throw new BadRequestException("AI makes proposal decisions for this stage");
      if (![SubmissionStatus.SUBMITTED, SubmissionStatus.APPROVED, SubmissionStatus.PENDING_APPROVAL, SubmissionStatus.EVALUATED, SubmissionStatus.LATE].includes(submission.status)) throw new BadRequestException("Submit the current proposal for review before scoring it");
      if (dto.expectedVersion !== undefined && dto.expectedVersion !== submission.version) throw new BadRequestException("The proposal changed. Reload it before saving scores.");
      if (submission.content.briefId !== submission.team?.briefId) throw new BadRequestException("The team brief changed; a new proposal is required");
      if (!dto.criterionScores || Object.keys(dto.criterionScores).length !== PROPOSAL_REVIEW_CRITERIA.length || PROPOSAL_REVIEW_CRITERIA.some(({ id }) => !Number.isFinite(dto.criterionScores?.[id]) || dto.criterionScores![id] < 0 || dto.criterionScores![id] > 5)) throw new BadRequestException("Score all six proposal criteria from 0 to 5");
      submission.feedback = { ...dto.feedback, proposalScores: dto.criterionScores };
    } else if (dto.score === undefined) throw new BadRequestException("A score is required");
    submission.score = submission.stage?.workflowKey === "proposal" ? undefined : dto.score;
    submission.evaluationNotes = dto.evaluationNotes;
    if (submission.stage?.workflowKey !== "proposal") submission.feedback = dto.feedback;
    submission.evaluatedAt = new Date();
    submission.evaluatedBy = evaluatorId;
    submission.status = SubmissionStatus.EVALUATED;

    return this.submissionRepository.save(submission);
  }

  async getSubmissionHistory(submissionId: string): Promise<SubmissionHistory[]> {
    return this.historyRepository.find({
      where: { submissionId },
      order: { version: "DESC" },
    });
  }

  // ============ Approval Operations ============

  async getPendingApprovalSubmissions(query: SubmissionApprovalQueryDto): Promise<{
    submissions: Submission[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = query.page || 1;
    const limit = query.limit || 20;

    const qb = this.submissionRepository
      .createQueryBuilder("submission")
      .leftJoinAndSelect("submission.stage", "stage")
      .leftJoinAndSelect("submission.team", "team")
      .where("(stage.requiresManualApproval = true OR stage.workflowKey IN (:...reviewSteps))", { reviewSteps: ["proposal", "warmup"] });

    if (query.stageId) {
      qb.andWhere("submission.stageId = :stageId", { stageId: query.stageId });
    }

    if (query.cohortId) {
      qb.andWhere("stage.cohortId = :cohortId", { cohortId: query.cohortId });
    }

    if (query.status) {
      qb.andWhere("submission.status = :status", { status: query.status });
    }
    // When no status is provided, show all submissions for stages requiring manual approval
    // (no default filter to pending_approval - let the frontend control this)

    qb.orderBy("submission.submittedAt", "ASC"); // Oldest first for FIFO processing

    const [submissions, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return { submissions, total, page, limit };
  }

  @Transactional()
  async approveSubmission(
    id: string,
    approverId: string,
    dto: ApproveSubmissionDto,
  ): Promise<Submission> {
    let submission = await this.getSubmission(id);
    if (["proposal", "warmup", "build"].includes(submission.stage?.workflowKey || "")) {
      await this.teamRepository.manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [submission.teamId]);
      submission = await this.getSubmission(id);
    }
    if (submission.stage?.workflowKey === "build") this.assertRevision(submission, dto.expectedVersion);

    // Allow approval for pending_approval status, or late submissions on stages that require approval
    const stage = await this.stageRepository.findOne({ where: { id: submission.stageId } });
    if (stage?.requiresAiEvaluation) throw new BadRequestException("Publish the evaluation to release its decision and feedback");
    if (stage?.workflowKey === "warmup") {
      const result = submission.feedback?.warmup;
      if (!stage.isActive || submission.status !== SubmissionStatus.PENDING_APPROVAL || !result?.awaitingLiveReview) {
        throw new BadRequestException("The warmup is not awaiting live verification");
      }
      const { team } = await assertProblemChosen(this.teamRepository.manager, submission.teamId);
      await assertProposalReadyForWarmup(this.teamRepository.manager, team);
      if (dto.expectedVersion !== submission.version || !warmupEvidenceIsCurrent(submission, stage, team)) {
        throw new BadRequestException("The warmup submission or exercise changed. Reload it before reviewing.");
      }
      const requiredChecks = WARMUP_REVIEW_CHECKS.map(check => check.id);
      if (dto.warmupChecks?.length !== requiredChecks.length || !requiredChecks.every(id => dto.warmupChecks?.includes(id))) {
        throw new BadRequestException("Verify every required warmup check before marking it as passed");
      }
      result.passed = true;
      result.awaitingLiveReview = false;
      result.verifiedChecks = requiredChecks;
      submission.status = SubmissionStatus.EVALUATED;
      submission.evaluatedAt = submission.approvedAt = new Date();
      submission.evaluatedBy = submission.approvedBy = approverId;
      submission.approvalNotes = dto.approvalNotes;
      const saved = await this.submissionRepository.save(submission);
      await reconcileTeamBuildActivation(this.teamRepository.manager, submission.teamId, "warmup_evaluation");
      await this.notifyTeamOfApprovalResult(saved, true, dto.approvalNotes);
      return saved;
    }
    const canApprove = 
      submission.status === SubmissionStatus.PENDING_APPROVAL ||
      (submission.status === SubmissionStatus.LATE && stage?.requiresManualApproval) || (stage?.workflowKey === "proposal" && submission.status === SubmissionStatus.EVALUATED);

    if (!canApprove) {
      throw new BadRequestException("Submission is not pending approval");
    }

    if (stage?.workflowKey === "proposal") {
      if (stage.requirements?.proposalAiAutoApproval) throw new BadRequestException("AI makes proposal decisions for this stage");
      if (dto.expectedVersion !== undefined && dto.expectedVersion !== submission.version) throw new BadRequestException("The proposal changed. Reload it before approving.");
      await this.teamRepository.manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [submission.teamId]);
      const { team, report } = await assertProblemChosen(this.teamRepository.manager, submission.teamId);
      if (submission.content.briefId !== team.briefId) throw new BadRequestException("The team brief changed; a new proposal is required");
      const proposalIssues = report.challengeIssues.filter(issue => !isLearningCertificationIssue(issue));
      if (proposalIssues.length) throw new BadRequestException(proposalIssues.map(issue => issue.message).join("; "));
      if (!submission.evaluatedAt || !submission.feedback?.proposalScores) throw new BadRequestException("Score the six proposal criteria before approving");
    }
    submission.status = SubmissionStatus.APPROVED;
    submission.approvedAt = new Date();
    submission.approvedBy = approverId;
    submission.approvalNotes = dto.approvalNotes;

    const savedSubmission = await this.submissionRepository.save(submission);
    // Notify team members
    if (stage?.workflowKey === "proposal") await reconcileTeamBuildActivation(this.teamRepository.manager, submission.teamId, "proposal_approval");
    await this.notifyTeamOfApprovalResult(savedSubmission, true, dto.approvalNotes);

    return savedSubmission;
  }

  @Transactional()
  async rejectSubmission(
    id: string,
    rejecterId: string,
    dto: RejectSubmissionDto,
  ): Promise<Submission> {
    let submission = await this.getSubmission(id);
    if (["proposal", "warmup", "build"].includes(submission.stage?.workflowKey || "")) {
      await this.teamRepository.manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [submission.teamId]);
      submission = await this.getSubmission(id);
    }
    if (submission.stage?.workflowKey === "build") this.assertRevision(submission, dto.expectedVersion);

    // Allow rejection for pending_approval status, or late submissions on stages that require approval
    const stage = await this.stageRepository.findOne({ where: { id: submission.stageId } });
    if (stage?.requiresAiEvaluation) throw new BadRequestException("Publish the evaluation to release its decision and feedback");
    if (stage?.workflowKey === "warmup") {
      const result = submission.feedback?.warmup;
      if (submission.status !== SubmissionStatus.PENDING_APPROVAL || !result?.awaitingLiveReview || dto.expectedVersion !== submission.version || !dto.rejectionReason.trim()) {
        throw new BadRequestException("Reload the warmup awaiting live verification and explain what needs to change");
      }
      result.awaitingLiveReview = false;
    }
    if (stage?.workflowKey === "proposal" && stage.requirements?.proposalAiAutoApproval) throw new BadRequestException("AI makes proposal decisions for this stage");
    if (stage?.workflowKey === "proposal" && dto.expectedVersion !== undefined && dto.expectedVersion !== submission.version) throw new BadRequestException("The proposal changed. Reload it before requesting changes.");
    const canReject = 
      submission.status === SubmissionStatus.PENDING_APPROVAL ||
      (submission.status === SubmissionStatus.LATE && stage?.requiresManualApproval) || (["proposal", "build"].includes(stage?.workflowKey || "") && [SubmissionStatus.SUBMITTED, SubmissionStatus.APPROVED, SubmissionStatus.EVALUATED, SubmissionStatus.LATE].includes(submission.status));

    if (!canReject) {
      throw new BadRequestException("Submission is not pending approval");
    }

    submission.status = SubmissionStatus.REJECTED;
    submission.rejectedAt = new Date();
    submission.rejectedBy = rejecterId;
    submission.rejectionReason = dto.rejectionReason;

    if (stage?.workflowKey) {
      await this.submissionRepository.manager.update(EvaluationJob, { teamId: submission.teamId, stageId: submission.stageId, status: In([EvaluationJobStatus.PENDING, EvaluationJobStatus.PROCESSING]) }, { status: EvaluationJobStatus.CANCELLED, error: "Changes requested by ATF" });
      const team = await this.teamRepository.findOneByOrFail({ id: submission.teamId });
      await grantStageCorrection(this.teamRepository.manager, team, stage, rejecterId);
    }
    const savedSubmission = await this.submissionRepository.save(submission);
    // Notify team members
    await this.notifyTeamOfApprovalResult(savedSubmission, false, undefined, dto.rejectionReason);

    return savedSubmission;
  }

  // ============ Notification Helpers ============

  private async notifyStaffOfPendingApproval(
    submission: Submission,
    team: Team,
    stage: Stage,
  ): Promise<void> {
    try {
      // Get staff users (program managers and super admins)
      const staffUsers = await this.userRepository.find({
        where: [
          { role: Role.PROGRAM_MANAGER, isActive: true },
          { role: Role.SUPER_ADMIN, isActive: true },
        ],
        select: ["id"],
      });

      if (staffUsers.length === 0) return;

      // Get cohort name
      const stageWithCohort = await this.stageRepository.findOne({
        where: { id: stage.id },
        relations: ["cohort"],
      });

      await this.notificationTriggers.onSubmissionNeedsApproval({
        staffUserIds: staffUsers.map((u) => u.id),
        submissionId: submission.id,
        teamId: team.id,
        teamName: team.name,
        stageId: stage.id,
        stageName: stage.name,
        cohortName: stageWithCohort?.cohort?.name || "Unknown Cohort",
      });
    } catch (error) {
      // Log but don't fail the submission
      console.error("Failed to send approval notification:", error);
    }
  }

  private async notifyTeamOfApprovalResult(
    submission: Submission,
    approved: boolean,
    approvalNotes?: string,
    rejectionReason?: string,
  ): Promise<void> {
    try {
      // Get team members
      const teamMembers = await this.teamMemberRepository.find({
        where: { teamId: submission.teamId, status: "confirmed" as any },
        select: ["participantId"],
      });

      if (teamMembers.length === 0) return;

      // Get stage name
      const stage = await this.stageRepository.findOne({
        where: { id: submission.stageId },
      });

      const participantIds = teamMembers.map((m) => m.participantId);

      if (approved) {
        await this.notificationTriggers.onSubmissionApproved({
          teamMemberIds: participantIds,
          teamId: submission.teamId,
          stageName: stage?.name || "Unknown Stage",
          approvalNotes,
        });
      } else {
        await this.notificationTriggers.onSubmissionRejected({
          teamMemberIds: participantIds,
          teamId: submission.teamId,
          stageName: stage?.name || "Unknown Stage",
          rejectionReason: rejectionReason || "No reason provided",
        });
      }
    } catch (error) {
      // Log but don't fail the operation
      console.error("Failed to send team notification:", error);
    }
  }

  // ============ Stats ============

  async getSubmissionStats(cohortId: string): Promise<any[]> {
    const stages = await this.getStages({ cohortId });

    return Promise.all(
      stages.map(async (stage) => {
        const stats = await this.submissionRepository
          .createQueryBuilder("s")
          .select("s.status", "status")
          .addSelect("COUNT(*)", "count")
          .where("s.stage_id = :stageId", { stageId: stage.id })
          .groupBy("s.status")
          .getRawMany();

        const statusCounts = stats.reduce(
          (acc, { status, count }) => {
            acc[status] = parseInt(count, 10);
            return acc;
          },
          { draft: 0, submitted: 0, late: 0, pending_approval: 0, approved: 0, rejected: 0, evaluated: 0 },
        );

        // Get total teams in cohort for pending calculation
        const totalTeams = await this.teamRepository.count({
          where: { cohortId },
        });

        const submitted = statusCounts.submitted + statusCounts.late + statusCounts.pending_approval + statusCounts.approved + statusCounts.evaluated;

        return {
          stageId: stage.id,
          stageName: stage.name,
          stageNumber: stage.number,
          deadline: stage.deadline,
          requiresManualApproval: stage.requiresManualApproval,
          total: totalTeams,
          ...statusCounts,
          pending: totalTeams - submitted - statusCounts.draft - statusCounts.rejected,
        };
      }),
    );
  }
}
