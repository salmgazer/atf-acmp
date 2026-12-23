import { WARMUP_RUBRIC } from "./warmup-rubric";
import { warmupConfigHash } from "@/common/services/team-workflow";
jest.mock("@nestjs/schedule", () => ({ Interval: () => () => undefined }));
import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { getQueueToken } from "@nestjs/bullmq";
import { NotFoundException, BadRequestException } from "@nestjs/common";
import { EvaluationsService } from "./evaluations.service";
import {
  Evaluation,
  EvaluationJob,
  EvaluationJobStatus,
} from "@/database/entities/evaluation.entity";
import { Submission, SubmissionStatus, Stage } from "@/database/entities/stage.entity";
import { Team, TeamMember } from "@/database/entities/team.entity";
import { EVALUATION_QUEUE_NAME } from "./evaluation.constants";
import {
  createMockRepository,
  createMockQueryBuilder,
} from "../../../test/utils/test-utils";
import { OneSignalService } from "@/modules/notifications/onesignal.service";

describe("EvaluationsService", () => {
  let service: EvaluationsService;
  let evaluationRepo: ReturnType<typeof createMockRepository>;
  let evaluationJobRepo: ReturnType<typeof createMockRepository>;
  let submissionRepo: ReturnType<typeof createMockRepository>;
  let teamRepo: ReturnType<typeof createMockRepository>;
  let teamMemberRepo: ReturnType<typeof createMockRepository>;
  let stageRepo: ReturnType<typeof createMockRepository>;
  let mockQueue: any;
  let mockOneSignalService: any;

  const mockSubmission = {
    id: "submission-1",
    teamId: "team-1",
    stageId: "stage-1",
    status: SubmissionStatus.SUBMITTED,
    team: { id: "team-1", name: "Test Team" },
  };

  const mockTeam = {
    id: "team-1",
    name: "Test Team",
    cohortId: "cohort-1",
  };

  const mockEvaluationJob = {
    id: "job-1",
    teamId: "team-1",
    stageId: "stage-1",
    cohortId: "cohort-1",
    status: EvaluationJobStatus.PENDING,
    canRetry: jest.fn().mockReturnValue(true),
  };

  const mockEvaluation = {
    id: "eval-1",
    teamId: "team-1",
    stageId: "stage-1",
    cohortId: "cohort-1",
    aiScores: [{ criterionId: "c1", criterionName: "Criterion 1", score: 8, maxScore: 10 }],
    aiOverallScore: 80,
    aiEvaluatedAt: new Date(),
    stage: { evaluationCriteria: [{ id: "c1", name: "Criterion 1", maxScore: 10, weight: 100 }] },
    humanScores: null,
    humanOverallScore: null,
    humanEvaluatedAt: null,
    finalScore: 80,
    isPublished: false,
    aiWeight: 0.7,
    calculateFinalScore: jest.fn().mockReturnValue(80),
  };

  beforeEach(async () => {
    delete (mockEvaluation as any).scoringRubric;
    mockEvaluation.stage = { evaluationCriteria: [{ id: "c1", name: "Criterion 1", maxScore: 10, weight: 100 }] };
    evaluationRepo = createMockRepository();
    evaluationRepo.manager.update = jest.fn().mockResolvedValue({ affected: 0 });
    const defaultQb = createMockQueryBuilder();
    defaultQb.getExists = jest.fn().mockResolvedValue(true);
    evaluationRepo.createQueryBuilder.mockReturnValue(defaultQb);
    stageRepo = createMockRepository();
    stageRepo.findOne.mockResolvedValue({ id: "stage-1", cohortId: "cohort-1", isActive: true, requiresAiEvaluation: true, approvalMode: "auto", evaluationCriteria: [{ id: "c1", maxScore: 10, weight: 100 }] });
    evaluationJobRepo = createMockRepository();
    const jobsQb = createMockQueryBuilder();
    jobsQb.getCount.mockResolvedValue(0);
    jobsQb.distinctOn = jest.fn().mockReturnThis();
    jobsQb.getMany.mockResolvedValue([]);
    evaluationJobRepo.createQueryBuilder.mockReturnValue(jobsQb);
    Object.assign(evaluationJobRepo.manager, {
      find: jest.fn().mockResolvedValue([{ id: "stage-1", isActive: true, cohortId: "cohort-1", stageId: "stage-1" }]),
      findOneBy: jest.fn().mockResolvedValue({ id: "stage-1", isActive: true, cohortId: "cohort-1", stageId: "stage-1" }),
      upsert: jest.fn(), update: jest.fn(),
    });
    (evaluationJobRepo.manager.existsBy as jest.Mock).mockResolvedValue(true);
    submissionRepo = createMockRepository();
    teamRepo = createMockRepository();
    teamRepo.findOne.mockResolvedValue(mockTeam);
    submissionRepo.find.mockResolvedValue([mockSubmission]);
    submissionRepo.findOne.mockResolvedValue(mockSubmission);
    teamMemberRepo = createMockRepository();

    mockQueue = {
      add: jest.fn().mockResolvedValue({ id: "bull-job-1" }),
      getJob: jest.fn(),
      getWaitingCount: jest.fn().mockResolvedValue(5),
      getActiveCount: jest.fn().mockResolvedValue(2),
      getCompletedCount: jest.fn().mockResolvedValue(100),
      getFailedCount: jest.fn().mockResolvedValue(3),
      getDelayedCount: jest.fn().mockResolvedValue(1),
      isPaused: jest.fn().mockResolvedValue(false),
      pause: jest.fn(),
      resume: jest.fn(),
      drain: jest.fn(),
    };

    mockOneSignalService = {
      sendNotificationToUser: jest.fn().mockResolvedValue(undefined),
      sendNotificationToUsers: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EvaluationsService,
        { provide: getRepositoryToken(Stage), useValue: stageRepo },
        { provide: getRepositoryToken(Evaluation), useValue: evaluationRepo },
        { provide: getRepositoryToken(EvaluationJob), useValue: evaluationJobRepo },
        { provide: getRepositoryToken(Submission), useValue: submissionRepo },
        { provide: getRepositoryToken(Team), useValue: teamRepo },
        { provide: getRepositoryToken(TeamMember), useValue: teamMemberRepo },
        { provide: getQueueToken(EVALUATION_QUEUE_NAME), useValue: mockQueue },
        { provide: OneSignalService, useValue: mockOneSignalService },
      ],
    }).compile();

    service = module.get<EvaluationsService>(EvaluationsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe("triggerBatchEvaluation", () => {
    it("should queue evaluations for submitted teams", async () => {
      teamRepo.find.mockResolvedValue([mockTeam]);
      evaluationRepo.find.mockResolvedValue([]); // No existing evaluations
      evaluationJobRepo.findOne.mockResolvedValue(null); // No existing jobs
      evaluationJobRepo.create.mockReturnValue(mockEvaluationJob);
      evaluationJobRepo.save.mockResolvedValue(mockEvaluationJob);

      const result = await service.triggerBatchEvaluation({
        cohortId: "cohort-1",
        stageId: "stage-1",
      });

      expect(result.queued).toBe(1);
      expect(result.skipped).toBe(0);
      expect(mockQueue.add).toHaveBeenCalledTimes(1);
    });

    it("should skip teams with completed evaluations", async () => {
      teamRepo.find.mockResolvedValue([mockTeam]);
      evaluationRepo.findOne.mockResolvedValue({ teamId: "team-1", aiEvaluatedAt: new Date() });

      const result = await service.triggerBatchEvaluation({
        cohortId: "cohort-1",
        stageId: "stage-1",
      });

      // Teams with completed evaluations are filtered out before processing
      // so queued and skipped should both be 0 (team was excluded from the list)
      expect(result.queued).toBe(0);
      expect(mockQueue.add).not.toHaveBeenCalled();
    });

    it("should skip teams with pending jobs", async () => {
      teamRepo.find.mockResolvedValue([mockTeam]);
      evaluationRepo.find.mockResolvedValue([]);
      evaluationJobRepo.findOne.mockResolvedValue(mockEvaluationJob); // Existing pending job

      const result = await service.triggerBatchEvaluation({
        cohortId: "cohort-1",
        stageId: "stage-1",
      });

      expect(result.queued).toBe(0);
      expect(result.skipped).toBe(1);
    });

    it("should filter by specific teamIds when provided", async () => {
      const team1 = { ...mockTeam, id: "team-1" };
      const team2 = { ...mockTeam, id: "team-2", name: "Team 2" };

      teamRepo.find.mockResolvedValue([team1, team2]);
      evaluationRepo.find.mockResolvedValue([]);
      evaluationJobRepo.findOne.mockResolvedValue(null);
      evaluationJobRepo.create.mockReturnValue(mockEvaluationJob);
      evaluationJobRepo.save.mockResolvedValue(mockEvaluationJob);

      const result = await service.triggerBatchEvaluation({
        cohortId: "cohort-1",
        stageId: "stage-1",
        teamIds: ["team-1"], // Only team-1
      });

      expect(result.queued).toBe(1);
    });
  });

  describe("triggerSingleEvaluation", () => {
    it("persists deterministic queue identity and marks enqueue failures recoverably", async () => {
      evaluationJobRepo.findOne.mockResolvedValue(null);
      evaluationJobRepo.create.mockImplementation(value => value);
      evaluationJobRepo.save.mockImplementation(async value => value);
      mockQueue.add.mockRejectedValue(new Error("Redis unavailable"));
      await expect(service.triggerSingleEvaluation({ teamId: "team-1", stageId: "stage-1" })).rejects.toThrow("Redis unavailable");
      const saved = evaluationJobRepo.save.mock.calls[0][0] as any;
      expect(saved.bullJobId).toBe(saved.id);
      expect(evaluationJobRepo.update).toHaveBeenCalledWith({ id: saved.id, status: EvaluationJobStatus.PENDING }, { error: "Queue enqueue failed: Redis unavailable" });
    });
    it("recovers a pending database job missing from Redis", async () => {
      evaluationJobRepo.find.mockResolvedValue([{ ...mockEvaluationJob }]);
      evaluationJobRepo.save.mockImplementation(async value => value);
      mockQueue.getJob.mockResolvedValue(null);
      await service.reconcilePendingJobs();
      expect(mockQueue.add).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ evaluationJobId: "job-1" }), expect.objectContaining({ jobId: "job-1" }));
    });
    it("should queue evaluation for a single team", async () => {
      submissionRepo.findOne.mockResolvedValue(mockSubmission);
      evaluationJobRepo.findOne.mockResolvedValue(null);
      teamRepo.findOne.mockResolvedValue(mockTeam);
      evaluationJobRepo.create.mockReturnValue(mockEvaluationJob);
      evaluationJobRepo.save.mockResolvedValue(mockEvaluationJob);

      const result = await service.triggerSingleEvaluation({
        teamId: "team-1",
        stageId: "stage-1",
      });

      expect(result.id).toBe("job-1");
      expect(mockQueue.add).toHaveBeenCalled();
    });

    it("should reject when no eligible submission exists", async () => {
      submissionRepo.findOne.mockResolvedValue(null);

      await expect(
        service.triggerSingleEvaluation({ teamId: "team-1", stageId: "stage-1" })
      ).rejects.toThrow(BadRequestException);
    });

    it("should throw BadRequestException for draft submissions", async () => {
      submissionRepo.findOne.mockResolvedValue({
        ...mockSubmission,
        status: SubmissionStatus.DRAFT,
      });

      await expect(
        service.triggerSingleEvaluation({ teamId: "team-1", stageId: "stage-1" })
      ).rejects.toThrow(BadRequestException);
    });

    it("should throw BadRequestException if evaluation already in progress", async () => {
      submissionRepo.findOne.mockResolvedValue(mockSubmission);
      evaluationJobRepo.findOne.mockResolvedValue(mockEvaluationJob);

      await expect(
        service.triggerSingleEvaluation({ teamId: "team-1", stageId: "stage-1" })
      ).rejects.toThrow(BadRequestException);
    });

    it("should throw NotFoundException if team not found", async () => {
      submissionRepo.findOne.mockResolvedValue(mockSubmission);
      evaluationJobRepo.findOne.mockResolvedValue(null);
      teamRepo.findOne.mockResolvedValue(null);

      await expect(
        service.triggerSingleEvaluation({ teamId: "team-1", stageId: "stage-1" })
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("retryFailedJob", () => {
    it.each([EvaluationJobStatus.FAILED, EvaluationJobStatus.CANCELLED])("re-enqueues exhausted %s jobs without erasing history", async status => {
      const previous = { ...mockEvaluationJob, status, attempts: 3, maxAttempts: 3, error: "Previous failure", createdAt: new Date() };
      const manager = { query: jest.fn(), existsBy: jest.fn().mockResolvedValue(true),
        findOne: jest.fn().mockResolvedValue(previous),
        findOneBy: jest.fn(async entity => entity === EvaluationJob ? previous : entity === Team ? mockTeam : entity === Stage
          ? { id: "stage-1", isActive: true, requiresAiEvaluation: true } : entity === Submission ? mockSubmission : null),
        create: jest.fn((_entity, data) => data), save: jest.fn(async (_entity, data) => data) };
      evaluationJobRepo.manager.transaction = jest.fn(cb => cb(manager)) as any;
      evaluationJobRepo.findOne.mockImplementation(async options => options.where && !Array.isArray(options.where) && options.where.status ? manager.save.mock.results[0]?.value : previous);
      const result = await service.retryFailedJob("job-1");
      expect(result.status).toBe(EvaluationJobStatus.PENDING);
      expect(result.id).not.toBe(previous.id);
      expect(result.attempts).toBe(0);
      expect(result.maxAttempts).toBe(3);
      expect(previous.status).toBe(status);
      expect(previous.error).toBe("Previous failure");
      expect(mockQueue.add).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ evaluationJobId: result.id }), expect.objectContaining({ attempts: 3 }));
    });

    it("should throw NotFoundException if job not found", async () => {
      evaluationJobRepo.findOne.mockResolvedValue(null);

      await expect(service.retryFailedJob("non-existent")).rejects.toThrow(
        NotFoundException
      );
    });

    it("should throw BadRequestException if job cannot be retried", async () => {
      const nonRetryableJob = {
        ...mockEvaluationJob,
        status: EvaluationJobStatus.PROCESSING,
      };
      evaluationJobRepo.findOne.mockResolvedValue(nonRetryableJob);
      evaluationJobRepo.manager.transaction = jest.fn(cb => cb({ query: jest.fn(), findOneBy: jest.fn().mockResolvedValue(nonRetryableJob) })) as any;

      await expect(service.retryFailedJob("job-1")).rejects.toThrow(
        BadRequestException
      );
    });
  });

  describe("cancelJob", () => {
    it("should cancel a pending job", async () => {
      const pendingJob = { ...mockEvaluationJob, bullJobId: "bull-1" };
      evaluationJobRepo.findOne.mockResolvedValue(pendingJob);
      mockQueue.getJob.mockResolvedValue({ remove: jest.fn() });
      evaluationJobRepo.save.mockResolvedValue({
        ...pendingJob,
        status: EvaluationJobStatus.CANCELLED,
      });

      const result = await service.cancelJob("job-1");

      expect(result.status).toBe(EvaluationJobStatus.CANCELLED);
    });

    it("should throw NotFoundException if job not found", async () => {
      evaluationJobRepo.findOne.mockResolvedValue(null);

      await expect(service.cancelJob("non-existent")).rejects.toThrow(
        NotFoundException
      );
    });

    it("should throw BadRequestException for completed jobs", async () => {
      evaluationJobRepo.findOne.mockResolvedValue({
        ...mockEvaluationJob,
        status: EvaluationJobStatus.COMPLETED,
      });

      await expect(service.cancelJob("job-1")).rejects.toThrow(
        BadRequestException
      );
    });
  });

  describe("getEvaluations", () => {
    it("returns current proposal decisions in one bounded query without exposing proposal contents", async () => {
      const qb = createMockQueryBuilder();
      const proposal = { ...mockEvaluation, proposalContext: { submissionId: "proposal-1" } };
      qb.getManyAndCount.mockResolvedValue([[proposal], 1]);
      evaluationRepo.createQueryBuilder.mockReturnValue(qb);
      submissionRepo.find.mockResolvedValue([{ id: "proposal-1", status: SubmissionStatus.APPROVED }]);
      const result = await service.getEvaluations({ page: 1, limit: 25 });
      expect(result.data[0]).toMatchObject({ proposalDecision: { submissionId: "proposal-1", status: "approved" } });
      expect(submissionRepo.find).toHaveBeenCalledTimes(1);
      expect(submissionRepo.find).toHaveBeenCalledWith(expect.objectContaining({ select: { id: true, status: true } }));
    });

    it.each([true, false])("includes proposals when filtering score publication=%s", async isPublished => {
      const qb = createMockQueryBuilder();
      qb.getManyAndCount.mockResolvedValue([[], 0]);
      evaluationRepo.createQueryBuilder.mockReturnValue(qb);
      await service.getEvaluations({ isPublished });
      expect(qb.andWhere).not.toHaveBeenCalledWith("stage.workflow_key IS DISTINCT FROM 'proposal'");
      expect(qb.andWhere).toHaveBeenCalledWith("evaluation.isPublished = :isPublished", { isPublished });
      expect(submissionRepo.find).not.toHaveBeenCalled();
    });

    it("should return paginated evaluations", async () => {
      const mockQueryBuilder = createMockQueryBuilder();
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[mockEvaluation], 1]);
      evaluationRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      const result = await service.getEvaluations({ page: 1, limit: 20 });

      expect(result.data).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(result.page).toBe(1);
      expect(result.limit).toBe(20);
    });

    it("should filter by cohortId", async () => {
      const mockQueryBuilder = createMockQueryBuilder();
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);
      evaluationRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      await service.getEvaluations({ cohortId: "cohort-1" });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "evaluation.cohortId = :cohortId",
        { cohortId: "cohort-1" }
      );
    });

    it("should filter by needsHumanReview", async () => {
      const mockQueryBuilder = createMockQueryBuilder();
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);
      evaluationRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      await service.getEvaluations({ needsHumanReview: true });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "evaluation.aiEvaluatedAt IS NOT NULL"
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "evaluation.humanEvaluatedAt IS NULL"
      );
    });
  });

  describe("getEvaluation", () => {
    it("returns the warmup submission's documents, repository, deployment and video rather than the team's build repository", async () => {
      evaluationRepo.findOne.mockResolvedValue({ ...mockEvaluation, stage: { workflowKey: "warmup" }, team: { githubRepoUrl: "https://github.com/synthetic/build" } });
      const submission = { id: "warmup-submission", fileUrls: [{ name: "Evidence.pdf", url: "https://files.example.test/evidence.pdf" }],
        githubUrl: "https://github.com/synthetic/warmup", videoUrl: "https://files.example.test/demo.mp4", content: { deploymentUrl: "https://warmup.example.test" } };
      submissionRepo.findOne.mockResolvedValue(submission);
      expect((await service.getEvaluation("eval-1")).submission).toEqual({
        id: submission.id, status: undefined, fileUrls: submission.fileUrls, githubUrl: submission.githubUrl,
        videoUrl: submission.videoUrl, deploymentUrl: submission.content.deploymentUrl,
      });
      expect(submissionRepo.findOne).toHaveBeenCalledWith({ where: { teamId: mockEvaluation.teamId, stageId: mockEvaluation.stageId } });
    });

    it("uses the team repository for build submissions and leaves missing files absent", async () => {
      evaluationRepo.findOne.mockResolvedValue({ ...mockEvaluation, stage: { workflowKey: "build" }, team: { githubRepoUrl: "https://github.com/synthetic/build" } });
      submissionRepo.findOne.mockResolvedValue({ id: "build-submission", content: {} });
      expect((await service.getEvaluation("eval-1")).submission).toMatchObject({ fileUrls: [], githubUrl: "https://github.com/synthetic/build" });
    });

    it("returns the current brief and proposal decision for evaluation detail navigation", async () => {
      const qb = { ...createMockQueryBuilder(), getExists: jest.fn().mockResolvedValue(true) };
      evaluationRepo.createQueryBuilder.mockReturnValue(qb);
      evaluationRepo.findOne.mockResolvedValue({ ...mockEvaluation, stage: { workflowKey: "proposal" },
        team: { brief: { id: "brief-1", title: "Community health", contactEmail: "private@example.test" } },
        proposalContext: { submissionId: "proposal-1", submissionVersion: 2, briefId: "brief-1" } });
      submissionRepo.findOne.mockResolvedValue({ id: "proposal-1", status: SubmissionStatus.APPROVED });
      const result = await service.getEvaluation("eval-1");
      expect(result.brief).toEqual({ id: "brief-1", title: "Community health" });
      expect(result.submission).toMatchObject({ id: "proposal-1", status: "approved" });
      expect(evaluationRepo.findOne).toHaveBeenCalledWith({ where: { id: "eval-1" }, relations: ["team", "team.brief", "stage"] });
    });

    it("keeps obsolete proposal evaluations inaccessible on the dedicated detail page", async () => {
      const qb = { ...createMockQueryBuilder(), getExists: jest.fn().mockResolvedValue(false) };
      evaluationRepo.createQueryBuilder.mockReturnValue(qb);
      evaluationRepo.findOne.mockResolvedValue({ ...mockEvaluation, stage: { workflowKey: "proposal" } });
      await expect(service.getEvaluation("eval-1")).rejects.toThrow("This review belongs to a previous proposal version");
    });

    it("should return evaluation by id", async () => {
      evaluationRepo.findOne.mockResolvedValue(mockEvaluation);

      const result = await service.getEvaluation("eval-1");

      expect(result.id).toBe("eval-1");
      expect(result.brief).toBeNull();
    });

    it("should throw NotFoundException if not found", async () => {
      evaluationRepo.findOne.mockResolvedValue(null);

      await expect(service.getEvaluation("non-existent")).rejects.toThrow(
        NotFoundException
      );
    });
  });

  describe("getEvaluationForTeam", () => {
    it("should return evaluation for team and stage", async () => {
      evaluationRepo.findOne.mockResolvedValue({ ...mockEvaluation, isPublished: true, publishedResult: { ...mockEvaluation, submissionResult: { id: "s1", version: 1 } } });
      submissionRepo.findOneBy.mockResolvedValue({ id: "s1", version: 1 });
      teamRepo.findOneBy.mockResolvedValue(mockTeam);

      const result = await service.getEvaluationForTeam("team-1", "stage-1");

      expect(result?.teamId).toBe("team-1");
    });

    it("should return null if not found", async () => {
      evaluationRepo.findOne.mockResolvedValue(null);

      const result = await service.getEvaluationForTeam("team-1", "stage-1");

      expect(result).toBeNull();
    });
  });

  describe("getJobs", () => {
    it("should return paginated jobs", async () => {
      const mockQueryBuilder = createMockQueryBuilder();
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[mockEvaluationJob], 1]);
      evaluationJobRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      const result = await service.getJobs({ page: 1, limit: 20 });

      expect(result.data).toHaveLength(1);
      expect(result.total).toBe(1);
    });

    it("should filter by status", async () => {
      const mockQueryBuilder = createMockQueryBuilder();
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);
      evaluationJobRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      await service.getJobs({ status: EvaluationJobStatus.FAILED });

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "job.status = :status",
        { status: EvaluationJobStatus.FAILED }
      );
    });
  });

  describe("getJob", () => {
    it("should return job by id", async () => {
      evaluationJobRepo.findOne.mockResolvedValue(mockEvaluationJob);

      const result = await service.getJob("job-1");

      expect(result.id).toBe("job-1");
    });

    it("should throw NotFoundException if not found", async () => {
      evaluationJobRepo.findOne.mockResolvedValue(null);

      await expect(service.getJob("non-existent")).rejects.toThrow(
        NotFoundException
      );
    });
  });

  describe("getQueueStatus", () => {
    it("should return queue status", async () => {
      mockQueue.getPrioritizedCount = jest.fn().mockResolvedValue(0);
      (evaluationJobRepo.createQueryBuilder().getCount as jest.Mock).mockResolvedValue(1);
      stageRepo.find.mockResolvedValue([{ id: "stage-1", cohortId: "cohort-1", name: "Proposal", number: 3 }]);
      const qb = evaluationJobRepo.createQueryBuilder();
      qb.addGroupBy = jest.fn().mockReturnValue(qb);
      (qb.getRawMany as jest.Mock).mockResolvedValue([]);
      const result = await service.getQueueStatus();

      expect(result.waiting).toBe(5);
      expect(result.active).toBe(2);
      expect(result.completed).toBe(100);
      expect(result.failed).toBe(1);
      expect(mockQueue.getFailedCount).not.toHaveBeenCalled();
      expect(result.delayed).toBe(1);
      expect(result.paused).toBe(false);
    });
  });

  describe("pauseQueue / resumeQueue", () => {
    it("pauses only the requested stage without stopping the transport", async () => {
      stageRepo.findOneBy.mockResolvedValue({ id: "stage-1" });
      await service.pauseQueue({ cohortId: "cohort-1", stageId: "stage-1" });
      expect(mockQueue.pause).not.toHaveBeenCalled();
      expect(evaluationJobRepo.manager.upsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: "stage-1", isActive: false }), ["id"]);
    });

    it("should resume the queue", async () => {
      evaluationJobRepo.find.mockResolvedValue([]);
      await service.resumeQueue({ cohortId: "cohort-1", stageId: "stage-1" });
      expect(mockQueue.resume).toHaveBeenCalled();
      expect(evaluationJobRepo.manager.upsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ isActive: true, cohortId: "cohort-1", stageId: "stage-1" }), ["id"]);
    });
  });

  describe("clearQueue", () => {
    it("should clear the queue", async () => {
      const result = await service.clearQueue();
      expect(mockQueue.drain).toHaveBeenCalled();
      expect(result).toBe(0);
    });
  });

  describe("getStageStats", () => {
    it("should return stage statistics", async () => {
      (evaluationJobRepo.createQueryBuilder().getCount as jest.Mock).mockResolvedValue(1);
      submissionRepo.count.mockResolvedValue(10);
      evaluationRepo.find.mockResolvedValue([
        { id: "e1", aiEvaluatedAt: new Date(), finalScore: 75 },
        { id: "e2", aiEvaluatedAt: new Date(), finalScore: 85 },
      ]);
      evaluationJobRepo.find.mockResolvedValue([
        { status: EvaluationJobStatus.COMPLETED, processingTimeMs: 5000 },
        { status: EvaluationJobStatus.COMPLETED, processingTimeMs: 3000 },
        { status: EvaluationJobStatus.FAILED },
      ]);

      const result = await service.getStageStats("cohort-1", "stage-1");

      expect(result.totalTeams).toBe(10);
      expect(result.evaluated).toBe(2);
      expect(result.pending).toBe(8);
      expect(result.failed).toBe(1);
      expect(result.averageScore).toBe(80);
      expect(result.averageProcessingTime).toBe(4000);
    });
  });

  describe("submitHumanScore", () => {
    it("should submit human scores and calculate final score", async () => {
      const evalWithCalc = {
        ...mockEvaluation,
        calculateFinalScore: jest.fn().mockReturnValue(82),
      };
      evaluationRepo.findOne.mockResolvedValue(evalWithCalc);
      evaluationRepo.save.mockImplementation((e) => Promise.resolve(e));

      const result = await service.submitHumanScore(
        "eval-1",
        {
          scores: [{ criterionId: "c1", criterionName: "Criterion 1", score: 9, maxScore: 10 }],
          feedback: "Great work!",
        },
        "evaluator-1"
      );

      expect(result.humanScores).toHaveLength(1);
      expect(result.humanFeedback).toBe("Great work!");
      expect(result.humanEvaluatorId).toBe("evaluator-1");
      expect(result.humanEvaluatedAt).toBeDefined();
      expect(result.finalScore).toBe(90);
    });

    it("should throw NotFoundException if evaluation not found", async () => {
      evaluationRepo.findOne.mockResolvedValue(null);

      await expect(
        service.submitHumanScore(
          "non-existent",
          { scores: [], feedback: "" },
          "evaluator-1"
        )
      ).rejects.toThrow(NotFoundException);
    });

    it("should calculate weighted human score correctly", async () => {
      const evalWithCalc = {
        ...mockEvaluation,
        aiScores: [{ criterionId: "c1", criterionName: "Criterion 1", score: 8, maxScore: 10 }, { criterionId: "c2", criterionName: "Criterion 2", score: 8, maxScore: 10 }],
        stage: { evaluationCriteria: [{ id: "c1", name: "Criterion 1", maxScore: 10, weight: 50 }, { id: "c2", name: "Criterion 2", maxScore: 10, weight: 50 }] },
        calculateFinalScore: jest.fn().mockReturnValue(85),
      };
      evaluationRepo.findOne.mockResolvedValue(evalWithCalc);
      evaluationRepo.save.mockImplementation((e) => Promise.resolve(e));

      const result = await service.submitHumanScore(
        "eval-1",
        {
          scores: [
            { criterionId: "c1", criterionName: "Criterion 1", score: 8, maxScore: 10 },
            { criterionId: "c2", criterionName: "Criterion 2", score: 9, maxScore: 10 },
          ],
          feedback: "Good",
        },
        "evaluator-1"
      );

      // (8 + 9) / (10 + 10) * 100 = 85
      expect(result.humanOverallScore).toBe(85);
    });
  });

  describe("warmup human overrides", () => {
    const aiScores = WARMUP_RUBRIC.criteria.map(c => ({ criterionId: c.id, criterionName: c.name, maxScore: c.maxScore, score: 3 }));
    beforeEach(() => {
      evaluationRepo.findOne.mockResolvedValue({ ...mockEvaluation, stage: { workflowKey: "warmup", evaluationCriteria: null },
        warmupContext: { configHash: warmupConfigHash({} as any) }, aiScores, aiOverallScore: 100 });
      evaluationRepo.save.mockImplementation(async e => e);
    });
    it("accepts all seven real warmup criteria despite missing stage rubric", async () => {
      const result = await service.submitHumanScore("eval-1", { scores: aiScores.map(s => ({ ...s, score: 2 })) }, "reviewer");
      expect(result.finalScore).toBe(66.67);
      expect(result.scoringRubric).toHaveLength(7);
    });
    it("uses a zero human override and retains other AI criteria with correct weights", async () => {
      const result = await service.submitHumanScore("eval-1", { scores: [{ ...aiScores[3], score: 0, criterionName: "Forged name" }] }, "reviewer");
      expect(result.finalScore).toBe(80);
      expect(result.humanOverallScore).toBe(80);
      expect(result.humanScores).toEqual([expect.objectContaining({ criterionId: "items", criterionName: "Item management", score: 0 })]);
    });
    it.each([
      [{ ...aiScores[0] }, { ...aiScores[0] }],
      [{ ...aiScores[0], criterionId: "unknown" }],
      [{ ...aiScores[0], maxScore: 5 }],
      [{ ...aiScores[0], score: 4 }],
    ])("rejects invalid override sets without saving", async (...scores) => {
      await expect(service.submitHumanScore("eval-1", { scores }, "reviewer")).rejects.toThrow();
      expect(evaluationRepo.save).not.toHaveBeenCalled();
    });
    it("clears overrides explicitly and restores the AI result", async () => {
      const result = await service.submitHumanScore("eval-1", { scores: [] }, "reviewer");
      expect(result.finalScore).toBe(100);
      expect(result.humanScores).toEqual([]);
      expect(result.humanOverallScore).toBeNull();
    });
  });

  describe("publishEvaluations", () => {
    it("batches a whole stage's confirmed members instead of sending a request per team", async () => {
      const evaluations = Array.from({ length: 600 }, (_, i) => ({ id: `e${i}`, teamId: `t${i}`, stageId: "stage-1", isPublished: true, stage: { name: "Proposal" } }));
      const members = evaluations.flatMap(evaluation => Array.from({ length: 5 }, (_, i) => ({ teamId: evaluation.teamId, participantId: `${evaluation.teamId}-p${i}` })));
      evaluationRepo.find.mockResolvedValue(evaluations);
      teamMemberRepo.find.mockResolvedValue([...members, members[0]]);
      mockOneSignalService.sendToExternalUserIds = jest.fn().mockResolvedValue({ success: true });
      await (service as any).notifyTeamsOfPublishedEvaluations(evaluations.map(evaluation => evaluation.id));
      expect(teamMemberRepo.find).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ status: "confirmed" }) }));
      expect(mockOneSignalService.sendToExternalUserIds).toHaveBeenCalledTimes(3);
      const calls = mockOneSignalService.sendToExternalUserIds.mock.calls;
      expect(calls.every(([recipients]: [string[]]) => recipients.length <= 1000)).toBe(true);
      expect(new Set(calls.flatMap(([recipients]: [string[]]) => recipients)).size).toBe(3000);
      expect(calls.every(([, payload]: [string[], any]) => payload.data.stageId === "stage-1" && !payload.data.evaluationId && payload.url === "/participant/submissions")).toBe(true);
    });

    it("preserves the individual assessment ID when publishing one team's result", async () => {
      evaluationRepo.find.mockResolvedValue([{ id: "e1", teamId: "t1", stageId: "stage-1", isPublished: true, stage: { name: "Proposal" } }]);
      teamMemberRepo.find.mockResolvedValue([{ teamId: "t1", participantId: "p1" }]);
      mockOneSignalService.sendToExternalUserIds = jest.fn().mockResolvedValue({ success: true });
      await (service as any).notifyTeamsOfPublishedEvaluations(["e1"]);
      expect(mockOneSignalService.sendToExternalUserIds).toHaveBeenCalledWith(["participant:p1"], expect.objectContaining({ data: expect.objectContaining({ evaluationId: "e1", stageId: "stage-1" }) }));
    });

    it("publishes human overrides with AI fallback and retains untouched AI totals", async () => {
      const aiOnly = { ...mockEvaluation, id: "e1" };
      const reviewed = { ...mockEvaluation, id: "e2", humanScores: [{ criterionId: "c1", criterionName: "Criterion 1", score: 0, maxScore: 10 }] };
      const qb = createMockQueryBuilder();
      qb.getMany.mockResolvedValue([aiOnly, reviewed]);
      evaluationRepo.createQueryBuilder.mockReturnValue(qb);
      evaluationRepo.save.mockImplementation(async e => e);
      (submissionRepo as any).findOneByOrFail = jest.fn().mockResolvedValue(mockSubmission);
      teamMemberRepo.find.mockResolvedValue([]);
      expect(await service.publishEvaluations(["e1", "e2"])).toBe(2);
      expect(evaluationRepo.save).toHaveBeenCalledWith([
        expect.objectContaining({ id: "e1", isPublished: true, finalScore: 80 }),
        expect.objectContaining({ id: "e2", isPublished: true, finalScore: 0 }),
      ]);
    });
  });

  describe("unpublishEvaluations", () => {
    it("should unpublish multiple evaluations", async () => {
      evaluationRepo.find.mockResolvedValue([{ id: "e1" }, { id: "e2" }]);
      submissionRepo.findOneBy.mockResolvedValue(null);

      const result = await service.unpublishEvaluations(["e1", "e2"]);

      expect(result).toBe(2);
      expect(evaluationRepo.save).toHaveBeenCalledWith(expect.objectContaining({ isPublished: false, publishedResult: null }));
    });
  });

  describe("updateAIWeight", () => {
    it("rejects the retired AI/human blending control", async () => {
      evaluationRepo.findOne.mockResolvedValue(mockEvaluation);
      await expect(service.updateAIWeight("eval-1", 0.5)).rejects.toThrow("blending is no longer supported");
      expect(evaluationRepo.save).not.toHaveBeenCalled();
    });

    it("should throw NotFoundException if evaluation not found", async () => {
      evaluationRepo.findOne.mockResolvedValue(null);

      await expect(service.updateAIWeight("non-existent", 0.5)).rejects.toThrow(
        NotFoundException
      );
    });
  });
});
