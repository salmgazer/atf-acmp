import "reflect-metadata";
import { randomUUID } from "crypto";
import * as path from "path";
import { DataSource } from "typeorm";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { Brief, BriefStatus, BriefRevision } from "@/database/entities/brief.entity";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Vertical } from "@/database/entities/vertical.entity";
import { Team, TeamStatus } from "@/database/entities/team.entity";
import { BriefsService } from "@/modules/briefs/briefs.service";
import { UpdateBriefClassificationDto } from "@/modules/briefs/dto/brief-classification.dto";

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("Approved partner brief classification corrections", () => {
  let db: DataSource, admin: DataSource, databaseName: string, service: BriefsService;
  let cohort: Cohort, vertical: Vertical, brief: Brief;
  const actor = { id: randomUUID(), firstName: "Synthetic", lastName: "Country lead" };
  const cache = { del: jest.fn(async () => undefined), buildKey: (...parts: string[]) => parts.join(":") };
  const edit = (changes: Partial<UpdateBriefClassificationDto> = {}, id = brief.id) => service.updateClassification(id, { verticalId: vertical.id, expectedVersion: brief.currentVersion, ...changes }, actor);
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["localhost", "127.0.0.1", "postgres"].includes(url.hostname)) throw new Error("Disposable local regression database required");
    databaseName = `acmp_regression_classification_${randomUUID().replace(/-/g, "").slice(0, 12)}_test`;
    url.pathname = "/postgres";
    admin = await new DataSource({ type: "postgres", url: url.toString() }).initialize();
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    url.pathname = `/${databaseName}`;
    db = await new DataSource({ type: "postgres", url: url.toString(), entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await db.runMigrations();
    service = Object.assign(Object.create(BriefsService.prototype), { briefRepository: db.getRepository(Brief), revisionRepository: db.getRepository(BriefRevision), verticalRepository: db.getRepository(Vertical), cacheService: cache });
  }, 120000);
  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
    if (admin?.isInitialized) { if (databaseName) await admin.query(`DROP DATABASE "${databaseName}"`); await admin.destroy(); }
  });
  beforeEach(async () => {
    cache.del.mockClear();
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    vertical = await db.getRepository(Vertical).save({ cohortId: cohort.id, name: "Education", briefCap: 10 });
    brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: "Legacy imported partner brief", description: "Existing description", problemStatement: "", expectedOutcomes: "", status: BriefStatus.APPROVED, approvedAt: new Date("2026-12-01T12:00:00Z"), reviewedBy: actor.id, reviewFeedback: "Approved", tags: ["existing"] });
  });

  it("corrects legacy briefs without requiring unrelated fields or changing approval and assignments", async () => {
    const team = await db.getRepository(Team).save({ cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID(), briefId: brief.id, status: TeamStatus.EVALUATED });
    const beforeTeam = await db.getRepository(Team).findOneByOrFail({ id: team.id });
    const updated = await edit({ tags: [" Learning ", "Learning", ""], comment: "Mapped the imported sector" });
    expect(updated).toMatchObject({ verticalId: vertical.id, vertical: { name: "Education" }, tags: ["Learning"], status: "approved", currentVersion: 2, reviewedBy: actor.id, reviewFeedback: "Approved", problemStatement: "", expectedOutcomes: "" });
    expect(updated.approvedAt).toEqual(brief.approvedAt);
    expect(await db.getRepository(Team).findOneByOrFail({ id: team.id })).toEqual(beforeTeam);
    const revision = await db.getRepository(BriefRevision).findOneByOrFail({ briefId: brief.id });
    expect(revision).toMatchObject({ actorId: actor.id, actorName: "Synthetic Country lead", actorType: "staff", version: 2, previousData: { verticalId: null, tags: ["existing"] }, newData: { verticalId: vertical.id, tags: ["Learning"] }, comment: "Mapped the imported sector" });
    expect((await db.getRepository(Vertical).findOneByOrFail({ id: vertical.id })).briefCount).toBe(1);
    expect(cache.del).toHaveBeenCalledWith(expect.stringContaining(cohort.id));
  });

  it("recounts both verticals during a move, preserving tags when omitted", async () => {
    const old = await db.getRepository(Vertical).save({ cohortId: cohort.id, name: "Old", briefCount: 99 });
    await db.getRepository(Brief).update(brief.id, { verticalId: old.id });
    const updated = await edit();
    expect(updated.tags).toEqual(["existing"]);
    expect((await db.getRepository(Vertical).findOneByOrFail({ id: old.id })).briefCount).toBe(0);
    expect((await db.getRepository(Vertical).findOneByOrFail({ id: vertical.id })).briefCount).toBe(1);
  });

  it.each(["other-cohort", "inactive", "deleted"])("rejects a %s vertical atomically", async kind => {
    const other = await db.getRepository(Cohort).save({ name: randomUUID() });
    await db.getRepository(Vertical).update(vertical.id, kind === "other-cohort" ? { cohortId: other.id } : kind === "inactive" ? { isActive: false } : { deletedAt: new Date() });
    await expect(edit()).rejects.toThrow("active vertical");
    expect((await db.getRepository(Brief).findOneByOrFail({ id: brief.id })).currentVersion).toBe(1);
    expect(await db.getRepository(BriefRevision).countBy({ briefId: brief.id })).toBe(0);
    expect(cache.del).not.toHaveBeenCalled();
  });

  it.each([BriefStatus.DRAFT, BriefStatus.REVISION_REQUESTED, BriefStatus.REJECTED, BriefStatus.SUBMITTED])("does not bypass the %s review workflow", async status => {
    await db.getRepository(Brief).update(brief.id, { status });
    await expect(edit()).rejects.toThrow("approved partner briefs only");
  });

  it("excludes team-owned briefs even when an origin record is inconsistent", async () => {
    const team = await db.getRepository(Team).save({ cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID() });
    await db.getRepository(Brief).update(brief.id, { source: "team", submittedByTeamId: team.id });
    await expect(edit()).rejects.toThrow("approved partner briefs only");
    await db.getRepository(Brief).update(brief.id, { source: "partner" });
    await expect(edit()).rejects.toThrow("approved partner briefs only");
  });

  it("rejects stale saves and keeps the winning version and revision", async () => {
    await edit({ tags: ["winner"] });
    await expect(edit({ tags: ["stale"] })).rejects.toThrow("Refresh the page");
    expect((await db.getRepository(Brief).findOneByOrFail({ id: brief.id })).tags).toEqual(["winner"]);
    expect(await db.getRepository(BriefRevision).countBy({ briefId: brief.id })).toBe(1);
  });

  it("rejects missing briefs and simultaneous saves of the same version", async () => {
    await expect(edit({}, randomUUID())).rejects.toThrow("Brief not found");
    const results = await Promise.allSettled([edit({ tags: ["first edit"] }), edit({ tags: ["second edit"] })]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(1);
    expect((await db.getRepository(Brief).findOneByOrFail({ id: brief.id })).currentVersion).toBe(2);
    expect(await db.getRepository(BriefRevision).countBy({ briefId: brief.id })).toBe(1);
  });

  it("uses real capacity, excludes drafts/deleted briefs and permits tag changes in the current full vertical", async () => {
    await db.getRepository(Vertical).update(vertical.id, { briefCap: 1, briefCount: 99 });
    await db.getRepository(Brief).save({ ...brief, id: randomUUID(), verticalId: vertical.id, status: BriefStatus.DRAFT });
    await db.getRepository(Brief).save({ ...brief, id: randomUUID(), verticalId: vertical.id, deletedAt: new Date() });
    brief = await edit();
    const updated = await edit({ tags: ["school"] });
    expect(updated.tags).toEqual(["school"]);
    const second = await db.getRepository(Brief).save({ ...brief, id: randomUUID(), vertical: undefined, verticalId: null as any, revisions: undefined, cohort: undefined, organization: undefined });
    await expect(edit({ expectedVersion: second.currentVersion }, second.id)).rejects.toThrow("brief capacity");
  });

  it("serializes competing corrections against the last vertical slot", async () => {
    await db.getRepository(Vertical).update(vertical.id, { briefCap: 1 });
    const second = await db.getRepository(Brief).save({ ...brief, id: randomUUID() });
    const results = await Promise.allSettled([edit(), edit({}, second.id)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(await db.getRepository(Brief).countBy({ cohortId: cohort.id, verticalId: vertical.id })).toBe(1);
    expect((await db.getRepository(Vertical).findOneByOrFail({ id: vertical.id })).briefCount).toBe(1);
  });

  it("does not create a new version for an unchanged classification", async () => {
    brief = await edit();
    await edit();
    expect((await db.getRepository(Brief).findOneByOrFail({ id: brief.id })).currentVersion).toBe(2);
    expect(await db.getRepository(BriefRevision).countBy({ briefId: brief.id })).toBe(1);
  });

  it("rejects unrelated fields, invalid versions and malformed tags", async () => {
    for (const payload of [{ verticalId: "bad", expectedVersion: 1 }, { verticalId: vertical.id, expectedVersion: 0 }, { verticalId: vertical.id, expectedVersion: 1, tags: [7] }, { verticalId: vertical.id, expectedVersion: 1, tags: null }, { verticalId: vertical.id, expectedVersion: 1, status: "draft" }, { verticalId: vertical.id, expectedVersion: 1, tags: Array(41).fill("tag") }]) {
      expect((await validate(plainToInstance(UpdateBriefClassificationDto, payload), { whitelist: true, forbidNonWhitelisted: true })).length).toBeGreaterThan(0);
    }
  });
});
