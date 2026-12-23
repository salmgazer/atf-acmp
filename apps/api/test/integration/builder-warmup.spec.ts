import "reflect-metadata";
import * as path from "path";
import { createRequire } from "module";
import { plainToInstance } from "class-transformer";
import { UpdateStageDto } from "@/modules/submissions/dto/submission.dto";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Participant, ParticipantPreference, ParticipantStatus } from "@/database/entities/participant.entity";
import { Team, TeamMember, TeamRole, TeamMemberStatus, TeamStatus } from "@/database/entities/team.entity";
import { AuditLog } from "@/database/entities/audit-log.entity";
import { participantViewContext } from "@/auth/participant-view-context";
import { TeamBuildActivationService } from "@/modules/team-workflow/team-build-activation.service";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Stage, StageType, Submission, SubmissionHistory, SubmissionStatus, TeamStageTiming } from "@/database/entities/stage.entity";
import { Role, User } from "@/database/entities/user.entity";
import { StageExtensionsService } from "@/modules/team-workflow/stage-extensions.service";
import { StageExtensionStatus } from "@/database/entities/stage-extension-request.entity";
import { resolveTeamStageTiming } from "@/common/services/team-stage-timing";
import { Evaluation, EvaluationJob } from "@/database/entities/evaluation.entity";
import { EvaluationQueueControl } from "@/database/entities/evaluation-queue-control.entity";
import { ParticipantsService } from "@/modules/participants/participants.service";
import { SubmissionsService } from "@/modules/submissions/submissions.service";
import { TeamWorkflowService } from "@/modules/team-workflow/team-workflow.service";
import { EvaluationsService } from "@/modules/evaluations/evaluations.service";
import { WarmupEvaluationContext1797854400000 } from "@/database/migrations/1797854400000-WarmupEvaluationContext";
import { ApplyPublishedWarmupDecisions1797854400001 } from "@/database/migrations/1797854400001-ApplyPublishedWarmupDecisions";
import { EvaluationProcessor } from "@/modules/evaluations/evaluation.processor";
import { inspectWarmupDeployment, WarmupEvidenceError } from "@/modules/evaluations/warmup-deployment";
import { WARMUP_RUBRIC } from "@/modules/evaluations/warmup-rubric";
import { snapshotEvaluation } from "@/common/services/evaluation-publication";
import { warmupEvaluationContext } from "@/common/services/warmup-evaluation";
import { scoreAgainstRubric } from "@/common/services/rubric-scoring";
import { assertProposalPassed, assertProposalReadyForWarmup } from "@/common/services/team-workflow";
import { assertChallengeStarted, reconcileTeamBuildActivation, teamBuildActivation, teamRuleContext } from "@/common/services/team-rules";
import { isQualifiedBuilder } from "@acmp/shared";
jest.mock("@/modules/evaluations/warmup-deployment", () => ({ ...jest.requireActual("@/modules/evaluations/warmup-deployment"), inspectWarmupDeployment: jest.fn() }));
const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
const loadModule = createRequire(__filename);
const { repairUnscoredWarmups } = loadModule(path.join(__dirname, "../../../../scripts/repair-unscored-warmup.cjs"));
(databaseUrl ? describe : describe.skip)("Builder confirmation and warmup gates with PostgreSQL", () => {
  let db: DataSource, cohort: Cohort, team: Team, lead: Participant, warmup: Stage, proposalStage: Stage, proposal: Submission;
  let participants: ParticipantsService, submissions: SubmissionsService, workflow: TeamWorkflowService, processor: EvaluationProcessor, evaluations: EvaluationsService;
  const ai = { isAvailable: () => true, evaluateSubmission: jest.fn() };
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Disposable local database required");
    db = await new DataSource({ type: "postgres", url: databaseUrl, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize(); await db.runMigrations();
    participants = Object.assign(Object.create(ParticipantsService.prototype), { participantRepository: db.getRepository(Participant), preferenceRepository: db.getRepository(ParticipantPreference) });
    submissions = new SubmissionsService(db.getRepository(Stage), db.getRepository(Submission), db.getRepository(SubmissionHistory), db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(User), {} as any, { validateSubmissionDocuments: async (f: unknown) => f, validateSubmissionVideo: async () => {} } as any);
    workflow = new TeamWorkflowService(db.getRepository(Team), {} as any, {} as any);
    evaluations = new EvaluationsService(db.getRepository(Evaluation), db.getRepository(EvaluationJob), db.getRepository(Submission), db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(Stage), {} as any, { sendToExternalUserIds: jest.fn() } as any);
    processor = new EvaluationProcessor(db.getRepository(Evaluation), db.getRepository(EvaluationJob), db.getRepository(Submission), db.getRepository(Team), db.getRepository(Stage), ai as any, {} as any, {} as any, {} as any);
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  beforeEach(async () => {
    jest.clearAllMocks();
    (inspectWarmupDeployment as jest.Mock).mockResolvedValue({ url: "https://warmup.example.test/", html: "<html><main>Todo app</main></html>" });
    const scores = WARMUP_RUBRIC.criteria.map(criterion => ({
      criterionId: criterion.id,
      criterionName: criterion.name,
      score: 2,
      maxScore: criterion.maxScore,
      explanation: "Source and deployment support this criterion",
      confidence: 0.9,
    }));
    ai.evaluateSubmission.mockResolvedValue({ scores, overallScore: scoreAgainstRubric(WARMUP_RUBRIC.criteria, scores), feedback: "Warmup evidence passed", strengths: [], improvements: [] });
    jest.spyOn(processor as any, "analyzeGitHub").mockResolvedValue({ repoUrl: "https://github.com/example/warmup", sampleCode: ["function TodoApp() { return <main>Tasks</main> }"], languages: ["TypeScript"], commits: [], fileCount: 3, totalLines: 0 });
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    const stages: Stage[] = [];
    for (const [i, key] of ["team", "problem", "proposal", "warmup", "evaluation", "build"].entries()) stages.push(await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: key as any, number: i + 1, name: key, type: StageType.MIXED, deadline: new Date("2040-12-01T23:59Z"), isActive: true, allowLateSubmissions: false, requiresManualApproval: false, requiresAiEvaluation: key === "warmup", requirements: key === "warmup" ? { exerciseUrl: "https://atf.example.test/warmup" } : {} }));
    warmup = stages[3]; proposalStage = stages[2];
    await db.manager.upsert(EvaluationQueueControl, { id: warmup.id, isActive: true, cohortId: cohort.id, stageId: warmup.id }, ["id"]);
    await db.getRepository(Cohort).update(cohort.id, { teamJoiningStageId: stages[0].id, learningCertificationStageId: stages[2].id });
    const brief = await db.getRepository(Brief).save({ title: "Synthetic challenge", description: "Test problem", problemStatement: "Synthetic problem statement", expectedOutcomes: "A working demonstration", dataDescription: "Synthetic data", cohortId: cohort.id, problemCountry: "Ghana", status: BriefStatus.APPROVED });
    team = await db.getRepository(Team).save({ name: randomUUID(), cohortId: cohort.id, inviteCode: randomUUID(), briefId: brief.id, competitionCountry: "Ghana", registeredAt: new Date() });
    team = await db.getRepository(Team).findOneByOrFail({ id: team.id });
    for (const i of [0, 1, 2]) {
      const p = await db.getRepository(Participant).save({ participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Learner", cohortId: cohort.id, country: "Ghana", fieldOfStudy: i === 1 ? "Medicine" : "Computer Science", status: ParticipantStatus.ASSIGNED, mustChangePassword: false, onboardingComplete: true, learningHalfwayReached: true, learningFinishedAllLessons: true, learningCertificateIssued: true, learningCertificateId: randomUUID(), learningCertificateDate: "2026-11-01", preferredLanguage: "TypeScript", languageProficiency: "Beginner", developmentExperience: i === 0, testingExperience: i === 0, deploymentExperience: i === 0, builderConfirm: false });
      if (!i) lead = p;
      await db.getRepository(ParticipantPreference).save({ participantId: p.id, matchingProfileCompletedAt: new Date(), preferredRole: i === 0 ? "builder" : "sector_specialist", crossCountryWilling: false });
      await db.getRepository(TeamMember).save({ teamId: team.id, participantId: p.id, role: i ? TeamRole.MEMBER : TeamRole.LEAD, status: TeamMemberStatus.CONFIRMED });
    }
    const submittedAt = new Date();
    proposal = await db.getRepository(Submission).save({ teamId: team.id, stageId: proposalStage.id, status: SubmissionStatus.APPROVED, submittedAt, approvedAt: submittedAt, content: { briefId: team.briefId } });
  });
  async function reviewerId() { return (await db.getRepository(User).save({ email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Reviewer", passwordHash: "unused", role: Role.PROGRAM_MANAGER, isActive: true })).id; }
  const answers = () => ({ preferredLanguage: "Other", otherLanguage: "Elixir", languageProficiency: "Beginner", developmentExperience: true, testingExperience: true, deploymentExperience: true });
  const payload = () => ({ stageId: warmup.id, content: { deploymentUrl: "https://warmup.example.test/", repositoryUrl: "https://github.com/example/warmup", testAccountShared: true } });
  async function evaluate(verify = true) {
    const job = await db.getRepository(EvaluationJob).findOneOrFail({ where: { teamId: team.id }, order: { createdAt: "DESC" } });
    await processor.process({ id: job.id, data: { teamId: team.id, stageId: warmup.id, cohortId: cohort.id, evaluationJobId: job.id }, attemptsMade: 0, opts: { attempts: 1 } } as any);
    const reviewed = await db.getRepository(Submission).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    if (verify && reviewed.status === SubmissionStatus.PENDING_APPROVAL) {
      const evaluation = await db.getRepository(Evaluation).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
      await evaluations.publishEvaluations([evaluation.id], await reviewerId());
      return db.getRepository(Submission).findOneByOrFail({ id: reviewed.id });
    }
    return reviewed;
  }
  async function passedButUnstarted() {
    await submissions.submit(lead.id, payload());
    await evaluate();
    await db.getRepository(Team).update(team.id, { status: TeamStatus.FORMING, challengeStartedAt: null });
  }
  const activation = () => db.getRepository(Team).findOneByOrFail({ id: team.id });
  it("retains builder qualification pending confirmation, confirms Other language without a proficiency threshold and rejects stale writes", async () => {
    expect(isQualifiedBuilder(lead)).toBe(true);
    const saved = await participants.confirmBuilderProfile(lead.id, { ...answers(), expectedUpdatedAt: lead.updatedAt.toISOString() });
    expect(saved).toMatchObject({ builderConfirm: true, preferredLanguage: "Other", otherLanguage: "Elixir", languageProficiency: "Beginner" });
    expect(isQualifiedBuilder(saved)).toBe(true);
    await expect(participants.confirmBuilderProfile(lead.id, { ...answers(), expectedUpdatedAt: lead.updatedAt.toISOString() })).rejects.toThrow("profile changed");
    await expect(participants.confirmBuilderProfile(lead.id, { ...answers(), otherLanguage: "", expectedUpdatedAt: saved.updatedAt.toISOString() })).rejects.toThrow("preferred programming language");
    const corrected = await participants.confirmBuilderProfile(lead.id, { ...answers(), deploymentExperience: false, expectedUpdatedAt: saved.updatedAt.toISOString() });
    expect(corrected.builderConfirm).toBe(true); expect(isQualifiedBuilder(corrected)).toBe(false);
  });
  it("preserves warmup identity and requirements on date-only edits and allows configuring the exercise link", async () => {
    const updated = await submissions.updateStage(warmup.id, plainToInstance(UpdateStageDto, { deadline: "2040-12-02T23:59:00Z" }));
    expect(updated).toMatchObject({ id: warmup.id, name: "warmup", workflowKey: "warmup", requiresAiEvaluation: true, requirements: { exerciseUrl: "https://atf.example.test/warmup" } });
    await expect(submissions.updateStage(warmup.id, { name: "Replacement" })).rejects.toThrow("Only dates");
    await expect(submissions.updateStage(warmup.id, { requirements: { exerciseUrl: "javascript:alert(1)" } })).rejects.toThrow("HTTPS");
    expect((await submissions.updateStage(warmup.id, { requirements: { exerciseUrl: "https://atf.example.test/revised" } })).requirements.exerciseUrl).toBe("https://atf.example.test/revised");
  });

  const revisedPayload = () => ({ ...payload(), content: { deploymentUrl: "https://corrected.example.test/", repositoryUrl: "https://github.com/example/corrected", testAccountShared: true } });
  it.each([SubmissionStatus.SUBMITTED, SubmissionStatus.PENDING_APPROVAL, SubmissionStatus.APPROVED, SubmissionStatus.EVALUATED, SubmissionStatus.LATE])("saves a %s warmup as a new draft while retaining the old links in history", async status => {
    const original = await submissions.submit(lead.id, payload());
    await db.getRepository(Submission).update(original.id, { status, feedback: { warmup: { passed: true, summary: "Previous review" } }, evaluatedAt: new Date(), score: 85, approvedAt: new Date(), rejectionReason: "Old feedback" });
    const revised = await submissions.saveDraft(lead.id, revisedPayload());
    expect(revised).toMatchObject({ id: original.id, status: SubmissionStatus.DRAFT, version: original.version + 1, content: { ...revisedPayload().content, briefId: team.briefId, schemaVersion: 2 }, githubUrl: revisedPayload().content.repositoryUrl, feedback: null, evaluatedAt: null, score: null, approvedAt: null, submittedAt: null, rejectionReason: null });
    const history = await db.getRepository(SubmissionHistory).findOneByOrFail({ submissionId: original.id, version: original.version });
    expect(history.content.deploymentUrl).toBe(payload().content.deploymentUrl);
    expect(history.githubUrl).toBe(payload().content.repositoryUrl);
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: team.id })).status).toBe("cancelled");
  });
  it.each([SubmissionStatus.SUBMITTED, SubmissionStatus.PENDING_APPROVAL, SubmissionStatus.EVALUATED])("resubmits a %s warmup directly and queues a fresh review", async status => {
    const original = await submissions.submit(lead.id, payload());
    await db.getRepository(Submission).update(original.id, { status });
    const revised = await submissions.submit(lead.id, revisedPayload());
    expect(revised).toMatchObject({ id: original.id, status: SubmissionStatus.SUBMITTED, version: original.version + 1, feedback: null, githubUrl: revisedPayload().content.repositoryUrl });
    const jobs = await db.getRepository(EvaluationJob).find({ where: { teamId: team.id }, order: { createdAt: "ASC" } });
    expect(jobs.map(job => job.status)).toEqual(["cancelled", "pending"]);
    expect(jobs.map(job => job.submissionContext)).toEqual([
      { submissionId: original.id, submissionVersion: original.version },
      { submissionId: revised.id, submissionVersion: revised.version },
    ]);
    expect(await db.getRepository(SubmissionHistory).countBy({ submissionId: original.id })).toBe(1);
  });
  it("requires an open window and confirmed lead permissions, then accepts revised links after a real extension approval", async () => {
    const stages = await db.getRepository(Stage).find({ where: { cohortId: cohort.id }, order: { number: "ASC" } });
    await db.getRepository(Cohort).update(cohort.id, { stageTimingMode: "rolling", rollingStartedAt: team.createdAt });
    for (const [index, stage] of stages.entries()) await db.getRepository(Stage).update(stage.id, { previousStageId: stages[index - 1]?.id ?? null, allowedDays: ["team", "evaluation"].includes(stage.workflowKey!) ? null : 7 });
    await submissions.submit(lead.id, payload());
    await resolveTeamStageTiming(db.manager, team);
    const timing = await db.getRepository(TeamStageTiming).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    await db.getRepository(TeamStageTiming).update(timing.id, { dueAt: new Date(Date.now() - 3600000) });
    await expect(submissions.saveDraft(lead.id, revisedPayload())).rejects.toThrow("not open");
    await expect(submissions.submit(lead.id, revisedPayload())).rejects.toThrow("not open");
    const extensions = new StageExtensionsService(db, { createBulk: async () => {} } as any);
    const request = await extensions.request(lead.id, { stageId: warmup.id, requestedDays: 1, reason: "Replace incorrect project links" });
    const reviewer = await db.getRepository(User).save({ email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Reviewer", passwordHash: "unused", role: Role.PROGRAM_MANAGER, isActive: true });
    const approval = await extensions.review(request.id, reviewer.id, { decision: StageExtensionStatus.APPROVED, approvedDays: 1 });
    const member = await db.getRepository(TeamMember).findOneByOrFail({ teamId: team.id, role: TeamRole.MEMBER });
    await expect(submissions.saveDraft(member.participantId, revisedPayload())).rejects.toThrow("lead or co-lead");
    await expect(submissions.submit(member.participantId, revisedPayload())).rejects.toThrow("lead or co-lead");
    await db.getRepository(TeamMember).update(member.id, { role: TeamRole.CO_LEAD });
    await expect(submissions.saveDraft(member.participantId, revisedPayload())).resolves.toMatchObject({ status: SubmissionStatus.DRAFT });
    await expect(submissions.submit(lead.id, revisedPayload())).resolves.toMatchObject({ status: SubmissionStatus.SUBMITTED, content: revisedPayload().content });
    expect((await db.getRepository(TeamStageTiming).findOneByOrFail({ id: timing.id })).dueAt).toEqual(approval.deadlineAfter);
    await db.getRepository(TeamStageTiming).update(timing.id, { dueAt: new Date(Date.now() - 1000) });
    await expect(submissions.submit(lead.id, revisedPayload())).rejects.toThrow("not open");
  });
  it("locks warmup revisions during AI review, then accepts a fresh revision after review finishes", async () => {
    const original = await submissions.submit(lead.id, payload());
    const job = await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: team.id });
    const result = ai.evaluateSubmission.getMockImplementation()!;
    ai.evaluateSubmission.mockImplementationOnce(async (...args: unknown[]) => {
      await expect(submissions.saveDraft(lead.id, revisedPayload())).rejects.toThrow("Evaluation is in progress");
      await expect(submissions.submit(lead.id, revisedPayload())).rejects.toThrow("Evaluation is in progress");
      const visible = await submissions.getTeamSubmissionForStage(lead.id, warmup.id);
      expect(visible?.evaluationStatus).toBe("processing");
      return result(...args);
    });
    await processor.process({ id: job.id, data: { teamId: team.id, stageId: warmup.id, cohortId: cohort.id, evaluationJobId: job.id }, attemptsMade: 0, opts: { attempts: 1 } } as any);
    const current = await db.getRepository(Submission).findOneByOrFail({ id: original.id });
    expect(current).toMatchObject({ status: SubmissionStatus.PENDING_APPROVAL, version: original.version });
    await expect(submissions.submit(lead.id, revisedPayload())).resolves.toMatchObject({ version: original.version + 1, status: SubmissionStatus.SUBMITTED });
  });
  it("clears a previous pass when revised links are saved as a draft", async () => {
    await submissions.submit(lead.id, payload());
    await evaluate();
    await expect(assertProposalPassed(db.manager, team)).resolves.toBeUndefined();
    const started = await activation();
    await submissions.saveDraft(lead.id, revisedPayload());
    await expect(assertProposalPassed(db.manager, team)).rejects.toThrow("Team warmup");
    expect((await activation()).challengeStartedAt).toEqual(started.challengeStartedAt);
  });

  it("requires a submitted proposal and a configured exercise before warmup submission", async () => {
    await db.getRepository(Submission).update(proposal.id, { status: SubmissionStatus.DRAFT, approvedAt: null });
    await expect(submissions.submit(lead.id, payload())).rejects.toThrow("Submit the proposal");
    await db.getRepository(Submission).update(proposal.id, { status: SubmissionStatus.SUBMITTED });
    await db.getRepository(Participant).update(lead.id, { learningCertificateIssued: false });
    expect((await workflow.progress(team.id)).steps[3].status).toBe("available");
    await db.getRepository(Stage).update(warmup.id, { requirements: {} });
    await expect(submissions.submit(lead.id, payload())).rejects.toThrow("exercise link");
    expect(await db.getRepository(EvaluationJob).countBy({ teamId: team.id })).toBe(0);
  });
  it("durably queues AI review, ignores client pass claims, and unlocks building after an approved proposal and successful warmup", async () => {
    await expect(assertProposalPassed(db.manager, team)).rejects.toThrow("Complete Team warmup with a published passing assessment to unlock the Build phase");
    const input = payload(); Object.assign(input.content, { passed: true, evaluation: { passed: true } });
    const submitted = await submissions.submit(lead.id, input);
    expect(submitted.content).not.toHaveProperty("passed");
    expect(await db.getRepository(EvaluationJob).countBy({ teamId: team.id })).toBe(1);
    await expect(assertProposalPassed(db.manager, team)).rejects.toThrow("Team warmup");
    const review = await evaluate(false);
    expect(review).toMatchObject({ status: "pending_approval", feedback: { warmup: { passed: false, awaitingLiveReview: false, awaitingPublication: true, qualityScore: 66.67 } } });
    await expect(assertProposalPassed(db.manager, team)).rejects.toThrow("Team warmup");
    const reviewer = await reviewerId();
    const evaluation = await db.getRepository(Evaluation).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    expect(await evaluations.publishEvaluations([evaluation.id], reviewer)).toBe(1);
    const result = await db.getRepository(Submission).findOneByOrFail({ id: review.id });
    expect(result).toMatchObject({ status: "evaluated", approvedBy: reviewer, feedback: { warmup: { passed: true, awaitingLiveReview: false, qualityScore: 66.67, decisionSource: "ai" } } });
    await expect(assertProposalPassed(db.manager, team)).resolves.toBeUndefined();
    await expect(assertChallengeStarted(db.manager, team.id)).resolves.toBeUndefined();
    const progress = await workflow.progress(team.id);
    expect(progress.steps.map(s => s.key)).toEqual(["team", "problem", "proposal", "warmup", "evaluation", "build"]);
    expect(progress.steps.map(s => s.completed)).toEqual([true, true, true, true, true, false]);
  });

  it("allows staff to review code directly when source is unavailable to the AI", async () => {
    (processor as any).analyzeGitHub.mockResolvedValueOnce(undefined);
    const input = payload();
    input.content.repositoryUrl = "https://gitlab.com/team/warmup";
    const submitted = await submissions.submit(lead.id, input);
    await expect(evaluate(false)).rejects.toThrow("Repository source is unavailable");
    const pending = await db.getRepository(Submission).findOneByOrFail({ id: submitted.id });
    expect(pending.id).toBe(submitted.id);
    expect(pending).toMatchObject({ status: "submitted", feedback: null });
    expect(ai.evaluateSubmission).not.toHaveBeenCalled();
    const evaluation = await evaluations.prepareWarmupHumanReview(pending.id);
    await expect(evaluations.submitHumanScore(evaluation.id, { scores: [{ criterionId: "items", criterionName: "Items", score: 0, maxScore: 3 }] }, await reviewerId())).rejects.toThrow("no AI score");
    await evaluations.submitHumanScore(evaluation.id, { scores: WARMUP_RUBRIC.criteria.map(c => ({ criterionId: c.id, criterionName: c.name, score: 2, maxScore: 3 })) }, await reviewerId());
    await evaluations.publishEvaluations([evaluation.id], await reviewerId());
    const returned = await db.getRepository(Submission).findOneByOrFail({ id: pending.id });
    expect(returned).toMatchObject({ status: "evaluated", feedback: { warmup: { passed: true, decisionSource: "human", qualityScore: 66.67 } } });

  });

  it("requires every criterion, applies human precedence only on publication, and permits a later correction", async () => {
    const scores = WARMUP_RUBRIC.criteria.map(c => ({ criterionId: c.id, criterionName: c.name, score: c.id === "items" ? 1 : 3,
      maxScore: 3, confidence: 1, explanation: "Synthetic criterion evidence" }));
    ai.evaluateSubmission.mockResolvedValueOnce({ scores, overallScore: scoreAgainstRubric(WARMUP_RUBRIC.criteria, scores), feedback: "Items need improvement", strengths: [], improvements: [] });
    await submissions.submit(lead.id, payload());
    await evaluate(false);
    const evaluation = await db.getRepository(Evaluation).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    const reviewer = await reviewerId();
    await evaluations.publishEvaluations([evaluation.id], reviewer);
    expect((await workflow.progress(team.id)).steps[3]).toMatchObject({ status: "changes_requested", completed: false });
    expect((await workflow.progress(team.id)).steps[5].status).toBe("locked");
    await evaluations.submitHumanScore(evaluation.id, { scores: [{ criterionId: "items", criterionName: "Items", score: 2, maxScore: 3 }] }, reviewer);
    expect((await db.getRepository(Evaluation).findOneByOrFail({ id: evaluation.id })).isPublished).toBe(false);
    expect((await workflow.progress(team.id)).steps[3].completed).toBe(false);
    await evaluations.publishEvaluations([evaluation.id], reviewer);
    const firstPass = await db.getRepository(Submission).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    expect(firstPass.feedback?.warmup).toMatchObject({ passed: true, decisionSource: "mixed", qualityScore: 93.33 });
    await expect(assertChallengeStarted(db.manager, team.id)).resolves.toBeUndefined();
    const content = firstPass.content;
    await evaluations.submitHumanScore(evaluation.id, { scores: [{ criterionId: "items", criterionName: "Items", score: 0, maxScore: 3 }] }, reviewer);
    // A saved draft must not silently revoke the published stage decision.
    await expect(assertChallengeStarted(db.manager, team.id)).resolves.toBeUndefined();
    await evaluations.publishEvaluations([evaluation.id], reviewer);
    await expect(assertChallengeStarted(db.manager, team.id)).rejects.toThrow("warmup");
    expect((await db.getRepository(Submission).findOneByOrFail({ id: firstPass.id })).content).toEqual(content);
    await evaluations.submitHumanScore(evaluation.id, { scores: [{ criterionId: "items", criterionName: "Items", score: 3, maxScore: 3 }] }, reviewer);
    await evaluations.publishEvaluations([evaluation.id], reviewer);
    await expect(assertChallengeStarted(db.manager, team.id)).resolves.toBeUndefined();
    expect((await db.getRepository(Submission).findOneByOrFail({ id: firstPass.id })).score).toBe("100.00");
  });

  it("does not publish old warmup evidence after a revision or exercise change", async () => {
    await submissions.submit(lead.id, payload());
    await evaluate(false);
    const evaluation = await db.getRepository(Evaluation).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    await db.getRepository(Stage).update(warmup.id, { instructions: "New exercise requirements" });
    expect(await evaluations.getPublicationReadiness({ cohortId: cohort.id, stageId: warmup.id })).toEqual({ ready: 0 });
    expect(await evaluations.publishEvaluations([evaluation.id])).toBe(0);
    await expect(evaluations.submitHumanScore(evaluation.id, { scores: [] }, await reviewerId())).rejects.toThrow("exercise changed");
    await db.getRepository(Stage).update(warmup.id, { instructions: warmup.instructions ?? null as any });
    await submissions.saveDraft(lead.id, revisedPayload());
    expect(await evaluations.publishEvaluations([evaluation.id])).toBe(0);
    await expect(evaluations.submitHumanScore(evaluation.id, { scores: [] }, await reviewerId())).rejects.toThrow("current submission");
  });

  it("rejects an assessment from an earlier assignment even when the same brief is assigned again", async () => {
    await submissions.submit(lead.id, payload());
    await evaluate(false);
    const review = await db.getRepository(Evaluation).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    await db.getRepository(Team).update(team.id, { briefId: null as any });
    await db.getRepository(Team).update(team.id, { briefId: team.briefId });
    expect((await activation()).briefAssignmentId).not.toBe(review.warmupContext!.briefAssignmentId);
    expect(await evaluations.publishEvaluations([review.id])).toBe(0);
    await expect(evaluations.submitHumanScore(review.id, { scores: [] }, await reviewerId())).rejects.toThrow("current submission");
  });

  it("backfills only provable current assessment snapshots and never publishes them", async () => {
    await submissions.submit(lead.id, payload());
    const submitted = await evaluate(false);
    const review = await db.getRepository(Evaluation).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    const migration = new WarmupEvaluationContext1797854400000();
    // The fresh-database harness covers the DDL; exercise its real backfill against legacy rows.
    const runBackfill = () => migration.up({ query: (sql: string) => sql.startsWith("ALTER TABLE") ? Promise.resolve() : db.query(sql) } as any);
    await db.getRepository(Evaluation).update(review.id, { warmupContext: null });
    await runBackfill();
    expect((await db.getRepository(Evaluation).findOneByOrFail({ id: review.id })).warmupContext).toEqual(review.warmupContext);
    expect((await db.getRepository(Evaluation).findOneByOrFail({ id: review.id })).isPublished).toBe(false);
    await db.getRepository(Submission).update(submitted.id, { version: submitted.version + 1 });
    await db.getRepository(Evaluation).update(review.id, { warmupContext: null });
    await runBackfill();
    expect((await db.getRepository(Evaluation).findOneByOrFail({ id: review.id })).warmupContext).toBeNull();
  });

  it("lets staff start human-only review without activating AI and protects an assessment already running", async () => {
    const submitted = await submissions.submit(lead.id, payload());
    const job = await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: team.id });
    await db.getRepository(EvaluationJob).update(job.id, { status: "processing" as any });
    await expect(evaluations.prepareWarmupHumanReview(submitted.id)).rejects.toThrow("running warmup");
    await db.getRepository(EvaluationJob).update(job.id, { status: "pending" as any });
    const review = await evaluations.prepareWarmupHumanReview(submitted.id);
    expect(review.aiEvaluatedAt).toBeNull();
    expect(await evaluations.getEvaluation(review.id)).toMatchObject({ scoringRubric: expect.arrayContaining([expect.objectContaining({ id: "items" })]), effectiveScores: [] });
    expect((await evaluations.getEvaluation(review.id) as any).scoringError).toBeUndefined();
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: job.id })).status).toBe("cancelled");
    await evaluations.submitHumanScore(review.id, { scores: WARMUP_RUBRIC.criteria.map(c => ({ criterionId: c.id, criterionName: c.name, maxScore: 3, score: 2 })) }, await reviewerId());
    expect(await evaluations.publishStageEvaluations({ cohortId: cohort.id, stageId: warmup.id })).toEqual({ published: 1 });
    expect((await workflow.progress(team.id)).steps[3].completed).toBe(true);
    expect(ai.evaluateSubmission).not.toHaveBeenCalled();
  });

  it("upgrades already published warmup results once, preserving unpublished results for staff", async () => {
    await submissions.submit(lead.id, payload());
    const pending = await evaluate(false);
    const review = await db.getRepository(Evaluation).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    await db.getRepository(Submission).update(pending.id, { feedback: { warmup: { ...pending.feedback!.warmup!, awaitingLiveReview: true, awaitingPublication: false } } });
    const migration = new ApplyPublishedWarmupDecisions1797854400001();
    const run = () => db.transaction(manager => migration.up({ manager, query: manager.query.bind(manager) } as any));
    await run();
    expect((await db.getRepository(Submission).findOneByOrFail({ id: pending.id })).status).toBe("pending_approval");
    await db.getRepository(Evaluation).update(review.id, { isPublished: true, publishedAt: new Date() });
    await run();
    expect((await db.getRepository(Submission).findOneByOrFail({ id: pending.id })).feedback?.warmup?.passed).toBe(true);
    const audits = await db.getRepository(AuditLog).countBy({ entityId: pending.id, description: "Applied published warmup assessment" });
    expect(audits).toBe(1);
    await run();
    expect(await db.getRepository(AuditLog).countBy({ entityId: pending.id, description: "Applied published warmup assessment" })).toBe(1);
  });

  it("evaluates warmup before proposal approval and learning completion, then starts the build clock once both pass", async () => {
    const stages = await db.getRepository(Stage).find({ where: { cohortId: cohort.id }, order: { number: "ASC" } });
    await db.getRepository(Cohort).update(cohort.id, { stageTimingMode: "rolling", rollingStartedAt: team.createdAt });
    for (const [index, stage] of stages.entries()) {
      await db.getRepository(Stage).update(stage.id, { previousStageId: stages[index - 1]?.id ?? null,
        allowedDays: ["team", "evaluation"].includes(stage.workflowKey!) ? null : 7 });
    }
    await db.getRepository(Stage).update(proposalStage.id, {
      requiresAiEvaluation: true,
      requiresManualApproval: true,
      requirements: { proposalAiAutoApproval: true },
    });
    await db.getRepository(Submission).update(proposal.id, { status: SubmissionStatus.PENDING_APPROVAL, approvedAt: null });
    await db.getRepository(Participant).update(lead.id, { learningCertificateIssued: false });
    const pending = await workflow.progress(team.id);
    const warmupDueAt = new Date(proposal.submittedAt!.getTime() + 7 * 86400000).toISOString();
    expect(pending.learningComplete).toBe(false);
    expect(pending.steps[2]).toMatchObject({ completed: false, status: "awaiting_review" });
    expect(pending.steps[3]).toMatchObject({ status: "available", timing: { startedAt: proposal.submittedAt!.toISOString(), dueAt: warmupDueAt } });
    expect(pending.steps[4]).toMatchObject({ status: "awaiting_review", timing: { unlocked: true } });
    expect(pending.steps[5]).toMatchObject({ status: "locked", timing: { startedAt: null, dueAt: null } });
    await expect(assertProposalReadyForWarmup(db.manager, team)).resolves.toBeUndefined();

    await expect(submissions.saveDraft(lead.id, payload())).resolves.toMatchObject({ status: SubmissionStatus.DRAFT });
    await submissions.submit(lead.id, payload());
    const result = await evaluate();
    expect(result.feedback?.warmup?.passed).toBe(true);
    await expect(assertChallengeStarted(db.manager, team.id)).rejects.toThrow("Your proposal is awaiting approval");
    expect((await activation()).challengeStartedAt).toBeNull();
    const passed = await workflow.progress(team.id);
    expect(passed.steps.slice(2).map(step => step.status)).toEqual(["awaiting_review", "completed", "completed", "locked"]);

    const approvedAt = new Date();
    await db.getRepository(Submission).update(proposal.id, { status: SubmissionStatus.APPROVED, approvedAt });
    const approvedSubmission = await db.getRepository(Submission).findOneByOrFail({ id: proposal.id });
    const released = await db.getRepository(Evaluation).save({ teamId: team.id, cohortId: cohort.id, stageId: proposalStage.id, isPublished: true, publishedAt: approvedAt });
    await db.getRepository(Evaluation).update(released.id, { publishedResult: snapshotEvaluation(released, approvedSubmission) });
    expect(await reconcileTeamBuildActivation(db.manager, team.id)).toBe(false);
    await expect(assertChallengeStarted(db.manager, team.id)).rejects.toThrow("learning certificate");
    expect((await workflow.progress(team.id)).steps[5]).toMatchObject({
      status: "locked", timing: { startedAt: null, dueAt: null },
    });

    await db.getRepository(Participant).update(lead.id, { learningCertificateIssued: true });
    const learner = await db.getRepository(Participant).findOneByOrFail({ id: lead.id });
    const learningCompletedAt = learner.learningCompletedAt!;
    expect(await reconcileTeamBuildActivation(db.manager, team.id)).toBe(true);
    const approved = await workflow.progress(team.id);
    expect(approved.steps[2]).toMatchObject({ completed: true, timing: { completedAt: approvedAt.toISOString() } });
    expect(approved.steps[3].timing?.dueAt).toBe(warmupDueAt);
    expect(approved.steps[5]).toMatchObject({ timing: {
      startedAt: learningCompletedAt.toISOString(),
      dueAt: new Date(learningCompletedAt.getTime() + 7 * 86400000).toISOString(), unlocked: true,
    } });
  });

  it("keeps warmup available through staff review and proposal revisions while requiring approval to build", async () => {
    await db.getRepository(Submission).update(proposal.id, { status: SubmissionStatus.EVALUATED, approvedAt: null });
    const pending = await workflow.progress(team.id);
    expect(pending.steps.slice(3).map(step => step.status)).toEqual(["available", "awaiting_review", "locked"]);
    await submissions.submit(lead.id, payload());
    await db.getRepository(Submission).update(proposal.id, { status: SubmissionStatus.REJECTED });
    expect((await evaluate()).feedback?.warmup?.passed).toBe(true);
    const revision = await workflow.progress(team.id);
    expect(revision.steps.slice(2).map(step => step.status)).toEqual(["changes_requested", "completed", "completed", "locked"]);
    expect((await activation()).challengeStartedAt).toBeNull();
    await expect(assertProposalPassed(db.manager, team)).rejects.toThrow("Your proposal is awaiting approval");
  });
  it("records a failed check with feedback and supports a revised submission without retaining its old result", async () => {
    (inspectWarmupDeployment as jest.Mock).mockRejectedValue(new WarmupEvidenceError("The deployment must serve a publicly accessible HTML web app (HTTP 200)"));
    await submissions.submit(lead.id, payload());
    await expect(evaluate(false)).rejects.toThrow("publicly accessible HTML");
    const rejected = await db.getRepository(Submission).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    expect(rejected.status).toBe("submitted");
    expect(await db.getRepository(Evaluation).countBy({ teamId: team.id, stageId: warmup.id })).toBe(0);
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: team.id })).status).toBe("failed");
    await expect(assertProposalPassed(db.manager, team)).rejects.toThrow("Team warmup");
    (inspectWarmupDeployment as jest.Mock).mockResolvedValue({ url: "https://warmup.example.test/", html: "<html>Todo</html>" });
    const revised = await submissions.submit(lead.id, payload()); expect(revised.version).toBe(rejected.version + 1); expect(revised.feedback).toBeNull();
    expect((await evaluate()).feedback?.warmup?.passed).toBe(true);
  });
  it.each(["deployment", "source", "empty source"])("fails unavailable %s evidence without an empty result or false completion, then permits a fresh retry", async scenario => {
    const original = await submissions.submit(lead.id, payload());
    if (scenario === "deployment") (inspectWarmupDeployment as jest.Mock).mockRejectedValue(new WarmupEvidenceError("Too many deployment redirects"));
    else (processor as any).analyzeGitHub.mockResolvedValue(scenario === "source" ? undefined : { sampleCode: [] });
    const first = await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    await expect(processor.process({ id: first.id, data: { teamId: team.id, stageId: warmup.id, cohortId: cohort.id, evaluationJobId: first.id }, attemptsMade: 0, opts: { attempts: 3 } } as any)).rejects.toThrow();
    expect(await db.getRepository(EvaluationJob).findOneByOrFail({ id: first.id })).toMatchObject({ status: "failed", attempts: 1, completedAt: expect.any(Date) });
    expect(ai.evaluateSubmission).not.toHaveBeenCalled();
    expect(await db.getRepository(Evaluation).countBy({ teamId: team.id })).toBe(0);
    expect(await db.getRepository(Submission).findOneByOrFail({ id: original.id })).toMatchObject({ status: "submitted", version: original.version, content: original.content });
    await db.manager.update(EvaluationQueueControl, warmup.id, { isActive: false });
    const retry = await evaluations.retryFailedJob(first.id);
    expect(retry).toMatchObject({ status: "pending", submissionContext: { submissionId: original.id, submissionVersion: original.version } });
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: first.id })).status).toBe("failed");
    await db.manager.update(EvaluationQueueControl, warmup.id, { isActive: true });
    (inspectWarmupDeployment as jest.Mock).mockResolvedValue({ url: "https://warmup.example.test/", html: "<html>Todo</html>" });
    (processor as any).analyzeGitHub.mockResolvedValue({ sampleCode: ["application source"] });
    expect((await evaluate()).status).toBe("evaluated");
    const scored = await db.getRepository(Evaluation).findOneByOrFail({ teamId: team.id });
    expect((await evaluations.getEvaluation(scored.id) as any).latestJob).toMatchObject({ id: retry.id, status: "completed", error: null });
  });
  it("retries transient deployment errors without creating an empty assessment", async () => {
    await submissions.submit(lead.id, payload());
    (inspectWarmupDeployment as jest.Mock).mockRejectedValue(new Error("Warmup deployment temporarily unavailable (HTTP 503). The evaluation will retry."));
    const job = await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: team.id });
    await expect(processor.process({ id: job.id, data: { teamId: team.id, stageId: warmup.id, cohortId: cohort.id, evaluationJobId: job.id }, attemptsMade: 0, opts: { attempts: 3 } } as any)).rejects.toThrow("HTTP 503");
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: job.id })).status).toBe("pending");
    expect(await db.getRepository(Evaluation).countBy({ teamId: team.id })).toBe(0);
  });

  async function legacyUnscoredWarmup() {
    const submitted = await submissions.submit(lead.id, payload());
    const context = warmupEvaluationContext(warmup, team, submitted);
    const reason = "The deployment must serve a publicly accessible HTML web app (HTTP 200)";
    await db.getRepository(Submission).update(submitted.id, { status: SubmissionStatus.PENDING_APPROVAL,
      feedback: { warmup: { passed: false, awaitingLiveReview: false, awaitingPublication: false, summary: reason,
        deploymentUrl: context.deploymentUrl, repositoryUrl: context.repositoryUrl, submissionVersion: submitted.version,
        briefId: team.briefId!, checkedAt: new Date().toISOString(), configHash: context.configHash } } });
    const job = await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: team.id });
    await db.getRepository(EvaluationJob).update(job.id, { status: "completed" as any, progress: 100, completedAt: new Date() });
    const result = await db.getRepository(Evaluation).save({ teamId: team.id, stageId: warmup.id, cohortId: cohort.id,
      scoringRubric: WARMUP_RUBRIC.criteria, warmupContext: context, isPublished: false });
    return { submitted, job, result, reason };
  }
  async function repairWarmup(apply: boolean, expectedJobIds?: string[]) {
    const client = new (loadModule("pg").Client)({ connectionString: databaseUrl }); await client.connect();
    try { return await repairUnscoredWarmups(client, { cohortId: cohort.id, apply, expectedJobIds }); }
    finally { await client.end(); }
  }
  it.each(["pending_approval", "rejected"])("repairs an unscored %s result, preserves evidence, audits once and enables retry", async status => {
    const f = await legacyUnscoredWarmup();
    if (status === "rejected") await db.getRepository(Submission).update(f.submitted.id, { status: SubmissionStatus.REJECTED, rejectionReason: f.reason, score: 0 });
    const originalResult = await db.getRepository(Evaluation).findOneByOrFail({ id: f.result.id });
    expect((await repairWarmup(false)).targets.map((t: any) => t.jobId)).toEqual([f.job.id]);
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: f.job.id })).status).toBe("completed");
    await expect(repairWarmup(true, [randomUUID()])).rejects.toThrow("candidates changed");
    expect((await repairWarmup(true, [f.job.id])).changed).toBe(1);
    expect((await repairWarmup(true, [])).changed).toBe(0);
    expect(await db.getRepository(Evaluation).findOneByOrFail({ id: f.result.id })).toEqual(originalResult);
    const saved = await db.getRepository(Submission).findOneByOrFail({ id: f.submitted.id });
    expect(saved).toMatchObject({ status: "submitted", version: f.submitted.version, submittedAt: f.submitted.submittedAt, content: f.submitted.content });
    expect(await db.getRepository(AuditLog).countBy({ entityId: f.job.id })).toBe(1);
    expect((await evaluations.getEvaluation(f.result.id) as any).latestJob).toMatchObject({ status: "failed", error: expect.stringContaining(f.reason) });
    const list = await evaluations.getEvaluations({ cohortId: cohort.id, stageId: warmup.id });
    expect((list.data[0] as any).latestJob.status).toBe("failed");
    await db.manager.update(EvaluationQueueControl, warmup.id, { isActive: false });
    expect((await evaluations.requeueJobs({ cohortId: cohort.id, stageId: warmup.id })).queued).toBe(1);
    expect((await db.manager.findOneByOrFail(EvaluationQueueControl, { id: warmup.id })).isActive).toBe(false);
  });
  it.each(["published", "human scores", "AI scores", "staff rejection", "changed version", "newer job", "changed assignment", "other cohort"])("does not repair %s", async scenario => {
    const f = await legacyUnscoredWarmup();
    if (scenario === "published") await db.getRepository(Evaluation).update(f.result.id, { publishedResult: { preserved: true }, isPublished: true });
    if (scenario === "human scores") await db.getRepository(Evaluation).update(f.result.id, { humanScores: [{ criterionId: "deployment", criterionName: "Deployment", score: 0, maxScore: 3 }] });
    if (scenario === "AI scores") await db.getRepository(Evaluation).update(f.result.id, { aiOverallScore: 0 });
    if (scenario === "staff rejection") await db.getRepository(Submission).update(f.submitted.id, { status: SubmissionStatus.REJECTED, rejectedBy: await reviewerId(), rejectedAt: new Date(), rejectionReason: f.reason });
    if (scenario === "changed version") await db.getRepository(Submission).increment({ id: f.submitted.id }, "version", 1);
    if (scenario === "newer job") await db.getRepository(EvaluationJob).save({ teamId: team.id, stageId: warmup.id, cohortId: cohort.id, status: "pending" as any, createdAt: new Date(Date.now()+1000) });
    if (scenario === "changed assignment") {
      await db.getRepository(Team).update(team.id, { briefId: null as any });
      await db.getRepository(Team).update(team.id, { briefId: team.briefId });
    }
    if (scenario === "other cohort") await db.getRepository(Cohort).update(cohort.id, { status: CohortStatus.ARCHIVED });
    expect((await repairWarmup(false)).targets).toEqual([]);
    expect((await repairWarmup(true, [])).changed).toBe(0);
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: f.job.id })).status).toBe("completed");
  });
  it.each(["submission", "configuration", "brief", "brief assignment"])("discards AI results if the %s changes while evaluation is running", async change => {
    await submissions.submit(lead.id, payload());
    ai.evaluateSubmission.mockImplementationOnce(async () => {
      if (change === "submission") await db.getRepository(Submission).increment({ teamId: team.id, stageId: warmup.id }, "version", 1);
      if (change === "configuration") await db.getRepository(Stage).update(warmup.id, { instructions: "Revised exercise" });
      if (change === "brief assignment") {
        await db.getRepository(Team).update(team.id, { briefId: null as any });
        await db.getRepository(Team).update(team.id, { briefId: team.briefId });
      }
      if (change === "brief") await db.getRepository(Team).update(team.id, { briefId: null as any });
      return { scores: [{ score: 1 }], overallScore: 100, feedback: "Passed" };
    });
    expect((await evaluate()).feedback).toBeNull();
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: team.id })).status).toBe("cancelled");
  });

  it("reports automatic activation without writing, and requires the warmup after learning checks pass", async () => {
    const state = await teamBuildActivation(db.manager, await teamRuleContext(db.manager, team.id));
    expect(state).toMatchObject({ mode: "automatic", ready: false, started: false });
    expect(state.blockers.join(" ")).toContain("warmup");
    expect(await reconcileTeamBuildActivation(db.manager, team.id)).toBe(false);
    expect((await activation()).challengeStartedAt).toBeNull();
  });
  it("automatically catches up a team after staff correct learning eligibility, with a single audit entry", async () => {
    await passedButUnstarted();
    await db.getRepository(Participant).update(lead.id, { learningCertificateIssued: false });
    await new TeamBuildActivationService(db).reconcilePendingTeams();
    expect((await activation()).challengeStartedAt).toBeNull();
    await db.getRepository(Participant).update(lead.id, { learningCertificateIssued: true });
    const before = await db.getRepository(AuditLog).countBy({ entityId: team.id, description: "Automatically unlocked the build phase" });
    await Promise.all([reconcileTeamBuildActivation(db.manager, team.id), reconcileTeamBuildActivation(db.manager, team.id)]);
    const started = await activation();
    expect(started.status).toBe(TeamStatus.ACTIVE); expect(started.challengeStartedAt).toBeInstanceOf(Date);
    expect(await db.getRepository(AuditLog).countBy({ entityId: team.id, description: "Automatically unlocked the build phase" })).toBe(before + 1);
    await new TeamBuildActivationService(db).reconcilePendingTeams();
    expect((await activation()).challengeStartedAt).toEqual(started.challengeStartedAt);
  });
  it("the scheduled reconciliation activates an already-eligible existing team without a participant action", async () => {
    await passedButUnstarted();
    await new TeamBuildActivationService(db).reconcilePendingTeams();
    expect(await activation()).toMatchObject({ status: TeamStatus.ACTIVE, challengeStartedAt: expect.any(Date) });
  });
  it("a valid build operation can catch up before the next scheduled reconciliation", async () => {
    await passedButUnstarted();
    await expect(assertChallengeStarted(db.manager, team.id)).resolves.toBeUndefined();
    expect((await activation()).status).toBe(TeamStatus.ACTIVE);
  });
  it.each(["certificate", "proposal", "configuration", "brief", "opt_out", "disqualified", "archived", "inactive_warmup", "inactive_proposal"])("does not auto-activate when %s requirements no longer pass", async change => {
    await passedButUnstarted();
    if (change === "certificate") await db.getRepository(Participant).update(lead.id, { learningCertificateId: null as any });
    if (change === "proposal") await db.getRepository(Submission).update(proposal.id, { status: SubmissionStatus.REJECTED });
    if (change === "configuration") await db.getRepository(Stage).update(warmup.id, { requirements: { exerciseUrl: "https://atf.example.test/new-exercise" } });
    if (change === "brief assignment") {
        await db.getRepository(Team).update(team.id, { briefId: null as any });
        await db.getRepository(Team).update(team.id, { briefId: team.briefId });
      }
      if (change === "brief") await db.getRepository(Team).update(team.id, { briefId: null as any });
    if (change === "opt_out") await db.getRepository(Participant).update(lead.id, { programmeOptedOut: true });
    if (change === "disqualified") await db.getRepository(Team).update(team.id, { status: TeamStatus.DISQUALIFIED });
    if (change === "archived") await db.getRepository(Cohort).update(cohort.id, { status: CohortStatus.ARCHIVED });
    if (change === "inactive_warmup") await db.getRepository(Stage).update(warmup.id, { isActive: false });
    if (change === "inactive_proposal") await db.getRepository(Stage).update(proposalStage.id, { isActive: false });
    expect(await reconcileTeamBuildActivation(db.manager, team.id)).toBe(false);
    expect((await activation()).challengeStartedAt).toBeNull();
  });
  it("preserves advanced team states and the original activation timestamp", async () => {
    await passedButUnstarted();
    const started = new Date("2026-11-20T12:00:00Z");
    await db.getRepository(Team).update(team.id, { status: TeamStatus.SUBMITTED, challengeStartedAt: started });
    expect(await reconcileTeamBuildActivation(db.manager, team.id)).toBe(true);
    expect(await activation()).toMatchObject({ status: TeamStatus.SUBMITTED, challengeStartedAt: started });
  });
  it("does not write or activate when staff are in a read-only participant view", async () => {
    await passedButUnstarted();
    expect(await participantViewContext.run(true, () => reconcileTeamBuildActivation(db.manager, team.id))).toBe(false);
    expect((await activation()).challengeStartedAt).toBeNull();
  });
  it("keeps legacy activation manual while supporting approved proposals in five-step programmes", async () => {
    await db.getRepository(Stage).softDelete(warmup.id);
    await db.getRepository(Submission).update(proposal.id, { status: SubmissionStatus.APPROVED, approvedAt: new Date() });
    expect(await reconcileTeamBuildActivation(db.manager, team.id)).toBe(true);
    await db.getRepository(Team).update(team.id, { status: TeamStatus.FORMING, challengeStartedAt: null });
    await db.getRepository(Stage).softDelete(proposalStage.id);
    expect((await teamBuildActivation(db.manager, await teamRuleContext(db.manager, team.id))).mode).toBe("manual");
    expect(await reconcileTeamBuildActivation(db.manager, team.id)).toBe(false);
    expect((await activation()).challengeStartedAt).toBeNull();
  });
});
