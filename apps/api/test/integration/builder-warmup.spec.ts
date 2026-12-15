import "reflect-metadata";
import * as path from "path";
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
import { Stage, StageType, Submission, SubmissionHistory, SubmissionStatus } from "@/database/entities/stage.entity";
import { User } from "@/database/entities/user.entity";
import { Evaluation, EvaluationJob } from "@/database/entities/evaluation.entity";
import { ParticipantsService } from "@/modules/participants/participants.service";
import { SubmissionsService } from "@/modules/submissions/submissions.service";
import { TeamWorkflowService } from "@/modules/team-workflow/team-workflow.service";
import { EvaluationProcessor } from "@/modules/evaluations/evaluation.processor";
import { inspectWarmupDeployment, WarmupEvidenceError } from "@/modules/evaluations/warmup-deployment";
import { WARMUP_RUBRIC } from "@/modules/evaluations/warmup-rubric";
import { scoreAgainstRubric } from "@/common/services/rubric-scoring";
import { assertProposalPassed, assertProposalReadyForWarmup } from "@/common/services/team-workflow";
import { assertChallengeStarted, reconcileTeamBuildActivation, teamBuildActivation, teamRuleContext } from "@/common/services/team-rules";
import { isQualifiedBuilder, WARMUP_REVIEW_CHECKS } from "@acmp/shared";
jest.mock("@/modules/evaluations/warmup-deployment", () => ({ ...jest.requireActual("@/modules/evaluations/warmup-deployment"), inspectWarmupDeployment: jest.fn() }));
const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("Builder confirmation and warmup gates with PostgreSQL", () => {
  let db: DataSource, cohort: Cohort, team: Team, lead: Participant, warmup: Stage, proposalStage: Stage, proposal: Submission;
  let participants: ParticipantsService, submissions: SubmissionsService, workflow: TeamWorkflowService, processor: EvaluationProcessor;
  const ai = { isAvailable: () => true, evaluateSubmission: jest.fn() };
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Disposable local database required");
    db = await new DataSource({ type: "postgres", url: databaseUrl, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize(); await db.runMigrations();
    participants = Object.assign(Object.create(ParticipantsService.prototype), { participantRepository: db.getRepository(Participant), preferenceRepository: db.getRepository(ParticipantPreference) });
    submissions = new SubmissionsService(db.getRepository(Stage), db.getRepository(Submission), db.getRepository(SubmissionHistory), db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(User), {} as any, { validateSubmissionDocuments: async (f: unknown) => f, validateSubmissionVideo: async () => {} } as any);
    workflow = new TeamWorkflowService(db.getRepository(Team), {} as any, {} as any);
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
    await db.getRepository(Cohort).update(cohort.id, { teamJoiningStageId: stages[0].id, learningCertificationStageId: stages[2].id });
    const brief = await db.getRepository(Brief).save({ title: "Synthetic challenge", description: "Test problem", problemStatement: "Synthetic problem statement", expectedOutcomes: "A working demonstration", dataDescription: "Synthetic data", cohortId: cohort.id, problemCountry: "Ghana", status: BriefStatus.APPROVED });
    team = await db.getRepository(Team).save({ name: randomUUID(), cohortId: cohort.id, inviteCode: randomUUID(), briefId: brief.id, competitionCountry: "Ghana", registeredAt: new Date() });
    for (const i of [0, 1, 2]) {
      const p = await db.getRepository(Participant).save({ participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Learner", cohortId: cohort.id, country: "Ghana", fieldOfStudy: i === 1 ? "Medicine" : "Computer Science", status: ParticipantStatus.ASSIGNED, mustChangePassword: false, onboardingComplete: true, learningHalfwayReached: true, learningFinishedAllLessons: true, learningCertificateIssued: true, learningCertificateId: randomUUID(), learningCertificateDate: "2026-11-01", preferredLanguage: "TypeScript", languageProficiency: "Beginner", developmentExperience: i === 0, testingExperience: i === 0, deploymentExperience: i === 0, builderConfirm: false });
      if (!i) lead = p;
      await db.getRepository(ParticipantPreference).save({ participantId: p.id, matchingProfileCompletedAt: new Date(), preferredRole: i === 0 ? "builder" : "sector_specialist", crossCountryWilling: false });
      await db.getRepository(TeamMember).save({ teamId: team.id, participantId: p.id, role: i ? TeamRole.MEMBER : TeamRole.LEAD, status: TeamMemberStatus.CONFIRMED });
    }
    const submittedAt = new Date();
    proposal = await db.getRepository(Submission).save({ teamId: team.id, stageId: proposalStage.id, status: SubmissionStatus.APPROVED, submittedAt, approvedAt: submittedAt, content: { briefId: team.briefId } });
  });
  const answers = () => ({ preferredLanguage: "Other", otherLanguage: "Elixir", languageProficiency: "Beginner", developmentExperience: true, testingExperience: true, deploymentExperience: true });
  const payload = () => ({ stageId: warmup.id, content: { deploymentUrl: "https://warmup.example.test/", repositoryUrl: "https://github.com/example/warmup", testAccountShared: true } });
  const completeChecklist = WARMUP_REVIEW_CHECKS.map(check => check.id);
  async function evaluate(verify = true) {
    const job = await db.getRepository(EvaluationJob).findOneOrFail({ where: { teamId: team.id }, order: { createdAt: "DESC" } });
    await processor.process({ id: job.id, data: { teamId: team.id, stageId: warmup.id, cohortId: cohort.id, evaluationJobId: job.id }, attemptsMade: 0, opts: { attempts: 1 } } as any);
    const reviewed = await db.getRepository(Submission).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    return verify && reviewed.status === SubmissionStatus.PENDING_APPROVAL
      ? submissions.approveSubmission(reviewed.id, randomUUID(), { expectedVersion: reviewed.version, warmupChecks: completeChecklist })
      : reviewed;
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
    await expect(assertProposalPassed(db.manager, team)).rejects.toThrow("Complete Team warmup and pass verification to unlock the Build phase");
    const input = payload(); Object.assign(input.content, { passed: true, evaluation: { passed: true } });
    const submitted = await submissions.submit(lead.id, input);
    expect(submitted.content).not.toHaveProperty("passed");
    expect(await db.getRepository(EvaluationJob).countBy({ teamId: team.id })).toBe(1);
    await expect(assertProposalPassed(db.manager, team)).rejects.toThrow("Team warmup");
    const review = await evaluate(false);
    expect(review).toMatchObject({ status: "pending_approval", feedback: { warmup: { passed: false, awaitingLiveReview: true, qualityScore: 66.67 } } });
    await expect(assertProposalPassed(db.manager, team)).rejects.toThrow("Team warmup");
    const reviewer = randomUUID();
    await expect(submissions.approveSubmission(review.id, reviewer, { expectedVersion: review.version, warmupChecks: completeChecklist.slice(1) })).rejects.toThrow("Verify every required");
    await expect(submissions.approveSubmission(review.id, reviewer, { expectedVersion: review.version + 1, warmupChecks: completeChecklist })).rejects.toThrow("changed");
    const result = await submissions.approveSubmission(review.id, reviewer, { expectedVersion: review.version, warmupChecks: completeChecklist });
    expect(result).toMatchObject({ status: "evaluated", approvedBy: reviewer, feedback: { warmup: { passed: true, awaitingLiveReview: false, qualityScore: 66.67, verifiedChecks: completeChecklist } } });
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
    const pending = await evaluate(false);
    expect(pending.id).toBe(submitted.id);
    expect(pending).toMatchObject({ status: "pending_approval", feedback: { warmup: { passed: false, awaitingLiveReview: true } } });
    expect(pending.feedback?.warmup?.qualityScore).toBeUndefined();
    expect(ai.evaluateSubmission).not.toHaveBeenCalled();
    const returned = await submissions.rejectSubmission(pending.id, randomUUID(), { expectedVersion: pending.version, rejectionReason: "List data did not appear in a separate session." });
    expect(returned).toMatchObject({ status: "rejected", rejectionReason: "List data did not appear in a separate session.", feedback: { warmup: { awaitingLiveReview: false, passed: false } } });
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
    expect(approved.steps[2]).toMatchObject({ completed: true, timing: { completedAt: learningCompletedAt.toISOString() } });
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
    expect(revision.steps.slice(2).map(step => step.status)).toEqual(["available", "completed", "completed", "locked"]);
    expect((await activation()).challengeStartedAt).toBeNull();
    await expect(assertProposalPassed(db.manager, team)).rejects.toThrow("Your proposal is awaiting approval");
  });
  it("records a failed check with feedback and supports a revised submission without retaining its old result", async () => {
    (inspectWarmupDeployment as jest.Mock).mockRejectedValue(new WarmupEvidenceError("The deployment must serve a publicly accessible HTML web app (HTTP 200)"));
    await submissions.submit(lead.id, payload());
    const rejected = await evaluate(); expect(rejected).toMatchObject({ status: "rejected", feedback: { warmup: { passed: false } } });
    await expect(assertProposalPassed(db.manager, team)).rejects.toThrow("Team warmup");
    (inspectWarmupDeployment as jest.Mock).mockResolvedValue({ url: "https://warmup.example.test/", html: "<html>Todo</html>" });
    const revised = await submissions.submit(lead.id, payload()); expect(revised.version).toBe(rejected.version + 1); expect(revised.feedback).toBeNull();
    expect((await evaluate()).feedback?.warmup?.passed).toBe(true);
  });
  it.each(["submission", "configuration", "brief"])("discards AI results if the %s changes while evaluation is running", async change => {
    await submissions.submit(lead.id, payload());
    ai.evaluateSubmission.mockImplementationOnce(async () => {
      if (change === "submission") await db.getRepository(Submission).increment({ teamId: team.id, stageId: warmup.id }, "version", 1);
      if (change === "configuration") await db.getRepository(Stage).update(warmup.id, { instructions: "Revised exercise" });
      if (change === "brief") await db.getRepository(Team).update(team.id, { briefId: null as any });
      return { scores: [{ score: 1 }], feedback: "Passed" };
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
    if (change === "configuration") await db.getRepository(Stage).update(warmup.id, { instructions: "Changed exercise" });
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
