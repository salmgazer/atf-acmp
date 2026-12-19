import "reflect-metadata";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import * as path from "path";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Stage } from "@/database/entities/stage.entity";
import { Team } from "@/database/entities/team.entity";
import { EvaluationTelemetryService } from "@/modules/evaluations/evaluation-telemetry.service";

const url = process.env.ACMP_TEST_DATABASE_URL;
(url ? describe : describe.skip)("Evaluation spend ledger breakdown", () => {
  let db: DataSource, service: EvaluationTelemetryService, cohortId: string, stageId: string, teamId: string;
  beforeAll(async () => {
    const target = new URL(url!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(target.pathname) || !["localhost", "127.0.0.1"].includes(target.hostname)) throw new Error("Disposable local database required");
    db = await new DataSource({ type: "postgres", url, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await db.runMigrations(); service = new EvaluationTelemetryService(db);
    cohortId = (await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE })).id;
    stageId = (await db.getRepository(Stage).save({ cohortId, number: 3, name: "Proposal", workflowKey: "proposal", deadline: new Date("2040-01-01") })).id;
    teamId = (await db.getRepository(Team).save({ cohortId, name: "Literal 100%_Ready", inviteCode: randomUUID() })).id;
    for (let i = 0; i < 28; i++) await db.query(`INSERT INTO evaluation_ai_calls(id,job_id,cohort_id,stage_id,team_id,model,purpose,attempt,status,estimated_usd,input_tokens,output_tokens,thinking_tokens,cached_tokens,started_at)
      VALUES($1,$2,$3,$4,$5,$6,'score',1,$7,$8,100,20,10,5,'2026-12-18T10:00Z')`, [randomUUID(), randomUUID(), cohortId, stageId, teamId, i % 2 ? "model-a" : "model-b", i === 27 ? "failed" : "received", i === 27 ? null : 0.01]);
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  it("matches the banner and includes failed unpriced attempts in totals and model/stage subtotals", async () => {
    const result = await service.breakdown({ cohortId });
    expect(result.summary).toEqual(await service.spend(cohortId));
    expect(result.summary).toMatchObject({ requests: 28, estimatedUsd: 0.27, unpricedRequests: 1, inputTokens: 2800, thinkingTokens: 280 });
    expect(result.stages).toEqual([expect.objectContaining({ id: stageId, requests: 28, estimatedUsd: 0.27 })]);
    expect(result.models.map(m => m.requests)).toEqual([14, 14]);
    expect(result.data[0]).toMatchObject({ teamName: "Literal 100%_Ready", teamAvailable: true, jobAvailable: false });
  });
  it("paginates tied timestamps without duplication and scopes status, stage and literal team search", async () => {
    const a = await service.breakdown({ cohortId, page: 1, limit: 20 }), b = await service.breakdown({ cohortId, page: 2, limit: 20 });
    expect(a.data).toHaveLength(20); expect(b.data).toHaveLength(8);
    expect(new Set([...a.data, ...b.data].map(c => c.id)).size).toBe(28);
    expect((await service.breakdown({ cohortId, status: "failed", search: "100%_" })).total).toBe(1);
    expect((await service.breakdown({ cohortId, stageId: randomUUID() })).total).toBe(0);
    expect((await service.breakdown({ cohortId: randomUUID() })).total).toBe(0);
    expect((await service.breakdown({ cohortId, search: "missing" })).data).toHaveLength(0);
  });
  it("retains historical costs after the job/team/stage disappear, without offering broken activity/team links", async () => {
    const historicalStage = randomUUID(), historicalTeam = randomUUID();
    await db.query(`INSERT INTO evaluation_ai_calls(id,job_id,cohort_id,stage_id,team_id,model,purpose,attempt,status,estimated_usd) VALUES($1,$2,$3,$4,$5,'old-model','score',1,'received',0.5)`, [randomUUID(), randomUUID(), cohortId, historicalStage, historicalTeam]);
    const result = await service.breakdown({ cohortId, stageId: historicalStage });
    expect(result.summary).toMatchObject({ requests: 1, estimatedUsd: 0.5 });
    expect(result.data[0]).toMatchObject({ teamName: "Removed team", stageName: "Removed stage", jobAvailable: false, teamAvailable: false });
    await db.getRepository(Team).softDelete(teamId);
    expect((await service.breakdown({ cohortId, stageId })).data[0].teamAvailable).toBe(false);
  });
});
