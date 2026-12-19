import "reflect-metadata";
import { createHash, randomUUID } from "crypto";
import { readFileSync } from "fs";
import * as path from "path";
import { AddressInfo } from "net";
import { Controller, Get, Post, Req, INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Reflector } from "@nestjs/core";
import { DataSource } from "typeorm";
import { Role } from "@/database/entities/user.entity";
import { Roles } from "@/common/decorators/roles.decorator";
import { RolesGuard } from "@/auth/guards/roles.guard";
import { ResourceAccessGuard } from "@/common/guards/resource-access.guard";
import { BriefUndertakingGuard } from "@/common/guards/brief-undertaking.guard";
import { participantBriefUndertaking } from "@/common/services/brief-undertaking";
import { Participant, ParticipantStatus } from "@/database/entities/participant.entity";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Team, TeamMember, TeamMemberStatus, TeamRole, TeamStatus } from "@/database/entities/team.entity";
import { BriefUndertakingAcceptance } from "@/database/entities/brief-undertaking-acceptance.entity";
import { AuditLog } from "@/database/entities/audit-log.entity";
import { BriefUndertakingService } from "@/modules/team-workflow/brief-undertaking.service";
import { ParticipantBriefUndertakingController, AdminBriefUndertakingController } from "@/modules/team-workflow/brief-undertaking.controller";
import { GlobalExceptionFilter } from "@/common/filters/http-exception.filter";
import { SafeContentInterceptor } from "@/common/interceptors/safe-content.interceptor";
import { UploadService } from "@/common/services/upload.service";
import { PARTICIPANT_UNDERTAKING_VERSION, PARTICIPANT_UNDERTAKING_SHA256 } from "@acmp/shared";

let db: DataSource;
let writes = 0;
@Controller("undertaking-work") @Roles(Role.PARTICIPANT)
class WorkProbe { @Get() read() { return { accessible: true }; } @Post() write() { writes++; return {}; } }
@Controller("participants")
class AccountProbe { @Get("me") async me(@Req() req: any) { return { id: req.user.id, briefUndertaking: await participantBriefUndertaking(db.manager, req.user.id) }; } }

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("Personal brief undertaking with assignment-scoped immutable consent", () => {
  let admin: DataSource, databaseName: string, app: INestApplication, base: string, service: BriefUndertakingService;
  let cohort: Cohort, people: Participant[], briefs: Brief[], team: Team;
  const actors = new Map<string, any>();
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["localhost", "127.0.0.1", "postgres"].includes(url.hostname)) throw new Error("Disposable local regression database required");
    databaseName = `acmp_regression_consent_${randomUUID().replace(/-/g, "").slice(0,12)}_test`;
    url.pathname = "/postgres"; admin = await new DataSource({ type: "postgres", url: url.toString() }).initialize();
    await admin.query(`CREATE DATABASE "${databaseName}"`); url.pathname = `/${databaseName}`;
    const entities = [path.join(__dirname, "../../src/database/entities/*.entity.ts")];
    const migrations = [path.join(__dirname, "../../src/database/migrations/*.ts")];
    db = await new DataSource({ type: "postgres", url: url.toString(), entities, migrations }).initialize();
    // Simulate an existing production assignment before the additive migration.
    const allMigrations = db.migrations;
    // Later data repairs depend on the assignment column; replay in real migration order.
    db.migrations = allMigrations.filter(item => Number(item.constructor.name.slice(-13)) < 1796731200000); await db.runMigrations();
    const oldCohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    const oldBrief = await db.getRepository(Brief).save({ cohortId: oldCohort.id, title: "Existing brief", status: BriefStatus.APPROVED, description: "Description", problemStatement: "Problem", expectedOutcomes: "Outcomes" });
    const oldTeamId = randomUUID();
    await db.query("INSERT INTO teams(id,name,cohort_id,brief_id,invite_code,metadata) VALUES($1,'Existing later-stage team',$2,$3,$4,$5)", [oldTeamId, oldCohort.id, oldBrief.id, randomUUID(), { preserved: true }]);
    db.migrations = allMigrations; await db.runMigrations();
    const old = await db.getRepository(Team).findOneByOrFail({ id: oldTeamId });
    expect(old.briefAssignmentId).toMatch(/^[a-f0-9-]{36}$/); expect(old.briefId).toBe(oldBrief.id); expect(old.metadata).toEqual({ preserved: true });
    expect(await db.getRepository(BriefUndertakingAcceptance).count()).toBe(0);
    const module = await Test.createTestingModule({ controllers: [WorkProbe, AccountProbe, ParticipantBriefUndertakingController, AdminBriefUndertakingController], providers: [BriefUndertakingService, { provide: DataSource, useValue: db }] }).compile();
    service = module.get(BriefUndertakingService); app = module.createNestApplication({ logger: false });
    app.use((req: any, _res: any, next: () => void) => { req.user = actors.get(req.headers.authorization); next(); });
    const reflector = new Reflector();
    app.useGlobalFilters(new GlobalExceptionFilter());
    app.useGlobalGuards(new RolesGuard(reflector), new ResourceAccessGuard(reflector, db), new BriefUndertakingGuard(db, reflector));
    app.useGlobalInterceptors(new SafeContentInterceptor({ signResponseUrls: async (value: unknown) => value } as UploadService, reflector));
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, transformOptions: { enableImplicitConversion: true } }));
    await app.listen(0, "127.0.0.1"); base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  }, 120000);
  afterAll(async () => { await app?.close(); if (db?.isInitialized) await db.destroy(); if (admin?.isInitialized) { if (databaseName) await admin.query(`DROP DATABASE "${databaseName}"`); await admin.destroy(); } });
  beforeEach(async () => {
    writes = 0; actors.clear();
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    people = await db.getRepository(Participant).save([0,1,2].map(i => ({ cohortId: cohort.id, participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: `Participant ${i}`, country: "Ghana", status: ParticipantStatus.ACTIVE })));
    briefs = await db.getRepository(Brief).save([0,1].map(i => ({ cohortId: cohort.id, title: `Assigned brief ${i}`, description: "Description", problemStatement: "Problem", expectedOutcomes: "Outcomes", status: BriefStatus.APPROVED })));
    const saved = await db.getRepository(Team).save({ cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID(), briefId: briefs[0].id, status: TeamStatus.EVALUATED });
    team = await db.getRepository(Team).findOneByOrFail({ id: saved.id });
    await db.getRepository(TeamMember).save(people.map((p,i) => ({ teamId: team.id, participantId: p.id, role: i ? TeamRole.MEMBER : TeamRole.LEAD, status: i === 2 ? TeamMemberStatus.PENDING : TeamMemberStatus.CONFIRMED })));
    people.forEach((p,i) => actors.set(`p${i}`, { id: p.id, role: Role.PARTICIPANT, email: p.email, cohortId: cohort.id }));
    actors.set("staff", { id: randomUUID(), role: Role.PROGRAM_MANAGER }); actors.set("preview", { ...actors.get("p0"), impersonation: { viewId: randomUUID() } });
  });
  const body = () => ({ assignmentId: team.briefAssignmentId, briefId: team.briefId, documentVersion: PARTICIPANT_UNDERTAKING_VERSION, documentSha256: PARTICIPANT_UNDERTAKING_SHA256, ageConfirmed: true, informationConfirmed: true, termsAccepted: true });
  const request = (route: string, token = "p0", method = "GET", payload?: unknown) => fetch(base + route, { method, headers: { authorization: token, "Content-Type": "application/json" }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
  const accept = (token = "p0", payload: unknown = body()) => request("/brief-undertakings/me", token, "POST", payload);

  it("keeps migration and entity metadata aligned", async () => { expect((await db.driver.createSchemaBuilder().log()).upQueries.map(query => query.query)).toEqual([]); });
  it("preserves the exact original PDF and exposes personal pending status to later-stage teams", async () => {
    expect(createHash("sha256").update(readFileSync(path.join(__dirname, "../../../web/public/documents/participant-data-undertaking-2026-12-08.pdf"))).digest("hex")).toBe(PARTICIPANT_UNDERTAKING_SHA256);
    const me = await request("/participants/me"); expect(me.status).toBe(200); expect((await me.json()).briefUndertaking).toMatchObject({ required: true, assignment: { id: team.briefAssignmentId, briefId: team.briefId }, acceptedAt: null });
    const blocked = await request("/undertaking-work"); expect(blocked.status).toBe(403); expect((await blocked.json()).code).toBe("BRIEF_UNDERTAKING_REQUIRED"); expect((await request("/undertaking-work", "p0", "POST", {})).status).toBe(403); expect(writes).toBe(0);
  });
  it("records each participant independently with immutable identity, document and server time", async () => {
    const res = await accept(); expect(res.status).toBe(201); const status = await res.json(); expect(status.required).toBe(false); expect(Date.parse(status.acceptedAt)).toBeGreaterThan(Date.now()-60000);
    const record = await db.getRepository(BriefUndertakingAcceptance).findOneByOrFail({ participantId: people[0].id });
    expect(record.participantName).toBe("Synthetic Participant 0"); expect(record.documentSha256).toBe(PARTICIPANT_UNDERTAKING_SHA256); expect(record.assignmentId).toBe(team.briefAssignmentId);
    expect(await db.getRepository(AuditLog).countBy({ entityId: record.id })).toBe(1);
    expect((await request("/undertaking-work")).status).toBe(200); expect((await request("/undertaking-work", "p1")).status).toBe(403);
    for (const sql of ["UPDATE brief_undertaking_acceptances SET participant_name='Altered' WHERE id=$1", "DELETE FROM brief_undertaking_acceptances WHERE id=$1"]) await expect(db.query(sql, [record.id])).rejects.toThrow("permanent audit records");
    const staff = await request(`/admin/brief-undertakings/teams/${team.id}`, "staff"); expect(staff.status).toBe(200); const result = await staff.json(); expect(result.members).toHaveLength(2); expect(result.members.filter((m: any) => m.acceptedAt)).toHaveLength(1); expect(JSON.stringify(result)).not.toContain("ipAddress");
  });
  it("makes retries and concurrent double-clicks idempotent", async () => {
    const replies = await Promise.all([accept(), accept(), accept()]); expect(replies.map(r => r.status)).toEqual([201,201,201]);
    expect(await db.getRepository(BriefUndertakingAcceptance).countBy({ participantId: people[0].id })).toBe(1);
  });
  it("requires fresh acceptance after replacements, including returning to a previously accepted brief", async () => {
    await accept(); const original = team.briefAssignmentId;
    await db.getRepository(Team).update(team.id, { briefId: briefs[1].id });
    expect((await accept()).status).toBe(409);
    let status = await service.status(people[0].id); expect(status.required).toBe(true); expect(status.assignment!.id).not.toBe(original);
    await db.getRepository(Team).update(team.id, { briefId: briefs[0].id }); status = await service.status(people[0].id); expect(status.required).toBe(true); expect(status.assignment!.id).not.toBe(original);
    expect(await db.getRepository(BriefUndertakingAcceptance).countBy({ participantId: people[0].id })).toBe(1);
    expect((await service.teamStatus(team.id)).history).toHaveLength(1);
  });
  it("preserves acceptance for same-brief saves and rotates it on unassign/reassign", async () => {
    await accept(); await db.getRepository(Team).update(team.id, { briefId: briefs[0].id, name: "Renamed " + randomUUID(), briefAssignmentId: randomUUID() });
    expect((await service.status(people[0].id)).required).toBe(false);
    await db.query("UPDATE teams SET brief_id=NULL WHERE id=$1", [team.id]);
    expect(await service.status(people[0].id)).toMatchObject({ required: false, assignment: null }); expect((await request("/undertaking-work")).status).toBe(200);
    await db.getRepository(Team).update(team.id, { briefId: briefs[0].id }); expect((await service.status(people[0].id)).required).toBe(true);
  });
  it.each(["ageConfirmed", "informationConfirmed", "termsAccepted"])("rejects missing, false and false-like %s even with implicit conversion", async key => {
    for (const value of [undefined, false, "false", 0, "anything"]) { const payload: any = { ...body(), [key]: value }; expect((await accept("p0", payload)).status).toBe(400); }
    expect(await db.getRepository(BriefUndertakingAcceptance).countBy({ participantId: people[0].id })).toBe(0);
  });
  it("rejects stale documents, forged identity, staff acceptance and impersonation", async () => {
    expect((await accept("p0", { ...body(), documentVersion: "old" })).status).toBe(400);
    expect((await accept("p0", { ...body(), participantId: people[1].id, acceptedAt: "2020-01-01" })).status).toBe(400);
    expect((await accept("staff")).status).toBe(403); expect((await accept("preview")).status).toBe(403);
    expect((await request("/undertaking-work", "preview")).status).toBe(200);
    expect((await request(`/admin/brief-undertakings/teams/${team.id}`)).status).toBe(403);
  });
  it("does not require or permit acceptance for pending membership, removed membership or an unassigned team", async () => {
    expect((await service.status(people[2].id)).required).toBe(false); expect((await accept("p2")).status).toBe(403);
    await db.getRepository(TeamMember).softDelete({ participantId: people[0].id }); expect((await service.status(people[0].id)).required).toBe(false); expect((await accept()).status).toBe(403);
    await db.query("UPDATE teams SET brief_id=NULL WHERE id=$1", [team.id]); expect((await service.status(people[1].id)).required).toBe(false); expect((await accept("p1")).status).toBe(409);
  });
});
