import "reflect-metadata";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import { EvaluationTelemetry1797465600000 } from "@/database/migrations/1797465600000-EvaluationTelemetry";
import { EvaluationTelemetryService } from "@/modules/evaluations/evaluation-telemetry.service";

const url = process.env.ACMP_TEST_DATABASE_URL;
(url ? describe : describe.skip)("Durable evaluation activity and spend", () => {
  let db: DataSource, admin: DataSource, database: string, telemetry: EvaluationTelemetryService;
  beforeAll(async () => {
    const target = new URL(url!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(target.pathname) || !["localhost", "127.0.0.1"].includes(target.hostname)) throw new Error("Disposable local database required");
    target.pathname = "/postgres";
    admin = await new DataSource({ type: "postgres", url: target.toString() }).initialize();
    database = `acmp_regression_telemetry_${randomUUID().replace(/-/g, "")}_test`;
    await admin.query(`CREATE DATABASE "${database}"`);
    target.pathname = "/" + database;
    db = await new DataSource({ type: "postgres", url: target.toString(), migrations: [EvaluationTelemetry1797465600000] }).initialize();
    await db.runMigrations();
    // Minimal pre-existing tables to exercise the additive upgrade and joins.
    await db.query("CREATE TABLE evaluations (id uuid PRIMARY KEY,team_id uuid,stage_id uuid,cohort_id uuid)");
    await db.query("CREATE TABLE evaluation_jobs (id uuid PRIMARY KEY,team_id uuid,stage_id uuid,created_at timestamptz DEFAULT now(),deleted_at timestamptz)");
    telemetry = new EvaluationTelemetryService(db);
  });
  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
    if (admin?.isInitialized) { if (database) await admin.query(`DROP DATABASE "${database}"`); await admin.destroy(); }
  });
  it("sums all attempts beyond a page, isolates cohorts/stages, and preserves unknown costs", async () => {
    const cohortId = randomUUID(), stageId = randomUUID(), teamId = randomUUID(), ids: string[] = [];
    for (let i = 0; i < 25; i++) {
      const job = { id: randomUUID(), cohortId, stageId, teamId }; ids.push(job.id);
      const observer = telemetry.observer(job);
      const call = await observer.start("gemini-3.6-flash", "Rubric scoring", 1);
      await observer.finish(call, { promptTokenCount: 1000, candidatesTokenCount: 200 }, true);
      // Replayed acknowledgements must not double-count usage.
      await observer.finish(call, { promptTokenCount: 2000, candidatesTokenCount: 400 }, true);
    }
    const other = telemetry.observer({ id: randomUUID(), cohortId: randomUUID(), stageId, teamId });
    await other.start("unknown-model", "Rubric scoring", 1);
    const pending = telemetry.observer({ id: ids[0], cohortId, stageId, teamId });
    await pending.start("gemini-3.6-flash", "Rubric scoring", 2);
    const total = await telemetry.spend(cohortId, stageId);
    expect(total).toMatchObject({ requests: 26, unpricedRequests: 1, inputTokens: 25000, outputTokens: 5000 });
    expect(total.estimatedUsd).toBeCloseTo(0.0375, 8);
    expect((await telemetry.forJobs(ids))[ids[0]]).toMatchObject({ requests: 2, unpricedRequests: 1 });
    expect((await telemetry.spend(cohortId, randomUUID())).estimatedUsd).toBeNull();
    const evaluationId = randomUUID();
    await db.query("INSERT INTO evaluations VALUES ($1,$2,$3,$4)", [evaluationId, teamId, stageId, cohortId]);
    expect((await telemetry.forEvaluations([evaluationId]))[evaluationId].requests).toBe(26);
    await db.query("INSERT INTO evaluation_jobs (id,team_id,stage_id) VALUES ($1,$2,$3)", [ids[0], teamId, stageId]);
    expect(await telemetry.latestJob(teamId, stageId)).toBe(ids[0]);
    await db.query("DELETE FROM evaluation_jobs");
    expect((await telemetry.spend(cohortId, stageId)).requests).toBe(26);
  });
  it("keeps event order and clearly represents legacy jobs", async () => {
    const id = randomUUID();
    expect(await telemetry.activity(id)).toEqual({ events: [], calls: [], spend: null });
    await telemetry.event(id, "readme", "README loaded");
    await telemetry.event(id, "source", "Source evidence loaded");
    expect((await telemetry.activity(id)).events.map((event: any) => event.message)).toEqual(["README loaded", "Source evidence loaded"]);
    expect(await db.runMigrations()).toEqual([]);
  });
});
