import "reflect-metadata";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import * as path from "path";
import { HumanCriterionOverrides1797508800000 } from "@/database/migrations/1797508800000-HumanCriterionOverrides";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Stage, StageType, Submission, SubmissionStatus } from "@/database/entities/stage.entity";
import { Team, TeamMember } from "@/database/entities/team.entity";
import { Evaluation, EvaluationJob } from "@/database/entities/evaluation.entity";
import { EvaluationsService } from "@/modules/evaluations/evaluations.service";
import { WARMUP_RUBRIC } from "@/modules/evaluations/warmup-rubric";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { warmupEvaluationContext } from "@/common/services/warmup-evaluation";

const url = process.env.ACMP_TEST_DATABASE_URL;
(url ? describe : describe.skip)("Human criterion precedence and publication", () => {
  let db: DataSource, service: EvaluationsService, evaluation: Evaluation;
  beforeAll(async () => {
    const target = new URL(url!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(target.pathname) || !["localhost", "127.0.0.1"].includes(target.hostname)) throw new Error("Disposable local database required");
    db = await new DataSource({ type: "postgres", url, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await db.runMigrations();
    service = new EvaluationsService(db.getRepository(Evaluation), db.getRepository(EvaluationJob), db.getRepository(Submission), db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(Stage), {} as any, {} as any);
    const cohort = await db.getRepository(Cohort).save({ name: `Scoring regression ${randomUUID()}`, status: CohortStatus.ACTIVE });
    const stage = await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: "warmup", number: 4, name: "Warmup", type: StageType.MIXED, requiresAiEvaluation: true, isActive: true, deadline: new Date("2040-01-01") });
    const brief = await db.getRepository(Brief).save({ title: "Synthetic warmup brief", cohortId: cohort.id, status: BriefStatus.APPROVED,
      problemStatement: "Synthetic problem", description: "Synthetic evidence", expectedOutcomes: "A working app" });
    const team = await db.getRepository(Team).save({ name: randomUUID(), cohortId: cohort.id, briefId: brief.id, registeredAt: new Date("2026-12-17"), inviteCode: randomUUID().slice(0, 8) });
    const proposal = await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: "proposal", number: 3, name: "Proposal", isActive: true, deadline: new Date("2040-01-01") });
    await db.getRepository(Submission).save({ teamId: team.id, stageId: proposal.id, status: SubmissionStatus.APPROVED, submittedAt: new Date("2026-12-18T09:00Z"), content: { briefId: brief.id } });
    const submission = await db.getRepository(Submission).save({ teamId: team.id, stageId: stage.id, status: SubmissionStatus.SUBMITTED,
      submittedAt: new Date("2026-12-18T10:00Z"), content: { briefId: brief.id, deploymentUrl: "https://warmup.example.test/" }, githubUrl: "https://github.com/synthetic/warmup" });
    evaluation = await db.getRepository(Evaluation).save(db.getRepository(Evaluation).create({ teamId: team.id, stageId: stage.id, cohortId: cohort.id, aiOverallScore: 100, finalScore: 100, aiEvaluatedAt: new Date("2026-12-18T11:00Z"),
      warmupContext: warmupEvaluationContext(stage, await db.getRepository(Team).findOneByOrFail({ id: team.id }), submission),
      aiScores: WARMUP_RUBRIC.criteria.map(c => ({ criterionId: c.id, criterionName: c.name, score: 3, maxScore: 3, explanation: "Synthetic evidence", confidence: 1 })) }));
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  it("saves partial human scores, publishes the resolved result and returns the same breakdown to the team", async () => {
    await service.submitHumanScore(evaluation.id, { scores: [{ criterionId: "items", criterionName: "Item management", score: 0, maxScore: 3, comment: "Human verification" }] }, randomUUID());
    await service.publishEvaluations([evaluation.id]);
    const result = await service.getEvaluationForTeam(evaluation.teamId, evaluation.stageId) as any;
    expect(result.isPublished).toBe(true);
    expect(Number(result.finalScore)).toBe(80);
    expect(result.effectiveScores.find((s: any) => s.criterionId === "items")).toMatchObject({ score: 0, source: "human" });
    expect(result.effectiveScores.filter((s: any) => s.source === "ai")).toHaveLength(6);
    expect(result.aiScores.find((s: any) => s.criterionId === "items").score).toBe(3);
    // A later cohort configuration change must not reinterpret an existing result.
    await db.getRepository(Stage).update(evaluation.stageId, { evaluationCriteria: [{ id: "wrong", name: "New rubric", weight: 100, maxScore: 5 }], requirements: { warmupAcceptedConfigHashes: [evaluation.warmupContext!.configHash] } });
    const detail = await service.getEvaluation(evaluation.id) as any;
    expect(detail.scoringRubric).toHaveLength(7);
    expect(detail.effectiveScores.find((s: any) => s.criterionId === "items").score).toBe(0);
    await service.submitHumanScore(evaluation.id, { scores: [] }, randomUUID());
    await service.publishEvaluations([evaluation.id]);
    expect(Number((await service.getEvaluationForTeam(evaluation.teamId, evaluation.stageId))!.finalScore)).toBe(100);
  });
  it("retains a concurrent AI update while applying the human override to the latest evidence", async () => {
    const writer = db.createQueryRunner();
    await writer.connect();
    await writer.startTransaction();
    let review: Promise<Evaluation> | undefined;
    try {
      await writer.query("SELECT id FROM evaluations WHERE id=$1 FOR UPDATE", [evaluation.id]);
      review = service.submitHumanScore(evaluation.id, { scores: [{ criterionId: "deployment", criterionName: "HTTPS deployment", score: 0, maxScore: 3 }] }, randomUUID());
      const scores = evaluation.aiScores!.map(s => s.criterionId === "items" ? { ...s, score: 2 } : s);
      await writer.query("UPDATE evaluations SET ai_scores=$2, ai_overall_score=93.33 WHERE id=$1", [evaluation.id, JSON.stringify(scores)]);
      await writer.commitTransaction();
      expect(Number((await review).finalScore)).toBe(83.33);
      const saved = await db.getRepository(Evaluation).findOneByOrFail({ id: evaluation.id });
      expect(saved.aiScores!.find(s => s.criterionId === "items")!.score).toBe(2);
      expect(saved.humanScores!.find(s => s.criterionId === "deployment")!.score).toBe(0);
    } finally {
      if (writer.isTransactionActive) await writer.rollbackTransaction();
      await writer.release();
      await review?.catch(() => undefined);
    }
  });
});

(url ? describe : describe.skip)("Scoring policy migration", () => {
  let admin: DataSource, db: DataSource, database: string;
  beforeAll(async () => {
    const target = new URL(url!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(target.pathname) || !["localhost", "127.0.0.1"].includes(target.hostname)) throw new Error("Disposable local database required");
    target.pathname = "/postgres";
    admin = await new DataSource({ type: "postgres", url: target.toString() }).initialize();
    database = `acmp_regression_score_${randomUUID().replace(/-/g, "")}_test`;
    await admin.query(`CREATE DATABASE "${database}"`);
    target.pathname = "/" + database;
    db = await new DataSource({ type: "postgres", url: target.toString(), migrations: [HumanCriterionOverrides1797508800000] }).initialize();
    await db.query(`CREATE TABLE stages (id uuid PRIMARY KEY, workflow_key text, evaluation_criteria jsonb)`);
    await db.query(`CREATE TABLE evaluations (id uuid PRIMARY KEY,stage_id uuid,ai_scores jsonb,human_scores jsonb,
      ai_overall_score numeric,human_overall_score numeric,final_score numeric,ai_weight numeric,is_published boolean)`);
  });
  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
    if (admin?.isInitialized) { if (database) await admin.query(`DROP DATABASE "${database}"`); await admin.destroy(); }
  });
  it("upgrades published blended totals, preserves original evidence and audit history, and runs once", async () => {
    const stage = randomUUID(), reviewed = randomUUID(), untouched = randomUUID();
    await db.query(`INSERT INTO stages VALUES ($1,'warmup',NULL)`, [stage]);
    const scores = WARMUP_RUBRIC.criteria.map(c => ({ criterionId: c.id, criterionName: c.name, score: 3, maxScore: 3 }));
    await db.query(`INSERT INTO evaluations VALUES ($1,$2,$3,$4,100,80,88,0.4,true), ($5,$2,$3,NULL,100,NULL,100,0.4,true)`,
      [reviewed, stage, JSON.stringify(scores), JSON.stringify(scores.map(s => s.criterionId === "items" ? { ...s, score: 0 } : s)), untouched]);
    await db.runMigrations();
    const [record] = await db.query(`SELECT * FROM evaluations WHERE id=$1`, [reviewed]);
    expect(Number(record.final_score)).toBe(80);
    expect(record.is_published).toBe(true);
    expect(record.scoring_rubric).toHaveLength(7);
    expect(record.ai_scores).toEqual(scores);
    expect(Number((await db.query(`SELECT final_score FROM evaluations WHERE id=$1`, [untouched]))[0].final_score)).toBe(100);
    expect(Number((await db.query(`SELECT final_score FROM evaluation_score_policy_history WHERE evaluation_id=$1`, [reviewed]))[0].final_score)).toBe(88);
    expect(await db.runMigrations()).toEqual([]);
    await expect(db.undoLastMigration()).rejects.toThrow("must be preserved");
    expect(Number((await db.query(`SELECT final_score FROM evaluations WHERE id=$1`, [reviewed]))[0].final_score)).toBe(80);
  });
});
