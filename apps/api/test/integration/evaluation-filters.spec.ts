import "reflect-metadata";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import * as path from "path";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Stage, StageType, Submission } from "@/database/entities/stage.entity";
import { Team, TeamMember } from "@/database/entities/team.entity";
import { Evaluation, EvaluationJob, EvaluationJobStatus } from "@/database/entities/evaluation.entity";
import { EvaluationsService } from "@/modules/evaluations/evaluations.service";

const url = process.env.ACMP_TEST_DATABASE_URL;
(url ? describe : describe.skip)("Evaluation table filtering and pagination", () => {
  let db: DataSource, service: EvaluationsService, cohortId: string, stageId: string, failedId: string;
  beforeAll(async () => {
    const target = new URL(url!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(target.pathname) || !["localhost", "127.0.0.1"].includes(target.hostname)) throw new Error("Disposable local database required");
    db = await new DataSource({ type: "postgres", url, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await db.runMigrations();
    service = new EvaluationsService(db.getRepository(Evaluation), db.getRepository(EvaluationJob), db.getRepository(Submission), db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(Stage), {} as any, {} as any,
      { forJobs: async () => ({}), forEvaluations: async () => ({}), latestJob: async () => null, activity: async () => ({ events: [], calls: [], spend: null }) } as any);
    const cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE }); cohortId = cohort.id;
    stageId = (await db.getRepository(Stage).save({ cohortId, workflowKey: "warmup", number: 4, name: "Warmup", type: StageType.MIXED, deadline: new Date("2040-01-01") })).id;
    for (let i = 1; i <= 32; i++) {
      const team = await db.getRepository(Team).save({ cohortId, name: i === 32 ? "Literal 100%_Ready" : `Filter Team ${String(i).padStart(2, "0")}`, inviteCode: randomUUID().slice(0, 8) });
      const status = Object.values(EvaluationJobStatus)[(i - 1) % 5];
      const job = await db.getRepository(EvaluationJob).save({ cohortId, stageId, teamId: team.id, status, createdAt: new Date("2026-12-18T12:00Z"),
        ...(status === EvaluationJobStatus.FAILED ? { error: "Provider failed: key=synthetic-secret", errorStack: "Error: provider failed\n at retry (/app/retry.js:12:2)" } : {}) });
      if (status === EvaluationJobStatus.FAILED) failedId = job.id;
      await db.getRepository(Evaluation).save({ cohortId, stageId, teamId: team.id, isPublished: i % 2 === 0, aiOverallScore: 80, finalScore: 80 });
    }
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  it("returns every job across pages exactly once, including identical creation timestamps", async () => {
    const pages = await Promise.all([1, 2, 3, 4].map(page => service.getJobs({ cohortId, stageId, page, limit: 10 })));
    expect(pages.map(p => p.data.length)).toEqual([10, 10, 10, 2]);
    expect(pages.every(p => p.total === 32)).toBe(true);
    expect(new Set(pages.flatMap(p => p.data.map(j => j.id))).size).toBe(32);
  });
  it.each(Object.values(EvaluationJobStatus))("combines %s status, case-insensitive team search and cohort filters", async status => {
    const result = await service.getJobs({ cohortId, stageId, status, search: "filter TEAM", limit: 5 });
    expect(result.total).toBeGreaterThan(0);
    expect(result.data.every(j => j.status === status && j.cohortId === cohortId)).toBe(true);
    expect(result.data.length).toBeLessThanOrEqual(5);
    expect((await service.getJobs({ cohortId: randomUUID(), search: "Filter Team" })).total).toBe(0);
  });
  it("treats wildcard characters as literal team-name text", async () => {
    const result = await service.getJobs({ cohortId, search: "100%_" });
    expect(result.total).toBe(1);
    expect(result.data[0].team.name).toBe("Literal 100%_Ready");
  });
  it("paginates evaluation results and combines publication state with team search", async () => {
    const result = await service.getEvaluations({ cohortId, isPublished: true, search: "Filter Team", page: 2, limit: 10 });
    expect(result.total).toBe(15);
    expect(result.data).toHaveLength(5);
    expect(result.data.every(e => e.isPublished)).toBe(true);
    expect((await service.getEvaluations({ cohortId, search: "100%_" })).total).toBe(1);
  });
  it("exposes failure details in staff activity with credentials redacted", async () => {
    const detail = await service.getActivity(failedId);
    expect(detail.job.error).toContain("[REDACTED]");
    expect(detail.job.error).not.toContain("synthetic-secret");
    expect(detail.job.errorStack).toContain("/app/retry.js:12:2");
    expect(detail.job.maxAttempts).toBe(3);
    expect((await service.getJobs({ cohortId, status: EvaluationJobStatus.FAILED })).data.every(j => !j.error?.includes("synthetic-secret"))).toBe(true);
  });
  it("loads the assigned brief for staff evaluation detail navigation without changing assignments", async () => {
    const evaluation = await db.getRepository(Evaluation).findOneByOrFail({ cohortId });
    const brief = await db.getRepository(Brief).save({ cohortId, title: "Synthetic community health brief", description: "Synthetic test evidence", problemStatement: "Synthetic problem", expectedOutcomes: "Synthetic outcomes", status: BriefStatus.APPROVED });
    await db.getRepository(Team).update(evaluation.teamId, { briefId: brief.id });
    const detail = await service.getEvaluation(evaluation.id);
    expect(detail.brief).toEqual({ id: brief.id, title: brief.title });
    expect((await db.getRepository(Team).findOneByOrFail({ id: evaluation.teamId })).briefId).toBe(brief.id);
  });
  it("counts only unresolved failures while retaining recovered attempts in explicit history", async () => {
    const cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    const stage = await db.getRepository(Stage).save({ cohortId: cohort.id, number: 4, name: "Recovery checks", deadline: new Date("2040-01-01") });
    const old = new Date("2026-12-18T10:00Z"), newer = new Date("2026-12-18T11:00Z");
    for (const status of ["completed", "pending", "failed", "cancelled"] as const) {
      const team = await db.getRepository(Team).save({ cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID() });
      await db.getRepository(EvaluationJob).save({ teamId: team.id, stageId: stage.id, cohortId: cohort.id, status: EvaluationJobStatus.FAILED, createdAt: old });
      if (status !== "failed") await db.getRepository(EvaluationJob).save({ teamId: team.id, stageId: stage.id, cohortId: cohort.id, status: status as EvaluationJobStatus, createdAt: newer });
    }
    const scope = { cohortId: cohort.id, stageId: stage.id, status: EvaluationJobStatus.FAILED };
    expect((await service.getJobs(scope)).total).toBe(1);
    expect((await service.getJobs({ ...scope, latestOnly: false })).total).toBe(4);
    expect((await service.getJobs({ ...scope, latestOnly: true })).total).toBe(1);
    expect((await service.getStageStats(cohort.id, stage.id)).failed).toBe(1);
    expect(await db.getRepository(EvaluationJob).countBy({ cohortId: cohort.id, status: EvaluationJobStatus.FAILED })).toBe(4);

    const team = await db.getRepository(Team).save({ cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID() });
    const [lowId, highId] = [randomUUID(), randomUUID()].sort();
    await db.getRepository(EvaluationJob).save([
      { id: lowId, teamId: team.id, stageId: stage.id, cohortId: cohort.id, status: EvaluationJobStatus.FAILED, createdAt: newer },
      { id: highId, teamId: team.id, stageId: stage.id, cohortId: cohort.id, status: EvaluationJobStatus.COMPLETED, createdAt: newer },
    ]);
    expect((await service.getJobs(scope)).total).toBe(1);
    await db.getRepository(EvaluationJob).softDelete(highId);
    expect((await service.getJobs(scope)).total).toBe(2);
  });
});
