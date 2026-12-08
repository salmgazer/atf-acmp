import "reflect-metadata";
import { randomUUID } from "crypto";
import * as path from "path";
import { AddressInfo } from "net";
import { Controller, Delete, Get, INestApplication, Patch, Post, Put, Req, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { DataSource } from "typeorm";
import { ParticipantViewsController, EndParticipantViewController } from "@/auth/participant-view.controller";
import { ParticipantViewService } from "@/auth/participant-view.service";
import { ParticipantViewGuard } from "@/auth/participant-view.guard";
import { ParticipantViewInterceptor, ParticipantViewQueryGuard } from "@/auth/participant-view.interceptor";
import { participantViewContext } from "@/auth/participant-view-context";
import { JwtStrategy } from "@/auth/strategies/jwt.strategy";
import { JwtAuthGuard } from "@/auth/guards/jwt-auth.guard";
import { RolesGuard } from "@/auth/guards/roles.guard";
import { ResourceAccessGuard } from "@/common/guards/resource-access.guard";
import { SafeContentInterceptor } from "@/common/interceptors/safe-content.interceptor";
import { UploadService } from "@/common/services/upload.service";
import { Public } from "@/common/decorators/public.decorator";
import { User, Role } from "@/database/entities/user.entity";
import { RefreshToken } from "@/database/entities/refresh-token.entity";
import { Participant, ParticipantStatus } from "@/database/entities/participant.entity";
import { ParticipantViewSession } from "@/database/entities/participant-view-session.entity";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { AuditLog } from "@/database/entities/audit-log.entity";
import { Team, TeamMember, TeamMemberStatus, TeamRole } from "@/database/entities/team.entity";
import { Stage, TeamStageTiming } from "@/database/entities/stage.entity";
import { TEAM_WORKFLOW_STEPS } from "@acmp/shared";
import { TeamWorkflowService } from "@/modules/team-workflow/team-workflow.service";

let database: DataSource;
let mutationCalls = 0;
@Controller("participants")
class ParticipantProbe {
  @Get("me") me(@Req() req: any) { return database.getRepository(Participant).findOneByOrFail({ id: req.user.id }); }
  @Get("me/accidental-write") async accidental(@Req() req: any) { await database.getRepository(Participant).update(req.user.id, { city: "MUST NOT SAVE" }); return {}; }
  @Get("me/function-write") functionWrite() { return database.query("SELECT participant_view_write_probe()"); }
  @Get("me/stages") stages(@Req() req: any) { return new TeamWorkflowService(database.getRepository(Team), {} as any, {} as any).progressForParticipant(req.user.id); }
  @Get(":id") other(@Req() req: any) { return database.getRepository(Participant).findOneByOrFail({ id: req.params.id }); }
  @Post(":id") create() { mutationCalls++; return {}; }
  @Put(":id") replace() { mutationCalls++; return {}; }
  @Patch(":id") update() { mutationCalls++; return {}; }
  @Delete(":id") remove() { mutationCalls++; return {}; }
}
@Controller("auth")
class PublicWriteProbe {
  @Public() @Post("refresh") refresh() { mutationCalls++; return {}; }
  @Public() @Post("logout") logout() { mutationCalls++; return {}; }
  @Public() @Post("forgot-password") forgot() { mutationCalls++; return {}; }
}

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("Read-only participant support sessions", () => {
  let admin: DataSource, databaseName: string;
  let app: INestApplication, base: string, jwt: JwtService, staff: User, parent: RefreshToken, participant: Participant, cohort: Cohort, staffToken: string;
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["localhost", "127.0.0.1", "postgres"].includes(url.hostname)) throw new Error("Disposable local regression database required");
    databaseName = `acmp_regression_view_${randomUUID().replace(/-/g, "").slice(0, 12)}_test`;
    url.pathname = "/postgres";
    admin = await new DataSource({ type: "postgres", url: url.toString() }).initialize();
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    url.pathname = `/${databaseName}`;
    database = await new DataSource({ type: "postgres", url: url.toString(), entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await database.runMigrations();
    const module = await Test.createTestingModule({ imports: [PassportModule.register({ defaultStrategy: "jwt" }), JwtModule.register({ secret: "participant-view-regression-only" })], controllers: [ParticipantViewsController, EndParticipantViewController, ParticipantProbe, PublicWriteProbe], providers: [ParticipantViewService, JwtStrategy, ParticipantViewQueryGuard, { provide: DataSource, useValue: database }, { provide: ConfigService, useValue: new ConfigService({ jwt: { secret: "participant-view-regression-only" } }) }] }).compile();
    app = module.createNestApplication({ logger: false });
    jwt = module.get(JwtService); const reflector = new Reflector();
    app.useGlobalGuards(new ParticipantViewGuard(jwt, module.get(JwtStrategy)), new JwtAuthGuard(reflector), new RolesGuard(reflector), new ResourceAccessGuard(reflector, database));
    app.useGlobalInterceptors(new ParticipantViewInterceptor(), new SafeContentInterceptor({ signResponseUrls: async (value: unknown) => value } as UploadService, reflector));
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, transformOptions: { enableImplicitConversion: true } }));
    await app.listen(0, "127.0.0.1"); base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  }, 120000);
  afterAll(async () => {
    await app?.close();
    if (database?.isInitialized) await database.destroy();
    if (admin?.isInitialized) {
      if (databaseName) await admin.query(`DROP DATABASE "${databaseName}"`);
      await admin.destroy();
    }
  });
  beforeEach(async () => {
    mutationCalls = 0;
    staff = await database.getRepository(User).save({ email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Support", role: Role.PROGRAM_MANAGER, isActive: true, mustChangePassword: false });
    parent = await database.getRepository(RefreshToken).save({ token: randomUUID(), userId: staff.id, expiresAt: new Date(Date.now() + 3600000), isRevoked: false });
    staffToken = jwt.sign({ sub: staff.id, sid: parent.id, role: staff.role }, { expiresIn: 3600 });
    cohort = await database.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    participant = await database.getRepository(Participant).save({ cohortId: cohort.id, participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Participant", country: "Ghana", status: ParticipantStatus.ACTIVE, mustChangePassword: true, onboardingComplete: false });
  });
  const request = (path: string, token = staffToken, method = "GET", body?: unknown) => fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const start = async () => { const res = await request("/admin/participant-views", staffToken, "POST", { participantId: participant.id }); expect(res.status).toBe(200); return res.json(); };

  it.each([Role.SUPER_ADMIN, Role.PROGRAM_MANAGER])("allows %s and issues a bounded, audited token without logging in the participant", async role => {
    await database.getRepository(User).update(staff.id, { role });
    const before = await database.getRepository(Participant).findOneByOrFail({ id: participant.id });
    const result = await start(); const payload = jwt.verify(result.accessToken);
    expect(payload.role).toBe("participant"); expect(payload.sub).toBe(participant.id); expect(payload.sid).toBe(parent.id);
    expect(payload.exp - payload.iat).toBeLessThanOrEqual(900); expect(result.refreshToken).toBeUndefined();
    expect(result.user.impersonation).toMatchObject({ staffId: staff.id });
    expect(await database.getRepository(RefreshToken).countBy({ participantId: participant.id })).toBe(0);
    expect(await database.getRepository(Participant).findOneByOrFail({ id: participant.id })).toEqual(before);
    expect(await database.getRepository(AuditLog).findOneBy({ actorId: staff.id, entityId: payload.participantViewId })).toMatchObject({ description: "Started read-only participant view" });
    const read = await request("/participants/me", result.accessToken); expect(read.status).toBe(200);
    const profile = await read.json(); expect(profile.id).toBe(participant.id); expect(profile.passwordHash).toBeUndefined();
  });
  it.each([Role.EVALUATOR, Role.VIEWER])("denies %s without creating a view", async role => {
    await database.getRepository(User).update(staff.id, { role });
    expect((await request("/admin/participant-views", staffToken, "POST", { participantId: participant.id })).status).toBe(403);
    expect(await database.getRepository(ParticipantViewSession).countBy({ staffId: staff.id })).toBe(0);
  });
  it.each([{}, { participantId: "not-a-uuid" }, { participantId: null }, { participantId: "00000000-0000-4000-8000-000000000000", role: "super_admin" }])("validates start payloads %j", async body => {
    expect((await request("/admin/participant-views", staffToken, "POST", body)).status).toBe(400);
  });
  it.each(["POST", "PUT", "PATCH", "DELETE"])("rejects %s business requests even with a claimed writable body", async method => {
    const view = await start(); const res = await request("/participants/" + participant.id, view.accessToken, method, { city: "MUST NOT SAVE", readOnly: false });
    expect(res.status).toBe(403); expect(mutationCalls).toBe(0);
    expect((await database.getRepository(Participant).findOneByOrFail({ id: participant.id })).city).toBeNull();
  });
  it.each(["refresh", "logout", "forgot-password"])("blocks public auth/%s actions without changing the parent session", async action => {
    const view = await start(); expect((await request("/auth/" + action, view.accessToken, "POST", {})).status).toBe(403); expect(mutationCalls).toBe(0);
    expect((await database.getRepository(RefreshToken).findOneByOrFail({ id: parent.id })).isRevoked).toBe(false);
  });
  it("uses the participant's normal resource scope", async () => {
    const view = await start(); expect((await request("/participants/" + randomUUID(), view.accessToken)).status).toBe(403);
    expect((await request("/admin/participant-views", view.accessToken, "POST", { participantId: participant.id })).status).toBe(403);
  });
  it.each(["staff-disabled", "staff-downgraded", "parent-revoked", "parent-expired", "participant-inactive", "opt-out", "cohort-archived", "view-expired"])("rechecks %s on every read", async condition => {
    const view = await start();
    if (condition === "staff-disabled") await database.getRepository(User).update(staff.id, { isActive: false });
    if (condition === "staff-downgraded") await database.getRepository(User).update(staff.id, { role: Role.VIEWER });
    if (condition === "parent-revoked") await database.getRepository(RefreshToken).update(parent.id, { isRevoked: true });
    if (condition === "parent-expired") await database.getRepository(RefreshToken).update(parent.id, { expiresAt: new Date(0) });
    if (condition === "participant-inactive") await database.getRepository(Participant).update(participant.id, { status: ParticipantStatus.INACTIVE });
    if (condition === "opt-out") await database.getRepository(Participant).update(participant.id, { programmeOptedOut: true });
    if (condition === "cohort-archived") await database.getRepository(Cohort).update(cohort.id, { status: CohortStatus.ARCHIVED });
    if (condition === "view-expired") await database.getRepository(ParticipantViewSession).update(view.user.impersonation.viewId, { expiresAt: new Date(0) });
    expect((await request("/participants/me", view.accessToken)).status).toBe(401);
  });
  it("cannot turn the staff parent session into an ordinary participant token", async () => {
    const view = await start(); const decoded = jwt.verify(view.accessToken); delete decoded.participantViewId; delete decoded.iat; delete decoded.exp;
    const token = jwt.sign(decoded, { expiresIn: 900 }); expect((await request("/participants/me", token)).status).toBe(401);
  });
  it("rejects a modified signature and an expired signed token", async () => {
    const view = await start();
    const payload = jwt.decode<any>(view.accessToken); const encoded = Buffer.from(JSON.stringify({ ...payload, role: "super_admin" })).toString("base64url");
    const pieces = view.accessToken.split("."); pieces[1] = encoded;
    expect((await request("/participants/me", pieces.join("."))).status).toBe(401);
    const expired = jwt.sign({ sub: participant.id, sid: parent.id, role: "participant", participantViewId: view.user.impersonation.viewId }, { expiresIn: -1 });
    expect((await request("/participants/me", expired)).status).toBe(401);
  });
  it("revokes the view on exit while keeping the original staff session", async () => {
    const view = await start(); expect((await request("/auth/participant-view/end", view.accessToken, "POST")).status).toBe(200);
    expect((await request("/participants/me", view.accessToken)).status).toBe(401);
    expect((await database.getRepository(RefreshToken).findOneByOrFail({ id: parent.id })).isRevoked).toBe(false);
    expect(await database.getRepository(AuditLog).findOneBy({ actorId: staff.id, entityId: view.user.impersonation.viewId, description: "Ended read-only participant view" })).toBeTruthy();
    expect((await request("/admin/participant-views", staffToken, "POST", { participantId: participant.id })).status).toBe(200);
  });
  it("prevents hidden GET writes and preserves the ordinary writable connection", async () => {
    const view = await start(); expect((await request("/participants/me/accidental-write", view.accessToken)).status).toBe(403);
    expect((await database.getRepository(Participant).findOneByOrFail({ id: participant.id })).city).toBeNull();
    await database.getRepository(Participant).update(participant.id, { city: "Staff correction" });
    expect((await (await request("/participants/me", view.accessToken)).json()).city).toBe("Staff correction");
  });
  it("enforces PostgreSQL read-only even when a SELECT invokes a writing function", async () => {
    await database.query(`CREATE OR REPLACE FUNCTION participant_view_write_probe() RETURNS boolean AS $$ BEGIN UPDATE participants SET city='MUST NOT SAVE' WHERE id='${participant.id}'; RETURN true; END; $$ LANGUAGE plpgsql`);
    const view = await start(); expect((await request("/participants/me/function-write", view.accessToken)).status).toBe(403);
    expect((await database.getRepository(Participant).findOneByOrFail({ id: participant.id })).city).toBeNull();
    await database.query("DROP FUNCTION participant_view_write_probe()");
  });
  it("keeps read-only transactions isolated from simultaneous normal staff writes", async () => {
    const view = await start();
    await Promise.all([request("/participants/me", view.accessToken).then(res => expect(res.status).toBe(200)), database.getRepository(Participant).update(participant.id, { city: "Concurrent staff correction" })]);
    expect((await database.getRepository(Participant).findOneByOrFail({ id: participant.id })).city).toBe("Concurrent staff correction");
    expect(participantViewContext.getStore()).toBeUndefined();
  });
  it("enforces read-only inside explicit and nested service transactions", async () => {
    await participantViewContext.run(true, () => database.transaction("REPEATABLE READ", async manager => {
      expect((await manager.query("SHOW transaction_read_only"))[0].transaction_read_only).toBe("on");
      await manager.transaction(async nested => { expect((await nested.findOneByOrFail(Participant, { id: participant.id })).id).toBe(participant.id); });
    }));
    await expect(participantViewContext.run(true, () => database.transaction(manager => manager.update(Participant, participant.id, { city: "MUST NOT SAVE" })))).rejects.toThrow("read-only");
    await database.getRepository(Participant).update(participant.id, { city: "Allowed normal write" });
    expect((await database.getRepository(Participant).findOneByOrFail({ id: participant.id })).city).toBe("Allowed normal write");
  });
  it("projects rolling stages without creating or changing clocks", async () => {
    await database.getRepository(Cohort).update(cohort.id, { stageTimingMode: "rolling", rollingStartedAt: new Date(), formationOpen: true });
    let previousStageId: string | null = null;
    for (const step of TEAM_WORKFLOW_STEPS) {
      const stage = await database.getRepository(Stage).save({ cohortId: cohort.id, name: step.name, number: step.number, workflowKey: step.key, previousStageId, allowedDays: ["team", "evaluation"].includes(step.key) ? null : 7, deadline: new Date(Date.now() + 86400000) });
      previousStageId = stage.id;
    }
    const team = await database.getRepository(Team).save({ cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID() });
    await database.getRepository(TeamMember).save({ teamId: team.id, participantId: participant.id, role: TeamRole.LEAD, status: TeamMemberStatus.CONFIRMED });
    const view = await start();
    const response = await request("/participants/me/stages", view.accessToken); expect(response.status).toBe(200);
    const data = await response.json(); expect(data.steps).toHaveLength(6); expect(data.steps[1].timing.dueAt).toBeTruthy();
    expect(await database.getRepository(TeamStageTiming).countBy({ teamId: team.id })).toBe(0);
    await new TeamWorkflowService(database.getRepository(Team), {} as any, {} as any).progressForParticipant(participant.id);
    expect(await database.getRepository(TeamStageTiming).countBy({ teamId: team.id })).toBeGreaterThan(0);
  });
  it("keeps the migration and entity schema aligned", async () => {
    expect((await database.driver.createSchemaBuilder().log()).upQueries.map(query => query.query)).toEqual([]);
  });
});
