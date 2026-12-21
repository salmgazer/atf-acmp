import "reflect-metadata";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import * as path from "path";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Stage, StageType, Submission, SubmissionStatus, TeamStageTiming } from "@/database/entities/stage.entity";
import { Team, TeamMember } from "@/database/entities/team.entity";
import { Participant, ParticipantPreference, ParticipantStatus } from "@/database/entities/participant.entity";
import { participantEvaluationView, participantSubmissionView } from "@/common/services/evaluation-publication";
import { TeamWorkflowService } from "@/modules/team-workflow/team-workflow.service";
import { mentorAccessForTeam } from "@/common/services/mentor-access";
import { EvaluationPublishedResult1797864000000 } from "@/database/migrations/1797864000000-EvaluationPublishedResult";
import { AuditLog } from "@/database/entities/audit-log.entity";
import { Evaluation, EvaluationJob, EvaluationJobStatus } from "@/database/entities/evaluation.entity";
import { EvaluationsService } from "@/modules/evaluations/evaluations.service";
import { PROPOSAL_EVALUATION_RUBRIC, proposalEvaluationContext } from "@/modules/evaluations/proposal-evaluation";
import { WARMUP_RUBRIC } from "@/modules/evaluations/warmup-rubric";
import { warmupEvaluationContext } from "@/common/services/warmup-evaluation";

const url = process.env.ACMP_TEST_DATABASE_URL;
(url ? describe : describe.skip)("Stage publication and post-publication overrides", () => {
  let db: DataSource, service: EvaluationsService, cohort: Cohort, proposal: Stage, warmup: Stage, brief: Brief;
  beforeAll(async () => {
    const target = new URL(url!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(target.pathname) || !["localhost", "127.0.0.1"].includes(target.hostname)) throw new Error("Disposable local database required");
    db = await new DataSource({ type: "postgres", url, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await db.runMigrations();
    service = new EvaluationsService(db.getRepository(Evaluation), db.getRepository(EvaluationJob), db.getRepository(Submission), db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(Stage), {} as any, { sendToExternalUserIds: jest.fn() } as any);
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  beforeEach(async () => {
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    proposal = await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: "proposal", number: 3, name: "Proposal", type: StageType.MIXED, isActive: true, requiresAiEvaluation: true, deadline: new Date("2040-01-01") });
    warmup = await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: "warmup", number: 4, name: "Warmup", type: StageType.MIXED, isActive: true, requiresAiEvaluation: true, deadline: new Date("2040-01-01") });
    await db.getRepository(Cohort).update(cohort.id, { teamJoiningStageId: proposal.id });
    brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: "Synthetic test brief", description: "Synthetic evidence", problemCountry: "Ghana", problemStatement: "A test problem", expectedOutcomes: "Test result", status: BriefStatus.APPROVED, maxTeams: 100 });
  });
  async function fixture(stage = proposal) {
    const savedTeam = await db.getRepository(Team).save({ cohortId: stage.cohortId, name: randomUUID(), inviteCode: randomUUID().slice(0, 8), competitionCountry: "Ghana", briefId: brief.id, briefAssignmentId: randomUUID(), registeredAt: new Date("2026-12-17") });
    const team = await db.getRepository(Team).findOneByOrFail({ id: savedTeam.id });
    for (const i of [0, 1, 2]) {
      const participant = await db.getRepository(Participant).save({ participantId: randomUUID(), email: `${randomUUID()}@example.test`,
        firstName: "Synthetic", lastName: "Learner", cohortId: cohort.id, country: "Ghana", status: ParticipantStatus.ASSIGNED,
        fieldOfStudy: i === 1 ? "Medicine" : "Computer Science", onboardingComplete: true, mustChangePassword: false,
        learningHalfwayReached: true, learningFinishedAllLessons: true, learningCertificateIssued: true,
        learningCertificateId: randomUUID(), learningCertificateDate: "2026-11-01", developmentExperience: true, testingExperience: true, deploymentExperience: true });
      await db.getRepository(ParticipantPreference).save({ participantId: participant.id, matchingProfileCompletedAt: new Date(), preferredRole: i ? "sector_specialist" : "builder", buildDeployAbility: "confident", crossCountryWilling: false });
      await db.getRepository(TeamMember).save({ teamId: team.id, participantId: participant.id, role: i ? "member" as any : "lead" as any, status: "confirmed" as any });
    }
    const submission = await db.getRepository(Submission).save({ teamId: team.id, stageId: stage.id, status: stage.workflowKey === "proposal" ? SubmissionStatus.PENDING_APPROVAL : SubmissionStatus.SUBMITTED,
      content: { briefId: brief.id, deploymentUrl: "https://warmup.example.test/" }, githubUrl: "https://github.com/synthetic/warmup", submittedAt: new Date("2026-12-18T10:00Z") });
    if (stage.workflowKey === "warmup") await db.getRepository(Submission).save({ teamId: team.id, stageId: proposal.id,
      status: SubmissionStatus.APPROVED, content: { briefId: brief.id }, submittedAt: new Date("2026-12-18T09:00Z"), approvedAt: new Date("2026-12-18T09:30Z") });
    const rubric = stage.workflowKey === "proposal" ? PROPOSAL_EVALUATION_RUBRIC.criteria : WARMUP_RUBRIC.criteria;
    const evaluation = await db.getRepository(Evaluation).save({ teamId: team.id, stageId: stage.id, cohortId: stage.cohortId,
      proposalContext: stage.workflowKey === "proposal" ? proposalEvaluationContext(stage, team, submission) : undefined,
      warmupContext: stage.workflowKey === "warmup" ? warmupEvaluationContext(stage, team, submission) : undefined,
      aiScores: rubric.map(c => ({ criterionId: c.id, criterionName: c.name, score: c.maxScore * 0.8, maxScore: c.maxScore, confidence: 0.9, explanation: "Synthetic evidence" })),
      scoringRubric: rubric, aiOverallScore: 80, aiEvaluatedAt: new Date("2026-12-18T11:00Z"), isPublished: false });
    return { team, submission, evaluation };
  }
  it("publishes an AI-only proposal and releases its approval and scores together", async () => {
    const { team, submission, evaluation } = await fixture();
    expect(await service.getEvaluationForTeam(team.id, proposal.id)).toBeNull();
    expect(await service.getPublicationReadiness({ cohortId: cohort.id, stageId: proposal.id })).toEqual({ ready: 1 });
    expect(await service.publishEvaluations([evaluation.id])).toBe(1);
    expect(await service.getEvaluationForTeam(team.id, proposal.id)).toMatchObject({ isPublished: true, finalScore: 80, humanScores: null });
    expect((await db.getRepository(Submission).findOneByOrFail({ id: submission.id })).status).toBe(SubmissionStatus.APPROVED);
    expect(await service.publishEvaluations([evaluation.id])).toBe(0);
  });
  it("publishes all ready assessments beyond the table page, skipping incomplete, stale, active and already published work", async () => {
    for (let i = 0; i < 30; i++) await fixture();
    const invalid = await fixture(), stale = await fixture(), active = await fixture(), published = await fixture();
    const otherStage = await fixture(warmup);
    await db.getRepository(Evaluation).update(invalid.evaluation.id, { aiScores: invalid.evaluation.aiScores!.slice(1) });
    await db.getRepository(Submission).increment({ id: stale.submission.id }, "version", 1);
    await db.getRepository(EvaluationJob).save({ teamId: active.team.id, stageId: proposal.id, cohortId: cohort.id, status: EvaluationJobStatus.PROCESSING });
    await db.getRepository(Evaluation).update(published.evaluation.id, { isPublished: true, publishedAt: new Date("2026-12-18T12:00Z") });
    expect(await service.getPublicationReadiness({ cohortId: cohort.id, stageId: proposal.id })).toEqual({ ready: 30 });
    expect(await service.publishStageEvaluations({ cohortId: cohort.id, stageId: proposal.id })).toEqual({ published: 30 });
    expect(await db.getRepository(Evaluation).countBy({ cohortId: cohort.id, stageId: proposal.id, isPublished: true })).toBe(31);
    expect((await db.getRepository(Evaluation).findOneByOrFail({ id: otherStage.evaluation.id })).isPublished).toBe(false);
    for (const record of [invalid, stale, active]) expect((await db.getRepository(Evaluation).findOneByOrFail({ id: record.evaluation.id })).isPublished).toBe(false);
    expect(await service.publishStageEvaluations({ cohortId: cohort.id, stageId: proposal.id })).toEqual({ published: 0 });
  });
  it.each(["proposal", "warmup"])("saves %s overrides as a draft and releases them only on republication", async key => {
    const stage = key === "proposal" ? proposal : warmup;
    const { team, evaluation } = await fixture(stage);
    await service.publishEvaluations([evaluation.id]);
    const before = await db.getRepository(Evaluation).findOneByOrFail({ id: evaluation.id });
    const first = evaluation.aiScores![0];
    await service.submitHumanScore(evaluation.id, { scores: [{ criterionId: first.criterionId, criterionName: first.criterionName, score: 0, maxScore: first.maxScore }], feedback: "Staff correction" }, randomUUID());
    const corrected = await db.getRepository(Evaluation).findOneByOrFail({ id: evaluation.id });
    expect(corrected.isPublished).toBe(false); expect(corrected.publishedAt).toEqual(before.publishedAt);
    expect(Number(corrected.finalScore)).toBeLessThan(80); expect(corrected.aiScores).toEqual(before.aiScores);
    expect((await service.getEvaluationForTeam(team.id, stage.id))?.finalScore).toBe(80);
    expect(await service.publishEvaluations([evaluation.id])).toBe(1);
    expect((await service.getEvaluationForTeam(team.id, stage.id))?.humanFeedback).toBe("Staff correction");
    await service.submitHumanScore(evaluation.id, { scores: [] }, randomUUID());
    const restored = await db.getRepository(Evaluation).findOneByOrFail({ id: evaluation.id });
    expect(restored.isPublished).toBe(false); expect(Number(restored.finalScore)).toBe(80);
    expect(await service.publishEvaluations([evaluation.id])).toBe(1);
  });
  it("keeps every participant read private until publication and preserves the released copy during editing", async () => {
    const { team, submission, evaluation } = await fixture();
    await db.getRepository(Submission).update(submission.id, { score: 80, evaluationNotes: "PRIVATE DRAFT", feedback: { proposalDecisionSource: "ai", comments: "PRIVATE DRAFT" } });
    const stored = await db.getRepository(Submission).findOneByOrFail({ id: submission.id });
    expect(await participantSubmissionView(db.manager, stored)).toMatchObject({ score: null, feedback: null, evaluationNotes: null, status: "pending_approval" });
    const workflow = new TeamWorkflowService(db.getRepository(Team), {} as any, {} as any);
    const member = await db.getRepository(TeamMember).findOneByOrFail({ teamId: team.id });
    const privateProgress = await workflow.progressForParticipant(member.participantId);
    expect(JSON.stringify(privateProgress)).not.toContain("PRIVATE DRAFT");
    expect(privateProgress.proposal).toMatchObject({ score: null, evaluationNotes: null });
    expect(await mentorAccessForTeam(db.manager, team.id)).toMatchObject({ unlocked: false });
    await service.publishEvaluations([evaluation.id]);
    expect(await mentorAccessForTeam(db.manager, team.id)).toMatchObject({ unlocked: true });
    const released = await service.getEvaluationForTeam(team.id, proposal.id);
    const dto = participantEvaluationView(released!);
    expect(dto).toMatchObject({ overallScore: 80, criteria: expect.any(Array) });
    expect(JSON.stringify(dto)).not.toMatch(/aiScores|aiFeedback|humanScores|provider|"source"/);
    await service.submitHumanScore(evaluation.id, { scores: [{ criterionId: "problem", criterionName: "Understanding of the problem", score: 0, maxScore: 5 }], feedback: "UNPUBLISHED CORRECTION" }, randomUUID());
    expect(JSON.stringify(await participantSubmissionView(db.manager, await db.getRepository(Submission).findOneByOrFail({ id: submission.id })))).not.toContain("UNPUBLISHED CORRECTION");
    expect((await service.getEvaluationForTeam(team.id, proposal.id))?.finalScore).toBe(80);
    expect(await mentorAccessForTeam(db.manager, team.id)).toMatchObject({ unlocked: true });
    await service.publishEvaluations([evaluation.id]);
    expect(await mentorAccessForTeam(db.manager, team.id)).toMatchObject({ unlocked: false });
    expect(await participantSubmissionView(db.manager, await db.getRepository(Submission).findOneByOrFail({ id: submission.id }))).toMatchObject({ status: "rejected", evaluationNotes: "UNPUBLISHED CORRECTION" });
    await service.unpublishEvaluations([evaluation.id]);
    expect(await service.getEvaluationForTeam(team.id, proposal.id)).toBeNull();
    expect(await participantSubmissionView(db.manager, await db.getRepository(Submission).findOneByOrFail({ id: submission.id }))).toMatchObject({ status: "pending_approval", evaluationNotes: null });
  });

  it("hides stale published proposals and blocks editing their scores", async () => {
    const { team, submission, evaluation } = await fixture();
    await service.publishEvaluations([evaluation.id]);
    await db.getRepository(Submission).increment({ id: submission.id }, "version", 1);
    expect(await service.getEvaluationForTeam(team.id, proposal.id)).toBeNull();
    await expect(service.submitHumanScore(evaluation.id, { scores: [] }, randomUUID())).rejects.toThrow("current submission");
  });
  it("migrates published history and withdraws premature private decisions exactly once", async () => {
    const released = await fixture(), privateDraft = await fixture();
    await db.getRepository(Submission).update(released.submission.id, { status: SubmissionStatus.APPROVED, approvedAt: new Date(), score: 80 });
    await db.getRepository(Evaluation).update(released.evaluation.id, { isPublished: true, publishedAt: new Date(), finalScore: 80 });
    await db.getRepository(Submission).update(privateDraft.submission.id, { status: SubmissionStatus.REJECTED, rejectedAt: new Date(), score: 60,
      feedback: { proposalDecisionSource: "ai" }, rejectionReason: "PRIVATE legacy assessment" });
    const build = await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: "build", number: 6, name: "Build", type: StageType.MIXED, deadline: new Date("2040-01-01") });
    const clock = await db.getRepository(TeamStageTiming).save({ teamId: privateDraft.team.id, stageId: build.id, contextBriefId: brief.id, startedAt: new Date(), dueAt: new Date() });
    const migration = new EvaluationPublishedResult1797864000000();
    const run = () => db.transaction(manager => migration.up({ manager, query: manager.query.bind(manager) } as any));
    await run();
    expect(await service.getEvaluationForTeam(released.team.id, proposal.id)).toMatchObject({ finalScore: 80 });
    expect(await db.getRepository(Submission).findOneByOrFail({ id: privateDraft.submission.id })).toMatchObject({ status: "pending_approval", score: null, feedback: null, rejectionReason: null });
    expect(await service.getEvaluationForTeam(privateDraft.team.id, proposal.id)).toBeNull();
    expect(await db.getRepository(TeamStageTiming).findOneByOrFail({ id: clock.id })).toMatchObject({ startedAt: null, dueAt: null });
    const audit = { entityId: privateDraft.submission.id, description: "Withdrew unpublished proposal decision" };
    expect(await db.getRepository(AuditLog).countBy(audit)).toBe(1);
    await run();
    expect(await db.getRepository(AuditLog).countBy(audit)).toBe(1);
    expect((await db.getRepository(Evaluation).findOneByOrFail({ id: privateDraft.evaluation.id })).aiScores).toEqual(privateDraft.evaluation.aiScores);
  });
  it("serializes overlapping selected and whole-stage publishing and validates cohort scope", async () => {
    const { evaluation } = await fixture();
    const results = await Promise.all([service.publishEvaluations([evaluation.id]), service.publishStageEvaluations({ cohortId: cohort.id, stageId: proposal.id })]);
    expect(Number(results[0]) + (results[1] as { published: number }).published).toBe(1);
    await expect(service.publishStageEvaluations({ cohortId: randomUUID(), stageId: proposal.id })).rejects.toThrow("this cohort");
  });
});
