import "reflect-metadata";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import * as path from "path";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Stage, StageType, Submission, SubmissionStatus } from "@/database/entities/stage.entity";
import { Team, TeamMember } from "@/database/entities/team.entity";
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
    brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: "Synthetic test brief", description: "Synthetic evidence", problemStatement: "A test problem", expectedOutcomes: "Test result", status: BriefStatus.APPROVED, maxTeams: 100 });
  });
  async function fixture(stage = proposal) {
    const savedTeam = await db.getRepository(Team).save({ cohortId: stage.cohortId, name: randomUUID(), inviteCode: randomUUID().slice(0, 8), briefId: brief.id, briefAssignmentId: randomUUID(), registeredAt: new Date("2026-12-17") });
    const team = await db.getRepository(Team).findOneByOrFail({ id: savedTeam.id });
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
  it("publishes an AI-only proposal, shows it to the team and retains the separate approval decision", async () => {
    const { team, submission, evaluation } = await fixture();
    expect(await service.getEvaluationForTeam(team.id, proposal.id)).toBeNull();
    expect(await service.getPublicationReadiness({ cohortId: cohort.id, stageId: proposal.id })).toEqual({ ready: 1 });
    expect(await service.publishEvaluations([evaluation.id])).toBe(1);
    expect(await service.getEvaluationForTeam(team.id, proposal.id)).toMatchObject({ isPublished: true, finalScore: "80.00", humanScores: null });
    expect((await db.getRepository(Submission).findOneByOrFail({ id: submission.id })).status).toBe(SubmissionStatus.PENDING_APPROVAL);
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
    expect(await service.getEvaluationForTeam(team.id, stage.id)).toBeNull();
    expect(await service.publishEvaluations([evaluation.id])).toBe(1);
    expect((await service.getEvaluationForTeam(team.id, stage.id))?.humanFeedback).toBe("Staff correction");
    await service.submitHumanScore(evaluation.id, { scores: [] }, randomUUID());
    const restored = await db.getRepository(Evaluation).findOneByOrFail({ id: evaluation.id });
    expect(restored.isPublished).toBe(false); expect(Number(restored.finalScore)).toBe(80);
    expect(await service.publishEvaluations([evaluation.id])).toBe(1);
  });
  it("hides stale published proposals and blocks editing their scores", async () => {
    const { team, submission, evaluation } = await fixture();
    await service.publishEvaluations([evaluation.id]);
    await db.getRepository(Submission).increment({ id: submission.id }, "version", 1);
    expect(await service.getEvaluationForTeam(team.id, proposal.id)).toBeNull();
    await expect(service.submitHumanScore(evaluation.id, { scores: [] }, randomUUID())).rejects.toThrow("current submission");
  });
  it("serializes overlapping selected and whole-stage publishing and validates cohort scope", async () => {
    const { evaluation } = await fixture();
    const results = await Promise.all([service.publishEvaluations([evaluation.id]), service.publishStageEvaluations({ cohortId: cohort.id, stageId: proposal.id })]);
    expect(Number(results[0]) + (results[1] as { published: number }).published).toBe(1);
    await expect(service.publishStageEvaluations({ cohortId: randomUUID(), stageId: proposal.id })).rejects.toThrow("this cohort");
  });
});
