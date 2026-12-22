import "reflect-metadata";
import { DataSource } from "typeorm";
import * as path from "path";
import { randomUUID } from "crypto";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { TEAM_BRIEF_FIELDS, PROPOSAL_FIELDS, ProgrammeField, FormAnswers, validateProgrammeForm, TeamBriefPreference } from "@acmp/shared";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Participant, ParticipantPreference, ParticipantStatus } from "@/database/entities/participant.entity";
import { Team, TeamMember, TeamMemberStatus, TeamRole } from "@/database/entities/team.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { BriefContact } from "@/database/entities/brief-contact.entity";
import { Organization } from "@/database/entities/organization.entity";
import { Stage, StageType, Submission, SubmissionHistory } from "@/database/entities/stage.entity";
import { Role, User } from "@/database/entities/user.entity";
import { TeamWorkflowService } from "@/modules/team-workflow/team-workflow.service";
import { SubmissionsService } from "@/modules/submissions/submissions.service";
import { BriefsService } from "@/modules/briefs/briefs.service";
import { BriefsController } from "@/modules/briefs/briefs.controller";
import { MentorClaimsService } from "@/modules/mentors/mentor-claims.service";
import { mentorAccessForTeam } from "@/common/services/mentor-access";
import { ResourceAccessGuard } from "@/common/guards/resource-access.guard";
import { UploadService } from "@/common/services/upload.service";
import { GitHubAnalysis } from "@/database/entities/github-analysis.entity";
import { RolesGuard } from "@/auth/guards/roles.guard";
import { TeamWorkflowController, AdminTeamWorkflowController } from "@/modules/team-workflow/team-workflow.controller";
import { Evaluation, EvaluationJob } from "@/database/entities/evaluation.entity";
import { AuditAction, AuditLog } from "@/database/entities/audit-log.entity";
import { EvaluationProcessor } from "@/modules/evaluations/evaluation.processor";
import { EvaluationQueueControl } from "@/database/entities/evaluation-queue-control.entity";
import { EvaluationsService } from "@/modules/evaluations/evaluations.service";
import { UnreadableEvaluationDocument } from "@/modules/evaluations/document-extraction.service";
import { PROPOSAL_EVALUATION_RUBRIC } from "@/modules/evaluations/proposal-evaluation";

function completeAnswers(fields: readonly ProgrammeField[]): FormAnswers {
  return Object.fromEntries(fields.filter(field => !field.optional && !field.when).map(field => [field.name,
    field.type === "checkbox" ? true : field.type === "select" ? field.options![0] : field.type === "checks" ? [field.options![0]] : field.type === "number" ? 3
    : field.type === "milestones" ? [1, 2, 3].map(i => ({ milestone: `Milestone ${i}`, date: `2040-01-0${i}` }))
    : field.type === "indicators" ? [1, 2].map(i => ({ indicator: `Metric ${i}`, measurement: "User interviews", target: "20" }))
    : field.type === "email" ? "external@example.test" : "Example answer"]));
}
describe("ATF programme form validation", () => {
  it("restricts participant endpoints and staff review endpoints to their intended roles", () => {
    const roles = new RolesGuard(new Reflector());
    const context = (controller: any, handler: string, role: string) => ({ getClass: () => controller, getHandler: () => controller.prototype[handler], switchToHttp: () => ({ getRequest: () => ({ user: { id: randomUUID(), role } }) }) }) as any;
    for (const role of ["organization", "mentor", "viewer", "program_manager"]) expect(() => roles.canActivate(context(TeamWorkflowController, "save", role))).toThrow("Access denied");
    for (const role of ["participant", "organization", "mentor", "viewer"]) {
      expect(() => roles.canActivate(context(AdminTeamWorkflowController, "review", role))).toThrow("Access denied");
      expect(() => roles.canActivate(context(AdminTeamWorkflowController, "contactEmail", role))).toThrow("Access denied");
    }
    expect(roles.canActivate(context(AdminTeamWorkflowController, "brief", "viewer"))).toBe(true);
    expect(roles.canActivate(context(AdminTeamWorkflowController, "review", "evaluator"))).toBe(true);
    expect(roles.canActivate(context(AdminTeamWorkflowController, "contactEmail", "evaluator"))).toBe(true);
    expect(() => roles.canActivate(context(AdminTeamWorkflowController, "resources", "evaluator"))).toThrow("Access denied");
  });
  it("validates conditional fields, word limits, tables, declarations and safe evidence links", () => {
    const answers = completeAnswers(PROPOSAL_FIELDS);
    answers.aiWriting = "No";
    expect(validateProgrammeForm(PROPOSAL_FIELDS, answers, true)).toEqual([]);
    expect(validateProgrammeForm(PROPOSAL_FIELDS, { ...answers, summary: "word ".repeat(101), aiWriting: "Yes", original: false, supportingLinks: "javascript:alert(1)" }, true)).toEqual(expect.arrayContaining([expect.stringContaining("100 words"), expect.stringContaining("confirmed"), expect.stringContaining("Explain how AI"), expect.stringContaining("HTTP(S)")]));
    expect(validateProgrammeForm(PROPOSAL_FIELDS, { ...answers, milestones: [{ milestone: "Bad date", date: "2040-02-31" }] }, true)).not.toEqual([]);
    expect(validateProgrammeForm(PROPOSAL_FIELDS, {}, false)).toEqual([]);
    expect(validateProgrammeForm(PROPOSAL_FIELDS, { forgedPass: true }, false)).toEqual(["Unknown field: forgedPass"]);
  });
});

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("ATF five-step workflow", () => {
  let db: DataSource, workflow: TeamWorkflowService, submissions: SubmissionsService, briefs: BriefsService;
  let cohort: Cohort, team: Team, members: Participant[], stages: Stage[];
  const notifications = { createBulk: jest.fn().mockResolvedValue(1) };
  const uploads = { validateSubmissionDocuments: jest.fn(async files => files), validateSubmissionVideo: jest.fn().mockResolvedValue(undefined) };
  const triggers = { onSubmissionNeedsApproval: jest.fn(), onSubmissionApproved: jest.fn(), onSubmissionRejected: jest.fn() };
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Disposable local regression database required");
    db = new DataSource({ type: "postgres", url: databaseUrl, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")], synchronize: false });
    await db.initialize(); await db.runMigrations();
    workflow = new TeamWorkflowService(db.getRepository(Team), uploads as any, notifications as any);
    submissions = new SubmissionsService(db.getRepository(Stage), db.getRepository(Submission), db.getRepository(SubmissionHistory), db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(User), triggers as any, uploads as any);
    briefs = Object.assign(Object.create(BriefsService.prototype), { briefRepository: db.getRepository(Brief), cacheService: { buildKey: (...items: string[]) => items.join(":"), get: async () => null, set: async () => {} } });
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  beforeEach(async () => {
    jest.clearAllMocks();
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    stages = [];
    for (const [index, key] of ["team", "problem", "proposal", "evaluation", "build"].entries()) stages.push(await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: key as any, number: index + 1, name: key, deadline: new Date("2040-02-01T23:59:00Z"), type: StageType.MIXED, isActive: true, allowLateSubmissions: false, requiresManualApproval: key === "proposal", requirements: key === "build" ? { documentRequired: true, githubRequired: true, videoRequired: true } : {} }));
    await db.getRepository(Cohort).update(cohort.id, { teamJoiningStageId: stages[0].id, learningCertificationStageId: stages[2].id });
    members = [];
    for (const index of [0, 1, 2]) {
      const person = await db.getRepository(Participant).save({ participantId: randomUUID(), firstName: "Synthetic", lastName: `Member ${index}`, email: `${randomUUID()}@example.test`, country: "Ghana", cohortId: cohort.id, status: ParticipantStatus.READY, onboardingComplete: true, learningHalfwayReached: true, learningFinishedAllLessons: true, learningCertificateIssued: true, learningCertificateId: randomUUID(), learningCertificateDate: "2026-11-01", developmentExperience: true, testingExperience: true, deploymentExperience: true, pythonSkill: "Intermediate", fieldOfStudy: index ? "Medicine" : "Computer Science" });
      await db.getRepository(ParticipantPreference).save({ participantId: person.id, buildDeployAbility: "confident", preferredRole: index ? "sector_specialist" : "builder", firstChoiceSector: "health", matchingProfileCompletedAt: new Date(), crossCountryWilling: false } as any);
      members.push(person);
    }
    team = await db.getRepository(Team).save({ name: randomUUID(), cohortId: cohort.id, inviteCode: randomUUID().slice(0, 8), registeredAt: new Date(), competitionCountry: "Ghana", briefPreference: TeamBriefPreference.OWN, githubRepoUrl: "https://github.com/example/project" });
    for (const [index, person] of members.entries()) await db.getRepository(TeamMember).save({ teamId: team.id, participantId: person.id, role: index ? TeamRole.MEMBER : TeamRole.LEAD, status: TeamMemberStatus.CONFIRMED });
  });
  const briefAnswers = () => ({ ...completeAnswers(TEAM_BRIEF_FIELDS), hasOrganization: "No", country: "Ghana", q1: "judgement", q2: "good_records", q3: "hard", q4: "yes", q5: "clear", q6: "very_often", contactSupport: "Yes", contactReviewed: "Yes", conflict: "No", shareWithTeams: false });

  it("lists saved submissions with stage and team relations, paginates reliably and leaves drafts unchanged", async () => {
    const saved = await db.getRepository(Submission).save([
      { teamId: team.id, stageId: stages[0].id, content: { projectName: "First saved proposal" }, submittedAt: new Date("2039-11-01T12:00:00Z") },
      { teamId: team.id, stageId: stages[1].id, content: { projectName: "Second saved proposal" }, submittedAt: new Date("2039-11-02T12:00:00Z") },
      { teamId: team.id, stageId: stages[2].id, content: { projectName: "Keep this draft", summary: "Previously saved information" }, submittedAt: null as any },
    ]);
    const before = await db.getRepository(Submission).findOneByOrFail({ id: saved[2].id });
    const first = await submissions.getSubmissions({ teamId: team.id, page: 1, limit: 1 });
    const second = await submissions.getSubmissions({ teamId: team.id, page: 2, limit: 1 });
    const third = await submissions.getSubmissions({ teamId: team.id, page: 3, limit: 1 });
    expect(first).toMatchObject({ total: 3, submissions: [{ id: saved[1].id, stage: { id: stages[1].id }, team: { id: team.id } }] });
    expect(second.submissions[0].id).toBe(saved[0].id);
    expect(third.submissions[0].id).toBe(saved[2].id);
    expect((await submissions.getSubmissions({ teamId: team.id, stageId: stages[2].id })).submissions).toMatchObject([{ id: saved[2].id, content: before.content }]);
    expect(await db.getRepository(Submission).findOneByOrFail({ id: saved[2].id })).toEqual(before);
  });
  async function reviewerId() { return (await db.getRepository(User).save({ email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Reviewer", passwordHash: "unused", role: Role.PROGRAM_MANAGER, isActive: true })).id; }
  async function approveBrief() {
    const own = await workflow.saveOwnBrief(members[0].id, { answers: briefAnswers(), submit: true });
    await workflow.reviewBrief(own!.id, { action: "approved", feedback: "Evidence and contact checked" }, await reviewerId());
    return own!.id;
  }
  it("corrects both contact records after approval, preserving the review and team assignment", async () => {
    const briefId = await approveBrief();
    const staff = await db.getRepository(User).save({ email: `${randomUUID()}@example.test`, role: Role.EVALUATOR });
    const before = await workflow.briefDetails(briefId);
    const brief = await db.getRepository(Brief).findOneByOrFail({ id: briefId });
    const assignedTeam = await db.getRepository(Team).findOneByOrFail({ id: team.id });
    const email = "corrected@example.test";

    await expect(workflow.updateBriefContactEmail(briefId, {
      email: members[0].email, revision: before.suitabilityRevision,
    }, staff.id)).rejects.toThrow("must not be a team member");
    await workflow.updateBriefContactEmail(briefId, { email, revision: before.suitabilityRevision }, staff.id);
    await expect(workflow.updateBriefContactEmail(briefId, {
      email: "stale@example.test", revision: before.suitabilityRevision,
    }, staff.id)).rejects.toThrow("The brief has changed");

    expect(await workflow.briefDetails(briefId)).toMatchObject({
      answers: { ...before.answers, contactEmail: email },
      contactVerifiedByStaff: before.contactVerifiedByStaff,
      history: before.history,
    });
    expect(await db.getRepository(BriefContact).findOneByOrFail({ briefId, isPrimary: true })).toMatchObject({ email });
    expect(await db.getRepository(Brief).findOneByOrFail({ id: briefId })).toEqual(brief);
    expect(await db.getRepository(Team).findOneByOrFail({ id: team.id })).toEqual(assignedTeam);
    expect(await db.getRepository(AuditLog).findOneByOrFail({ entityId: briefId, action: AuditAction.UPDATE })).toMatchObject({
      actorId: staff.id,
      before: { contactEmail: before.answers.contactEmail },
      after: { contactEmail: email },
    });
  });
  const proposalAnswers = () => ({ ...completeAnswers(PROPOSAL_FIELDS), aiWriting: "No" });
  const scores = { problem: 4, solution: 4, feasibility: 4, responsible_ai: 4, impact: 4, capacity: 4 };

  function proposalEvaluator() {
    const queue = { add: jest.fn().mockResolvedValue(undefined), getJob: jest.fn().mockResolvedValue(null) };
    const evaluations = new EvaluationsService(db.getRepository(Evaluation), db.getRepository(EvaluationJob), db.getRepository(Submission),
      db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(Stage), queue as any, { sendToExternalUserIds: jest.fn() } as any, undefined, triggers as any);
    const submit = new SubmissionsService(db.getRepository(Stage), db.getRepository(Submission), db.getRepository(SubmissionHistory),
      db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(User), triggers as any, uploads as any, evaluations);
    const result = { scores: PROPOSAL_EVALUATION_RUBRIC.criteria.map(item => ({ criterionId: item.id, score: 4, maxScore: 5, explanation: "Evidence in the proposal" })),
      overallScore: 80, feedback: "Specify how outcomes will be measured", strengths: ["Clear scope"], improvements: ["Set testing targets"] };
    const ai = { isAvailable: () => true, evaluateSubmission: jest.fn().mockResolvedValue(result) };
    const github = { parseGitHubUrl: jest.fn() };
    const documents = { extract: jest.fn().mockRejectedValue(new UnreadableEvaluationDocument("Scanned PDF")) };
    const processor = new EvaluationProcessor(db.getRepository(Evaluation), db.getRepository(EvaluationJob), db.getRepository(Submission),
      db.getRepository(Team), db.getRepository(Stage), ai as any, github as any, documents as any, triggers as any);
    const run = async (job: EvaluationJob) => {
      await db.manager.upsert(EvaluationQueueControl, { id: job.stageId, isActive: true, cohortId: job.cohortId, stageId: job.stageId }, ["id"]);
      return processor.process({ id: job.id, data: {
      teamId: job.teamId, stageId: job.stageId, cohortId: job.cohortId, evaluationJobId: job.id,
    }, attemptsMade: 0, opts: { attempts: 3 } } as any); };
    return { evaluations, submit, run, queue, ai, github, result };
  }

  it("keeps an assessed proposal private until publication and never requeues it just to decide", async () => {
    await approveBrief();
    const { evaluations, submit, run } = proposalEvaluator();
    await submit.updateStage(stages[2].id, { requiresAiEvaluation: true, requirements: { proposalAiAutoApproval: true } });
    const proposal = await submit.submit(members[0].id, { stageId: stages[2].id, content: proposalAnswers() });
    const job = await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: team.id, stageId: stages[2].id });
    await run(job);
    expect((await submit.getSubmission(proposal.id)).status).toBe("pending_approval");
    expect(triggers.onSubmissionApproved).not.toHaveBeenCalled();
    expect(await mentorAccessForTeam(db.manager, team.id)).toMatchObject({ unlocked: false });
    expect((await evaluations.triggerBatchEvaluation({ cohortId: cohort.id, stageId: stages[2].id })).queued).toBe(0);
    await evaluations.reconcileUnqueuedProposals();
    expect(await db.getRepository(EvaluationJob).countBy({ teamId: team.id })).toBe(1);
    const assessment = await db.getRepository(Evaluation).findOneByOrFail({ teamId: team.id, stageId: stages[2].id });
    await evaluations.publishEvaluations([assessment.id]);
    expect(await submit.getSubmission(proposal.id)).toMatchObject({ status: "approved", approvedAt: expect.any(Date), feedback: { proposalDecisionSource: "ai" } });
    expect(triggers.onSubmissionApproved).toHaveBeenCalledTimes(1);
    expect(triggers.onSubmissionApproved).toHaveBeenCalledWith(expect.anything(), { sendPush: false });
    expect(await mentorAccessForTeam(db.manager, team.id)).toMatchObject({ unlocked: true });
  });

  it("requests changes for one weak criterion despite a high average, then scores a revised version", async () => {
    await approveBrief();
    const { evaluations, submit, run, result, ai } = proposalEvaluator();
    await submit.updateStage(stages[2].id, { requiresAiEvaluation: true, requirements: { proposalAiAutoApproval: true } });
    for (const criterion of result.scores) criterion.score = criterion.criterionId === "responsible_ai" ? 2 : 5;
    result.overallScore = 90;
    const proposal = await submit.submit(members[0].id, { stageId: stages[2].id, content: proposalAnswers() });
    const job = await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: team.id, stageId: stages[2].id });
    ai.evaluateSubmission.mockRejectedValueOnce(new Error("Model temporarily unavailable"));
    await expect(run(job)).rejects.toThrow("Model temporarily unavailable");
    expect((await submit.getSubmission(proposal.id)).status).toBe("pending_approval");
    expect(triggers.onSubmissionRejected).not.toHaveBeenCalled();
    await run(job);
    await evaluations.publishEvaluations([(await db.getRepository(Evaluation).findOneByOrFail({ teamId: team.id, stageId: stages[2].id })).id]);
    expect(await submit.getSubmission(proposal.id)).toMatchObject({
      status: "rejected", rejectedBy: null, rejectionReason: expect.stringContaining("Responsible AI (2/5)"),
      feedback: { proposalDecisionSource: "ai" },
    });
    expect(triggers.onSubmissionNeedsApproval).not.toHaveBeenCalled();
    expect(triggers.onSubmissionRejected).toHaveBeenCalledTimes(1);
    await expect(mentorAccessForTeam(db.manager, team.id)).resolves.toMatchObject({ unlocked: false });
    expect((await evaluations.getEvaluations({ cohortId: cohort.id })).total).toBe(1);
    expect(await evaluations.getStageStats(cohort.id, stages[2].id)).toMatchObject({ totalTeams: 1, evaluated: 1, pending: 0 });
    const revised = await submit.submit(members[0].id, { stageId: stages[2].id, content: proposalAnswers() });
    expect(revised).toMatchObject({ status: "pending_approval", version: proposal.version + 1, rejectionReason: null });
    expect((await evaluations.getProposalReview(proposal.id)).job?.status).toBe("pending");
  });

  it("approves an AI-passing proposal before certification and keeps the final build blocked", async () => {
    await approveBrief();
    await db.getRepository(Participant).update(members[1].id, { learningCertificateIssued: false });
    const { evaluations, submit, run, result } = proposalEvaluator();
    await submit.updateStage(stages[2].id, { requiresAiEvaluation: true, requirements: { proposalAiAutoApproval: true } });
    for (const criterion of result.scores) criterion.score = 3;
    result.overallScore = 60;
    const proposal = await submit.submit(members[0].id, { stageId: stages[2].id, content: proposalAnswers() });
    await run(await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: team.id, stageId: stages[2].id }));
    await evaluations.publishEvaluations([(await db.getRepository(Evaluation).findOneByOrFail({ teamId: team.id, stageId: stages[2].id })).id]);
    expect(await submit.getSubmission(proposal.id)).toMatchObject({ status: "approved", rejectionReason: null });
    const progress = await workflow.progress(team.id);
    expect(progress.learningComplete).toBe(false);
    expect(progress.steps[2]).toMatchObject({ completed: true, status: "completed" });
    expect(progress.steps[5]).toMatchObject({ completed: false, status: "locked" });
    expect(progress.buildActivation.ready).toBe(false);
    await expect(mentorAccessForTeam(db.manager, team.id)).resolves.toMatchObject({ unlocked: true });
    await expect(submit.saveDraft(members[0].id, { stageId: stages[4].id, content: {} })).rejects.toThrow("certificate");
    expect(triggers.onSubmissionApproved).toHaveBeenCalledTimes(1);
    expect(triggers.onSubmissionApproved).toHaveBeenCalledWith(expect.anything(), { sendPush: false });
  });

  it("queues AI before manual approval, records evidence gaps, and still requires an explicit staff decision", async () => {
    await approveBrief();
    const { evaluations, submit, run, queue, ai, github } = proposalEvaluator();
    await submit.updateStage(stages[2].id, { requiresAiEvaluation: true });
    await submit.saveDraft(members[0].id, { stageId: stages[2].id, content: { projectName: "Draft" } });
    expect(queue.add).not.toHaveBeenCalled();
    const proposal = await submit.submit(members[0].id, { stageId: stages[2].id, content: proposalAnswers(),
      fileUrls: [{ url: "https://example.test/scan.pdf", name: "scan.pdf", type: "application/pdf", size: 100 }] });
    const job = await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: team.id, stageId: stages[2].id });
    expect(job.proposalContext).toMatchObject({ submissionId: proposal.id, submissionVersion: proposal.version });
    expect(queue.add).not.toHaveBeenCalled();
    await db.manager.upsert(EvaluationQueueControl, { id: stages[2].id, isActive: true, cohortId: cohort.id, stageId: stages[2].id }, ["id"]);
    await evaluations.dispatchPendingJob(job.id);
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect((await workflow.progress(team.id)).proposal?.aiReviewStatus).toBe("pending");
    await run(job);
    expect(ai.evaluateSubmission).toHaveBeenCalledWith(expect.objectContaining({ additionalContent: expect.objectContaining({ "Approved brief title": expect.any(String) }) }), PROPOSAL_EVALUATION_RUBRIC, undefined, undefined);
    expect(github.parseGitHubUrl).not.toHaveBeenCalled();
    const review = await evaluations.getProposalReview(proposal.id);
    expect(review).toMatchObject({ job: { status: "completed" }, evaluation: { evidenceLimitations: [expect.stringContaining("scan.pdf")], isPublished: false }, canQueue: false });
    expect((await workflow.progress(team.id)).proposal).toMatchObject({ status: "pending_approval", aiReviewStatus: "completed" });
    expect((await evaluations.getEvaluations({ cohortId: cohort.id })).total).toBe(1);
    expect((await evaluations.getStageStats(cohort.id, stages[2].id)).evaluated).toBe(1);
    await expect(submit.approveSubmission(proposal.id, randomUUID(), {})).rejects.toThrow("Publish the evaluation");
    await expect(evaluations.publishEvaluations([review.evaluation!.id])).resolves.toBe(1);
    await expect(mentorAccessForTeam(db.manager, team.id)).resolves.toMatchObject({ unlocked: true });
    expect((await submit.getSubmission(proposal.id)).status).toBe("approved");
  });

  it("batch queues the backlog once and replaces the AI job when a proposal changes mid-review", async () => {
    await approveBrief();
    const { evaluations, submit, run, ai, result } = proposalEvaluator();
    const input = { stageId: stages[2].id, content: proposalAnswers() };
    const original = await submit.submit(members[0].id, input);
    expect(await db.getRepository(EvaluationJob).countBy({ teamId: team.id })).toBe(0);
    await submit.updateStage(stages[2].id, { requiresAiEvaluation: true });
    const batch = { cohortId: cohort.id, stageId: stages[2].id };
    const first = await evaluations.triggerBatchEvaluation(batch);
    expect(first).toMatchObject({ queued: 0, skipped: 1 });
    const queued = await db.getRepository(EvaluationJob).findOneByOrFail({ teamId: team.id, stageId: stages[2].id, status: "pending" as any });
    expect(await evaluations.triggerBatchEvaluation(batch)).toMatchObject({ queued: 0, skipped: 1 });
    ai.evaluateSubmission.mockImplementationOnce(async () => {
      await db.getRepository(Submission).increment({ id: original.id }, "version", 1);
      await db.getRepository(EvaluationJob).update(queued.id, { status: "cancelled" as any });
      await evaluations.recordProposalJob(db.manager, await submit.getStage(stages[2].id), await db.getRepository(Team).findOneByOrFail({ id: team.id }), await db.getRepository(Submission).findOneByOrFail({ id: original.id }));
      return result;
    });
    await run(queued);
    const [oldJob, newJob] = await db.getRepository(EvaluationJob).find({ where: { teamId: team.id }, order: { createdAt: "ASC" } });
    expect(oldJob.status).toBe("cancelled");
    expect(newJob.proposalContext?.submissionVersion).toBe(original.version + 1);
    expect((await evaluations.getEvaluations({ cohortId: cohort.id })).total).toBe(0);
    await expect(submit.evaluateSubmission(original.id, randomUUID(), { criterionScores: scores, expectedVersion: original.version })).rejects.toThrow("proposal changed");
    await run(newJob);
    expect((await evaluations.getProposalReview(original.id)).evaluation?.proposalContext?.submissionVersion).toBe(original.version + 1);
  });

  it("completes membership without a submission and locks downstream steps", async () => {
    const result = await workflow.progressForParticipant(members[0].id);
    expect(result.steps.map(step => step.completed)).toEqual([true, false, false, false, false, false]);
    await expect(submissions.saveDraft(members[0].id, { stageId: stages[3].id, content: {} })).rejects.toThrow("no submission form");
    await expect(submissions.saveDraft(members[0].id, { stageId: stages[2].id, content: {} })).rejects.toThrow("approved brief");
    expect(await db.getRepository(Submission).count({ where: { teamId: team.id } })).toBe(0);
  });

  it("shows the team is awaiting assignment after a member saves brief rankings", async () => {
    await db.getRepository(Team).update(team.id, { briefPreference: TeamBriefPreference.PARTNER });
    const leadId = members[0].id;
    const problem = (progress: Awaited<ReturnType<TeamWorkflowService["progressForParticipant"]>>) => progress.steps.find(step => step.key === "problem");
    expect(problem(await workflow.progressForParticipant(leadId))).toMatchObject({ status: "available", completed: false });

    await db.getRepository(ParticipantPreference).update({ participantId: members[1].id }, { briefRankings: [randomUUID()] });
    const ranked = await workflow.progressForParticipant(leadId);
    expect(problem(ranked)).toMatchObject({ status: "awaiting_assignment", completed: false });
    expect(ranked.steps.find(step => step.key === "proposal")).toMatchObject({ status: "locked", completed: false });

    await db.getRepository(Team).update(team.id, { briefPreference: TeamBriefPreference.OWN });
    expect(problem(await workflow.progressForParticipant(leadId))).toMatchObject({ status: "available", completed: false });
  });

  it("supports community briefs without creating partner accounts, protects notes and requires the lead", async () => {
    await expect(workflow.saveOwnBrief(members[1].id, { answers: briefAnswers(), submit: true })).rejects.toThrow("team lead");
    const own = await workflow.saveOwnBrief(members[0].id, { answers: briefAnswers(), submit: true });
    expect(await db.getRepository(Brief).findOneByOrFail({ id: own!.id })).toMatchObject({ source: "team", organizationId: null, submittedByTeamId: team.id });
    await expect(workflow.saveOwnBrief(members[0].id, { answers: briefAnswers() })).rejects.toThrow("wait for ATF");
    await workflow.reviewBrief(own!.id, { action: "revision_requested", feedback: "Add stronger evidence" }, await reviewerId());
    await workflow.saveOwnBrief(members[0].id, { answers: briefAnswers(), submit: true });
    expect((await workflow.briefDetails(own!.id)).history.length).toBeGreaterThan(0);
    await workflow.reviewBrief(own!.id, { action: "approved", feedback: "Contact verified" }, await reviewerId());
    expect((await db.getRepository(Team).findOneByOrFail({ id: team.id })).briefId).toBe(own!.id);
    const manager = Object.assign(Object.create(MentorClaimsService.prototype), { stageRepository: db.getRepository(Stage), teamRepository: db.getRepository(Team) });
    expect(await manager.isMentorClaimUnlockedForTeam(team.id, cohort.id)).toMatchObject({ unlocked: false, stageName: stages[2].name });
    expect((await workflow.progressForParticipant(members[0].id)).steps[1].completed).toBe(true);
  });

  it("explains the simpler-tool block until corrected suitability answers are resubmitted", async () => {
    const leadId = members[0].id;
    const reviewer = await reviewerId();
    const approve = { action: "approved" as const, feedback: "Evidence and contact verified" };
    const requestChanges = { action: "revision_requested" as const, feedback: "Review the suitability answers against the evidence" };
    const initial = { ...briefAnswers(), q1: "routine", q2: "partial", q3: "straightforward" };
    const brief = await workflow.saveOwnBrief(leadId, { answers: initial, submit: true });
    const briefId = brief!.id;
    const originalRevision = (await workflow.briefDetails(briefId)).suitabilityRevision;
    await workflow.reviewBrief(briefId, requestChanges, reviewer);

    const revised = { ...initial, dataDescription: "Examples include unstructured WhatsApp inventory notes and sales records." };
    await workflow.saveOwnBrief(leadId, { answers: revised, submit: true });
    expect(await db.getRepository(Brief).findOneByOrFail({ id: briefId })).toMatchObject({ fitScore: 47, scoreOverride: "Score override: simpler tool" });
    await expect(workflow.reviewBrief(briefId, approve, reviewer)).rejects.toThrow("What best describes the problem?");
    await expect(workflow.reviewBrief(briefId, { ...approve, acknowledgedSuitabilityRevision: originalRevision }, reviewer)).rejects.toThrow("The brief review has changed");
    await workflow.reviewBrief(briefId, requestChanges, reviewer);

    await workflow.saveOwnBrief(leadId, { answers: { ...revised, q1: "sense_making" }, submit: true });
    expect(await db.getRepository(Brief).findOneByOrFail({ id: briefId })).toMatchObject({ fitScore: 72, scoreOverride: null });
    await expect(workflow.reviewBrief(briefId, approve, reviewer)).resolves.toMatchObject({ status: BriefStatus.APPROVED });
  });

  it("allows a documented suitability exception while still requiring contact verification", async () => {
    const reviewer = await reviewerId();
    const answers = { ...briefAnswers(), q1: "routine", q2: "partial", q3: "straightforward", q6: "now_and_then", contactSupport: "Not yet asked" };
    const brief = await workflow.saveOwnBrief(members[0].id, { answers, submit: true });
    const details = await workflow.briefDetails(brief!.id);
    expect(details.suitabilityWarnings).toEqual([expect.stringContaining("40/100"), expect.stringContaining("simpler automation")]);
    const decision = {
      action: "approved" as const,
      feedback: "Sample records confirm AI is needed to interpret inconsistent handwritten notes.",
      acknowledgedSuitabilityRevision: details.suitabilityRevision,
    };
    await expect(workflow.reviewBrief(brief!.id, decision, reviewer)).rejects.toThrow("The contact must support the team");
    await expect(workflow.reviewBrief(brief!.id, { ...decision, feedback: "  ", contactVerified: true }, reviewer)).rejects.toThrow("A review reason is required");
    await expect(workflow.reviewBrief(brief!.id, { ...decision, contactVerified: true }, reviewer)).resolves.toMatchObject({
      status: BriefStatus.APPROVED, fitScore: 40, scoreOverride: "Score override: simpler tool",
    });
    expect((await workflow.briefDetails(brief!.id)).history.at(-1)).toMatchObject({
      action: "approved", feedback: decision.feedback, reviewerId: reviewer, contactVerified: true,
      suitabilityException: { fitScore: 40, scoreOverride: "Score override: simpler tool", warnings: details.suitabilityWarnings },
    });
    expect((await db.getRepository(Team).findOneByOrFail({ id: team.id })).briefId).toBe(brief!.id);
  });

  it("excludes private approved team briefs before pagination, statistics and direct foreign-team access", async () => {
    const briefId = await approveBrief();
    expect(await briefs.findApproved(cohort.id, undefined, undefined, members[0].id)).toEqual([]);
    expect(await briefs.findAll({ cohortId: cohort.id }, members[0].id)).toMatchObject({ total: 0, data: [] });
    expect(await briefs.getStatistics(cohort.id, undefined, members[0].id)).toMatchObject({ total: 0 });
    const foreign = await db.getRepository(Participant).save({ participantId: randomUUID(), firstName: "Other", lastName: "Participant", country: "Ghana", email: `${randomUUID()}@example.test`, cohortId: cohort.id });
    const guard = new ResourceAccessGuard(new Reflector(), db);
    const context = (participant: Participant) => ({ getClass: () => BriefsController, getHandler: () => BriefsController.prototype.findOne, switchToHttp: () => ({ getRequest: () => ({ user: { id: participant.id, role: "participant", cohortId: cohort.id }, method: "GET", params: { id: briefId }, query: {} }) }) }) as any;
    await expect(guard.canActivate(context(foreign))).rejects.toThrow("access");
    await expect(guard.canActivate(context(members[0]))).resolves.toBe(true);
    await db.getRepository(Brief).update(briefId, { shareWithTeams: true });
    expect((await briefs.findAll({}, foreign.id)).total).toBe(1);
    const visible = (await briefs.findApproved(cohort.id, undefined, undefined, foreign.id))[0];
    expect(visible).not.toHaveProperty("answers"); expect(visible).not.toHaveProperty("contactEmail");
  });

  it("allows proposal drafts before certification, but requires learning and six review scores to unlock building", async () => {
    await approveBrief();
    await db.getRepository(Participant).update(members[1].id, { learningCertificateIssued: false });
    await expect(submissions.saveDraft(members[0].id, { stageId: stages[2].id, content: { projectName: "First draft" } })).resolves.toMatchObject({ status: "draft" });
    const proposal = await submissions.submit(members[0].id, { stageId: stages[2].id, content: proposalAnswers() });
    expect(proposal).toMatchObject({ status: "pending_approval", content: { briefId: expect.any(String) } });
    expect((await workflow.progress(team.id)).steps[2].completed).toBe(false);
    await expect(submissions.approveSubmission(proposal.id, randomUUID(), {})).rejects.toThrow("six proposal criteria");
    await submissions.evaluateSubmission(proposal.id, randomUUID(), { criterionScores: scores });
    await submissions.approveSubmission(proposal.id, randomUUID(), { approvalNotes: "Approved for building" });
    expect((await workflow.progress(team.id)).steps.map(step => step.completed)).toEqual([true, true, true, true, true, false]);
    expect((await workflow.progress(team.id)).steps[5].status).toBe("locked");
    await expect(submissions.saveDraft(members[0].id, { stageId: stages[4].id, content: {} })).rejects.toThrow("certificate");
    await db.getRepository(Participant).update(members[1].id, { learningCertificateIssued: true });
    const files = [{ name: "Slides.pptx", url: `https://storage.example.test/submissions/${team.id}/documents/slides.pptx`, type: "application/vnd.openxmlformats-officedocument.presentationml.presentation", size: 1000 }];
    await expect(submissions.submit(members[0].id, { stageId: stages[4].id, fileUrls: [], videoUrl: "https://storage.example.test/video.mp4", content: { acceptApacheLicense: true } })).rejects.toThrow("PowerPoint");
    const final = await submissions.submit(members[0].id, { stageId: stages[4].id, fileUrls: files, videoUrl: "https://storage.example.test/video.mp4", content: { acceptApacheLicense: true } });
    expect(final.githubUrl).toBe(team.githubRepoUrl);
    expect(uploads.validateSubmissionVideo).toHaveBeenCalledWith(expect.any(String), team.id, 100, undefined, true);
    expect((await workflow.progress(team.id)).steps[5].completed).toBe(true);
  });

  it("denies a foreign stage, wrong brief, fake completion and final submission before review", async () => {
    await approveBrief();
    await expect(submissions.saveDraft(members[1].id, { stageId: stages[2].id, content: {} })).rejects.toThrow("lead or co-lead");
    await expect(submissions.saveDraft(members[0].id, { stageId: stages[4].id, content: {} })).rejects.toThrow("approve the proposal");
    await expect(submissions.submit(members[0].id, { stageId: stages[2].id, content: { ...proposalAnswers(), briefId: randomUUID() } })).rejects.toThrow("assigned brief");
    const other = await db.getRepository(Cohort).save({ name: randomUUID() });
    const foreign = await db.getRepository(Stage).save({ cohortId: other.id, number: 3, name: "Foreign", type: StageType.MIXED, deadline: new Date("2040-01-01") });
    await expect(submissions.saveDraft(members[0].id, { stageId: foreign.id, content: {} })).rejects.toThrow("same cohort");
    await expect(submissions.submit(members[0].id, { stageId: stages[2].id, content: { ...proposalAnswers(), approved: true } })).rejects.toThrow("Unknown field");
  });

  it("requires contact verification and a represented problem country", async () => {
    await expect(workflow.saveOwnBrief(members[0].id, { answers: { ...briefAnswers(), country: "Nigeria" }, submit: true })).rejects.toThrow("member's country");
    const saved = await workflow.saveOwnBrief(members[0].id, { answers: { ...briefAnswers(), contactSupport: "Not yet asked" }, submit: true });
    await expect(workflow.reviewBrief(saved!.id, { action: "approved", feedback: "Check" }, await reviewerId())).rejects.toThrow("contact");
    await workflow.reviewBrief(saved!.id, { action: "approved", feedback: "Confirmed support and answers on call", contactVerified: true }, await reviewerId());
  });

  it("provides a personal correction window for rejected proposals after the cohort deadline", async () => {
    await approveBrief();
    const proposal = await submissions.submit(members[0].id, { stageId: stages[2].id, content: proposalAnswers() });
    await submissions.rejectSubmission(proposal.id, await reviewerId(), { rejectionReason: "Please revise" });
    await db.getRepository(Stage).update(stages[2].id, { deadline: new Date(Date.now() - 1000) });
    await expect(submissions.submit(members[0].id, { stageId: stages[2].id, content: proposalAnswers() })).resolves.toMatchObject({ status: "pending_approval" });
  });

  it("requires a fresh assessment after proposal changes and does not treat scoring as approval", async () => {
    await approveBrief();
    let proposal = await submissions.submit(members[0].id, { stageId: stages[2].id, content: proposalAnswers() });
    await submissions.evaluateSubmission(proposal.id, randomUUID(), { criterionScores: scores });
    expect((await mentorAccessForTeam(db.manager, team.id)).unlocked).toBe(false);
    expect((await workflow.progress(team.id)).steps[3].completed).toBe(false);
    await expect(submissions.saveDraft(members[0].id, { stageId: stages[4].id })).rejects.toThrow("approve the proposal");
    await submissions.rejectSubmission(proposal.id, await reviewerId(), { rejectionReason: "Revise the scope" });
    await expect(submissions.evaluateSubmission(proposal.id, randomUUID(), { criterionScores: scores })).rejects.toThrow("Submit the current proposal");
    proposal = await submissions.submit(members[0].id, { stageId: stages[2].id, content: { ...proposalAnswers(), demoScope: "A revised, smaller prototype" } });
    expect(proposal.evaluatedAt).toBeNull(); expect(proposal.feedback).toBeNull();
    await expect(submissions.approveSubmission(proposal.id, randomUUID(), {})).rejects.toThrow("six proposal criteria");
    await submissions.evaluateSubmission(proposal.id, randomUUID(), { criterionScores: scores });
    await submissions.approveSubmission(proposal.id, randomUUID(), { approvalNotes: "Revised proposal approved" });
    expect((await mentorAccessForTeam(db.manager, team.id)).unlocked).toBe(true);
    expect((await workflow.progress(team.id)).steps[3].completed).toBe(true);
  });

  it("preserves the previous proposal when staff changes the assigned brief and requires new approval", async () => {
    const originalBriefId = await approveBrief();
    const proposal = await submissions.submit(members[0].id, { stageId: stages[2].id, content: proposalAnswers() });
    await submissions.evaluateSubmission(proposal.id, randomUUID(), { criterionScores: scores });
    await submissions.approveSubmission(proposal.id, randomUUID(), { approvalNotes: "Original proposal approved" });
    const organization = await db.getRepository(Organization).save({ name: "Another partner", email: `${randomUUID()}@example.test`, country: "Ghana", cohortId: cohort.id });
    const replacement = await db.getRepository(Brief).save({ title: "Replacement problem", description: "Another problem", problemStatement: "Another problem", expectedOutcomes: "Useful outcome", cohortId: cohort.id, organizationId: organization.id, problemCountry: "Ghana", status: BriefStatus.APPROVED });
    await db.getRepository(Team).update(team.id, { briefId: replacement.id, challengeStartedAt: null });
    await expect(submissions.saveDraft(members[0].id, { stageId: stages[4].id })).rejects.toThrow("approve the proposal");
    const revised = await submissions.saveDraft(members[0].id, { stageId: stages[2].id, content: { projectName: "Replacement proposal", briefId: replacement.id } });
    expect(revised).toMatchObject({ status: "draft", content: { briefId: replacement.id }, approvedAt: null });
    const history = await db.getRepository(SubmissionHistory).find({ where: { submissionId: proposal.id } });
    expect(history.some(version => version.content.briefId === originalBriefId)).toBe(true);
    expect((await workflow.progress(team.id)).steps[3].completed).toBe(false);
  });

  it("makes the consultation minimum configurable without changing fixed stage identity", async () => {
    await expect(workflow.saveOwnBrief(members[0].id, { answers: { ...briefAnswers(), consultationCount: 2 }, submit: true })).rejects.toThrow("at least 3");
    await submissions.updateStage(stages[1].id, { requirements: { minimumConsultations: 2 } });
    await expect(workflow.saveOwnBrief(members[0].id, { answers: { ...briefAnswers(), consultationCount: 2 }, submit: true })).resolves.toMatchObject({ status: "submitted" });
    await expect(submissions.updateStage(stages[1].id, { number: 7 })).rejects.toThrow("fixed steps");
    await expect(submissions.deleteStage(stages[1].id)).rejects.toThrow("cannot be deleted");
    await expect(submissions.updateStage(stages[2].id, { deadline: "2030-01-01T00:00:00Z" })).rejects.toThrow("cannot precede");
  });

  it("records resource issuance only after approval and flags fourteen days of recorded inactivity", async () => {
    await approveBrief();
    await expect(workflow.recordResourcesIssued(team.id, randomUUID())).rejects.toThrow("approve the proposal");
    const proposal = await submissions.submit(members[0].id, { stageId: stages[2].id, content: proposalAnswers() });
    await submissions.evaluateSubmission(proposal.id, randomUUID(), { criterionScores: scores });
    await submissions.approveSubmission(proposal.id, randomUUID(), { approvalNotes: "Approved" });
    const actor = randomUUID();
    const first = await workflow.recordResourcesIssued(team.id, actor);
    expect((await workflow.recordResourcesIssued(team.id, actor)).resourcesIssuedAt).toEqual(first.resourcesIssuedAt);
    expect((await db.getRepository(Team).findOneByOrFail({ id: team.id })).programmeResourcesIssuedBy).toBe(actor);
    await db.getRepository(Team).update(team.id, { challengeStartedAt: new Date(Date.now() - 15 * 86400000) });
    expect((await workflow.progress(team.id)).inactiveFor14Days).toBe(true);
    expect((await workflow.inactiveTeams(cohort.id)).map(row => row.id)).toContain(team.id);
    await db.getRepository(GitHubAnalysis).save({ teamId: team.id, githubUrl: team.githubRepoUrl!, repoFullName: "example/project", metrics: { lastPushedAt: new Date().toISOString() } as any, codeStructure: {} as any, commitPatterns: {} as any, analyzedAt: new Date() });
    expect((await workflow.progress(team.id)).inactiveFor14Days).toBe(false);
    expect(await workflow.inactiveTeams(cohort.id)).toEqual([]);
  });
});

describe("Final video format enforcement", () => {
  it("uses stored content type and team-owned object keys, not the client filename", async () => {
    const uploads = new UploadService(new ConfigService({ aws: { region: "eu-central-1", s3Bucket: "workflow-test", accessKeyId: "local", secretAccessKey: "local" } }), {} as any);
    jest.spyOn((uploads as any).s3Client, "send").mockResolvedValue({ ContentLength: 1000, ContentType: "video/webm" });
    await expect(uploads.validateSubmissionVideo("https://workflow-test.s3.eu-central-1.amazonaws.com/submissions/team/videos/demo.mp4", "team", 100, undefined, true)).rejects.toThrow("MP4");
    await expect(uploads.validateSubmissionVideo("https://external.example.test/demo.mp4", "team", 100, undefined, true)).rejects.toThrow("Upload an MP4");
  });
});
