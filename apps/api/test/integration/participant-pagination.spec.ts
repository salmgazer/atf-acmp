import "reflect-metadata";
import { randomUUID } from "crypto";
import * as path from "path";
import { DataSource } from "typeorm";
import { Participant, ParticipantPreference, ParticipantStatus } from "@/database/entities/participant.entity";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { ParticipantsService } from "@/modules/participants/participants.service";
import { ParticipantQueryDto } from "@/modules/participants/dto/participant.dto";

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("Participant pagination across shared import timestamps", () => {
  let admin: DataSource, db: DataSource, databaseName: string, service: ParticipantsService, cohort: Cohort;
  let expected: string[], groupA: string[];
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["localhost", "127.0.0.1", "postgres"].includes(url.hostname)) throw new Error("Disposable local regression database required");
    databaseName = `acmp_regression_page_${randomUUID().replace(/-/g, "").slice(0, 12)}_test`;
    url.pathname = "/postgres";
    admin = await new DataSource({ type: "postgres", url: url.toString() }).initialize();
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    url.pathname = `/${databaseName}`;
    db = await new DataSource({ type: "postgres", url: url.toString(), entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await db.runMigrations();
    service = new ParticipantsService(db.getRepository(Participant), db.getRepository(ParticipantPreference), db.getRepository(Cohort), {} as any, {} as any, {} as any, {} as any);
    cohort = await db.getRepository(Cohort).save({ name: "Pagination " + randomUUID(), status: CohortStatus.ACTIVE, groups: ["A", "B"] });
    const other = await db.getRepository(Cohort).save({ name: "Other " + randomUUID(), groups: ["A"] });
    const createdAt = new Date("2026-12-01T12:00:00.000Z");
    const rows = Array.from({ length: 1051 }, (_, i) => ({ id: randomUUID(), participantId: "pagination-" + randomUUID(), email: randomUUID() + "@example.test", firstName: "Export", lastName: "Learner " + i, country: "Ghana", cohortId: cohort.id, group: i < 501 ? "A" : "B", status: ParticipantStatus.IMPORTED, createdAt }));
    for (let i = 0; i < rows.length; i += 200) await db.getRepository(Participant).insert(rows.slice(i, i + 200));
    await db.getRepository(Participant).insert([{ ...rows[0], id: randomUUID(), participantId: randomUUID(), email: randomUUID() + "@example.test", cohortId: other.id }, { ...rows[0], id: randomUUID(), participantId: randomUUID(), email: randomUUID() + "@example.test", deletedAt: new Date() }]);
    expected = rows.map(row => row.id).sort().reverse();
    groupA = rows.filter(row => row.group === "A").map(row => row.id).sort().reverse();
  }, 120000);
  afterAll(async () => {
    if (db?.isInitialized) await db.destroy();
    if (admin?.isInitialized) { if (databaseName) await admin.query(`DROP DATABASE "${databaseName}"`); await admin.destroy(); }
  });
  async function pages(filters: Partial<ParticipantQueryDto>, expectedIds: string[]) {
    const ids: string[] = [];
    for (let page = 1; page <= Math.ceil(expectedIds.length / 500); page++) {
      const result = await service.findAll({ cohortId: cohort.id, page, limit: 500, ...filters });
      expect(result.total).toBe(expectedIds.length);
      expect(result.data.map(person => person.id)).toEqual(expectedIds.slice((page - 1) * 500, page * 500));
      ids.push(...result.data.map(person => person.id));
    }
    expect(ids).toEqual(expectedIds);
    expect(new Set(ids).size).toBe(expectedIds.length);
  }
  it("exports every participant exactly once when an import spans multiple pages", async () => { await pages({}, expected); });
  it("keeps searched pages disjoint with the same deterministic ordering", async () => { await pages({ search: "EXPORT" }, expected); });
  it.each([undefined, "export"])("preserves cohort, group and status filters with search %s", async search => { await pages({ search, group: "A", status: ParticipantStatus.IMPORTED }, groupA); });
});
