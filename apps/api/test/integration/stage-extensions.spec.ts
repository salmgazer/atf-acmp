import "reflect-metadata";
import { randomUUID } from "crypto";
import * as path from "path";
import { AddressInfo } from "net";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Reflector } from "@nestjs/core";
import { ConfigService } from "@nestjs/config";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { DataSource } from "typeorm";
import { TEAM_WORKFLOW_STEPS } from "@acmp/shared";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Team, TeamMember, TeamMemberStatus, TeamRole } from "@/database/entities/team.entity";
import { Participant } from "@/database/entities/participant.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Stage, Submission, SubmissionHistory, TeamStageTiming } from "@/database/entities/stage.entity";
import { Role, User } from "@/database/entities/user.entity";
import { RefreshToken } from "@/database/entities/refresh-token.entity";
import { Mentor, MentorStatus } from "@/database/entities/mentor.entity";
import { Organization, OrganizationStatus } from "@/database/entities/organization.entity";
import { AuditLog } from "@/database/entities/audit-log.entity";
import { StageExtensionRequest, StageExtensionStatus } from "@/database/entities/stage-extension-request.entity";
import { StageExtensionsService } from "@/modules/team-workflow/stage-extensions.service";
import { ParticipantStageExtensionsController, AdminStageExtensionsController } from "@/modules/team-workflow/stage-extensions.controller";
import { NotificationsService } from "@/modules/notifications/notifications.service";
import { JwtStrategy } from "@/auth/strategies/jwt.strategy";
import { JwtAuthGuard } from "@/auth/guards/jwt-auth.guard";
import { RolesGuard } from "@/auth/guards/roles.guard";
import { ResourceAccessGuard } from "@/common/guards/resource-access.guard";
import { ParticipantViewGuard } from "@/auth/participant-view.guard";
import { ParticipantViewService } from "@/auth/participant-view.service";
import { ParticipantViewInterceptor, ParticipantViewQueryGuard } from "@/auth/participant-view.interceptor";
import { resolveTeamStageTiming, applyTeamStageTiming } from "@/common/services/team-stage-timing";
import { TeamWorkflowService } from "@/modules/team-workflow/team-workflow.service";
import { SubmissionsService } from "@/modules/submissions/submissions.service";
import { DeadlineReminderService } from "@/modules/submissions/deadline-reminder.service";

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL, DAY = 86400000;
(databaseUrl ? describe : describe.skip)("Team stage extension requests in PostgreSQL and HTTP", () => {
  let admin: DataSource, db: DataSource, databaseName: string, app: INestApplication, base: string, jwt: JwtService, service: StageExtensionsService;
  let cohort: Cohort, team: Team, stages: Stage[], lead: Participant, member: Participant, staff: User, staffSession: RefreshToken, clock: TeamStageTiming, leadToken: string, staffToken: string;
  const notifications = { createBulk: jest.fn().mockResolvedValue(1) };
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Disposable local regression database required");
    databaseName = `acmp_regression_extensions_${randomUUID().replace(/-/g, "").slice(0, 12)}_test`;
    url.pathname = "/postgres"; admin = await new DataSource({ type: "postgres", url: url.toString() }).initialize();
    await admin.query(`CREATE DATABASE "${databaseName}"`); url.pathname = `/${databaseName}`;
    db = await new DataSource({ type: "postgres", url: url.toString(), entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await db.runMigrations();
    const module = await Test.createTestingModule({ imports: [PassportModule.register({ defaultStrategy: "jwt" }), JwtModule.register({ secret: "extension-regression-only" })],
      controllers: [ParticipantStageExtensionsController, AdminStageExtensionsController], providers: [StageExtensionsService, JwtStrategy, ParticipantViewQueryGuard,
        { provide: DataSource, useValue: db }, { provide: ConfigService, useValue: new ConfigService({ jwt: { secret: "extension-regression-only" } }) }, { provide: NotificationsService, useValue: notifications }] }).compile();
    app = module.createNestApplication({ logger: false }); jwt = module.get(JwtService); service = module.get(StageExtensionsService);
    const reflector = new Reflector();
    app.useGlobalGuards(new ParticipantViewGuard(jwt, module.get(JwtStrategy)), new JwtAuthGuard(reflector), new RolesGuard(reflector), new ResourceAccessGuard(reflector, db));
    app.useGlobalInterceptors(new ParticipantViewInterceptor());
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, transformOptions: { enableImplicitConversion: true } }));
    await app.listen(0, "127.0.0.1"); base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  }, 120000);
  afterAll(async () => { await app?.close(); if (db?.isInitialized) await db.destroy(); if (admin?.isInitialized) { if (databaseName) await admin.query(`DROP DATABASE "${databaseName}"`); await admin.destroy(); } });
  async function token(person: User | Participant, participant = false) {
    const session = await db.getRepository(RefreshToken).save({ token: randomUUID(), ...(participant ? { participantId: person.id } : { userId: person.id }), expiresAt: new Date(Date.now() + DAY), isRevoked: false });
    return jwt.sign({ sub: person.id, sid: session.id, role: participant ? Role.PARTICIPANT : (person as User).role }, { expiresIn: 3600 });
  }
  beforeEach(async () => {
    notifications.createBulk.mockClear();
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE, stageTimingMode: "rolling", rollingStartedAt: new Date(Date.now() - 5 * DAY) });
    stages = [];
    for (const step of TEAM_WORKFLOW_STEPS) stages.push(await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: step.key, name: step.name, number: step.number,
      previousStageId: stages.at(-1)?.id || null, allowedDays: ["team", "evaluation"].includes(step.key) ? null : 7, deadline: new Date("2000-01-01Z"), allowLateSubmissions: false }));
    await db.getRepository(Cohort).update(cohort.id, { teamJoiningStageId: stages[0].id, learningCertificationStageId: stages[2].id });
    team = await db.getRepository(Team).save({ name: randomUUID(), cohortId: cohort.id, inviteCode: randomUUID(), createdAt: new Date(Date.now() - 6 * DAY), registeredAt: new Date(Date.now() - 6 * DAY) });
    const people: Participant[] = [];
    for (let index = 0; index < 3; index++) {
      const person = await db.getRepository(Participant).save({ participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Learner", country: "Ghana", cohortId: cohort.id,
        mustChangePassword: false, onboardingComplete: true, learningHalfwayReached: true, learningFinishedAllLessons: true, learningCertificateIssued: true, learningCertificateId: randomUUID(), fieldOfStudy: "Medicine", developmentExperience: true, testingExperience: true, deploymentExperience: true });
      people.push(person); await db.getRepository(TeamMember).save({ teamId: team.id, participantId: person.id, role: index === 0 ? TeamRole.LEAD : TeamRole.MEMBER });
    }
    [lead, member] = people;
    staff = await db.getRepository(User).save({ email: `${randomUUID()}@example.test`, role: Role.PROGRAM_MANAGER, isActive: true, mustChangePassword: false });
    leadToken = await token(lead, true); staffToken = await token(staff);
    staffSession = await db.getRepository(RefreshToken).findOneByOrFail({ userId: staff.id });
    await resolveTeamStageTiming(db.manager, team); clock = await db.getRepository(TeamStageTiming).findOneByOrFail({ teamId: team.id, stageId: stages[1].id });
    await db.getRepository(TeamStageTiming).update(clock.id, { dueAt: new Date(Date.now() + DAY) });
    clock = await db.getRepository(TeamStageTiming).findOneByOrFail({ id: clock.id });
  });
  const call = (url: string, accessToken = leadToken, method = "GET", body?: unknown) => fetch(base + url, { method, headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const request = (body: Record<string, unknown> = {}, accessToken = leadToken) => call("/team-workflow/extensions", accessToken, "POST", { stageId: stages[1].id, requestedDays: 3, reason: "The team needs time for user interviews.", ...body });
  const start = async () => { const response = await request(); expect(response.status).toBe(201); return response.json(); };
  const review = (id: string, body: Record<string, unknown> = { decision: "approved" }, accessToken = staffToken) => call(`/admin/stage-extensions/${id}/review`, accessToken, "POST", body);

  it("allows requests at exactly 48 hours and when overdue, but not earlier", async () => {
    const now = Date.now(), spy = jest.spyOn(Date, "now").mockReturnValue(now);
    try {
      await db.getRepository(TeamStageTiming).update(clock.id, { dueAt: new Date(now + 2 * DAY + 1) }); expect((await request()).status).toBe(400);
      await db.getRepository(TeamStageTiming).update(clock.id, { dueAt: new Date(now + 2 * DAY) }); const first = await start();
      expect((await review(first.id, { decision: "declined" })).status).toBe(201);
      await db.getRepository(TeamStageTiming).update(clock.id, { dueAt: new Date(now - DAY) }); expect((await request()).status).toBe(201);
    } finally { spy.mockRestore(); }
  });
  it.each(["member", "co_lead", "pending"])('denies the %s instead of allowing any team editor to request', async kind => {
    await db.getRepository(TeamMember).update({ teamId: team.id, participantId: member.id }, { role: kind === "co_lead" ? TeamRole.CO_LEAD : TeamRole.MEMBER, status: kind === "pending" ? TeamMemberStatus.PENDING : TeamMemberStatus.CONFIRMED });
    expect((await request({}, await token(member, true))).status).toBe(403);
  });
  it.each([{ reason: "   " }, { requestedDays: 0 }, { requestedDays: 1.5 }, { requestedDays: 3651 }, { stageId: "bad" }, { reason: "x".repeat(2001) }, { teamId: "spoof" }])("rejects invalid request input %j", async body => { expect((await request(body)).status).toBe(400); });
  it("rejects other cohorts, future stages, automatic stages, inactive stages and fixed timing", async () => {
    expect((await request({ stageId: randomUUID() })).status).toBe(404);
    for (const index of [0, 2, 3, 4, 5]) expect((await request({ stageId: stages[index].id })).status).toBe(400);
    await db.getRepository(Stage).update(stages[1].id, { isActive: false }); expect((await request()).status).toBe(400);
    await db.getRepository(Stage).update(stages[1].id, { isActive: true }); await db.getRepository(Cohort).update(cohort.id, { stageTimingMode: "fixed" }); expect((await request()).status).toBe(400);
  });
  it("serializes duplicate requests and records the lead, reason, snapshot and post-commit staff notification", async () => {
    const responses = await Promise.all(Array.from({ length: 4 }, () => request()));
    expect(responses.map(r => r.status).sort()).toEqual([201, 409, 409, 409]);
    const row = await db.getRepository(StageExtensionRequest).findOneByOrFail({ teamId: team.id });
    expect(row).toMatchObject({ requestedBy: lead.id, timingId: clock.id, requestedDays: 3, deadlineBefore: clock.dueAt });
    expect(await db.getRepository(AuditLog).countBy({ entityId: row.id })).toBe(1);
    expect(notifications.createBulk).toHaveBeenCalledTimes(1);
    expect(notifications.createBulk).toHaveBeenCalledWith(expect.objectContaining({ recipientIds: expect.arrayContaining([staff.id]), actionUrl: "/staff/teams/deadline-requests" }));
    expect((await db.getRepository(TeamStageTiming).findOneByOrFail({ id: clock.id })).dueAt).toEqual(clock.dueAt);
  });
  it.each([1, 3, 5])("grants %i days regardless of the requested amount and keeps the change through future clock resolution", async days => {
    const row = await start(), before = clock.dueAt!, result = await review(row.id, { decision: "approved", approvedDays: days, notes: "Interview scheduling approved" });
    expect(result.status).toBe(201); expect(await result.json()).toMatchObject({ approvedDays: days, resolvedBy: staff.id, notes: "Interview scheduling approved", deadlineAfter: new Date(before.getTime() + days * DAY).toISOString() });
    for (let i = 0; i < 3; i++) expect((await resolveTeamStageTiming(db.manager, team)).get(stages[1].id)?.dueAt).toBe(new Date(before.getTime() + days * DAY).toISOString());
    expect((await db.getRepository(Stage).findOneByOrFail({ id: stages[1].id })).deadline).toEqual(new Date("2000-01-01Z"));
    expect((await db.getRepository(Stage).findOneByOrFail({ id: stages[1].id })).allowedDays).toBe(7);
    expect((await resolveTeamStageTiming(db.manager, team)).get(stages[2].id)?.startedAt).toBeNull();
    expect(notifications.createBulk).toHaveBeenLastCalledWith(expect.objectContaining({ recipientIds: expect.arrayContaining([lead.id, member.id]), actionUrl: "/participant/submissions" }));
  });
  it("makes a declined request visible without changing the deadline and permits another request", async () => {
    const row = await start(); expect((await review(row.id, { decision: "declined", notes: "Please narrow the scope" })).status).toBe(201);
    expect((await db.getRepository(TeamStageTiming).findOneByOrFail({ id: clock.id })).dueAt).toEqual(clock.dueAt);
    const body = await (await call("/team-workflow/extensions")).json(); expect(body.requests[0]).toMatchObject({ status: "declined", notes: "Please narrow the scope" });
    expect((await request()).status).toBe(201);
  });
  it("allows only one simultaneous review and never adds days twice", async () => {
    const row = await start(); const responses = await Promise.all([review(row.id), review(row.id), review(row.id, { decision: "declined" })]);
    expect(responses.filter(r => r.status === 201)).toHaveLength(1); expect(responses.filter(r => r.status === 409)).toHaveLength(2);
    const saved = await db.getRepository(StageExtensionRequest).findOneByOrFail({ id: row.id });
    expect((await db.getRepository(TeamStageTiming).findOneByOrFail({ id: clock.id })).dueAt!.getTime()).toBe(clock.dueAt!.getTime() + (saved.approvedDays || 0) * DAY);
  });
  it("shows previous approvals and total days to staff, filters history, paginates and scopes participant reads to their own team", async () => {
    const one = await start(); await review(one.id, { decision: "approved", approvedDays: 1 });
    await db.getRepository(TeamStageTiming).update(clock.id, { dueAt: new Date(Date.now() + DAY) });
    const two = await start();
    const list = await (await call(`/admin/stage-extensions?teamId=${team.id}&stageId=${stages[1].id}&status=pending&limit=1`, staffToken)).json();
    expect(list).toMatchObject({ total: 1, totalPages: 1, data: [expect.objectContaining({ id: two.id, priorApprovals: 1, priorDays: 1 })] });
    expect(JSON.stringify(list)).not.toContain("passwordHash");
    const history = await (await call(`/admin/stage-extensions?cohortId=${cohort.id}&limit=1&page=2`, staffToken)).json(); expect(history).toMatchObject({ total: 2, page: 2, totalPages: 2 }); expect(history.data).toHaveLength(1);
    const other = await db.getRepository(Cohort).save({ name: randomUUID() }); expect((await (await call(`/admin/stage-extensions?cohortId=${other.id}`, staffToken)).json()).total).toBe(0);
    const mine = await (await call("/team-workflow/extensions", await token(member, true))).json(); expect(mine.teamId).toBe(team.id); expect(mine.isLead).toBe(false); expect(mine.requests).toHaveLength(2);
  });
  it.each([Role.EVALUATOR, Role.VIEWER, Role.MENTOR, Role.ORGANIZATION])("prevents %s from reading the queue or reviewing decisions", async role => {
    const row = await start(); await db.getRepository(User).update(staff.id, { role });
    if (role === Role.MENTOR) await db.getRepository(Mentor).save({ email: staff.email, firstName: "Synthetic", lastName: "Mentor", cohortId: cohort.id, status: MentorStatus.ACTIVE });
    if (role === Role.ORGANIZATION) await db.getRepository(Organization).save({ email: staff.email, name: randomUUID(), cohortId: cohort.id, status: OrganizationStatus.APPROVED, isActive: true });
    expect((await call("/admin/stage-extensions", staffToken)).status).toBe(403); expect((await review(row.id)).status).toBe(403);
  });
  it("invalidates approval once the stage is finished, but staff can still decline the obsolete request", async () => {
    const row = await start(); const brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: randomUUID(), description: "Test", problemStatement: "Test", expectedOutcomes: "Test", status: BriefStatus.APPROVED, problemCountry: "Ghana" });
    await db.getRepository(Team).update(team.id, { briefId: brief.id, problemChosenAt: new Date() });
    expect((await review(row.id)).status).toBe(400); expect((await review(row.id, { decision: "declined", notes: "Stage already complete" })).status).toBe(201);
  });
  it("starts the proposal allowance at registration when a partner brief was already assigned", async () => {
    const brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: randomUUID(), description: "Test", problemStatement: "Test", expectedOutcomes: "Test", status: BriefStatus.APPROVED, problemCountry: "Ghana" });
    await db.getRepository(Team).update(team.id, { briefId: brief.id, problemChosenAt: new Date(Date.now() - 2 * DAY), registeredAt: null });
    const workflow = new TeamWorkflowService(db.getRepository(Team), {} as any, notifications as any);
    const before = await workflow.progressForParticipant(lead.id);
    expect(before.steps.find(step => step.key === "problem")).toMatchObject({ completed: false, status: "awaiting_registration" });
    expect(before.steps.find(step => step.key === "proposal")).toMatchObject({ completed: false, status: "locked", timing: { startedAt: null, dueAt: null } });

    const registeredAt = new Date();
    await db.getRepository(Team).update(team.id, { registeredAt });
    const after = await workflow.progressForParticipant(lead.id);
    expect(after.steps.find(step => step.key === "problem")).toMatchObject({ completed: true });
    expect(after.steps.find(step => step.key === "proposal")).toMatchObject({ status: "available", timing: { startedAt: registeredAt.toISOString(), dueAt: new Date(registeredAt.getTime() + 7 * DAY).toISOString() } });
  });
  it("reopens an overdue proposal for real draft saving, uses the new deadline in progress and reminders, and does not touch another team", async () => {
    const other = await db.getRepository(Team).save({ name: randomUUID(), cohortId: cohort.id, inviteCode: randomUUID() });
    await resolveTeamStageTiming(db.manager, other);
    const otherClocks = await db.getRepository(TeamStageTiming).findBy({ teamId: other.id });
    const brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: randomUUID(), description: "Test", problemStatement: "Test", expectedOutcomes: "Test", status: BriefStatus.APPROVED, problemCountry: "Ghana" });
    await db.getRepository(Team).update(team.id, { briefId: brief.id, problemChosenAt: new Date(Date.now() - 8 * DAY) });
    team = await db.getRepository(Team).findOneByOrFail({ id: team.id }); await resolveTeamStageTiming(db.manager, team);
    const proposalClock = await db.getRepository(TeamStageTiming).findOneByOrFail({ teamId: team.id, stageId: stages[2].id });
    const before = new Date(Date.now() - 0.5 * 3600000); await db.getRepository(TeamStageTiming).update(proposalClock.id, { dueAt: before });
    const uploads = { validateSubmissionDocuments: async (files: unknown[]) => files };
    const submissions = new SubmissionsService(db.getRepository(Stage), db.getRepository(Submission), db.getRepository(SubmissionHistory), db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(User), {} as any, uploads as any);
    await expect(submissions.saveDraft(lead.id, { stageId: stages[2].id, content: { briefId: brief.id } })).rejects.toThrow();
    const response = await request({ stageId: stages[2].id, requestedDays: 1 }); expect(response.status).toBe(201); const row = await response.json();
    const approval = await review(row.id); expect(approval.status).toBe(201);
    const approved = await approval.json();
    expect(new Date(approved.deadlineAfter).getTime()).toBeGreaterThan(Date.now() + DAY - 5000);
    await expect(submissions.saveDraft(lead.id, { stageId: stages[2].id, content: { briefId: brief.id } })).resolves.toMatchObject({ status: "draft" });
    const workflow = new TeamWorkflowService(db.getRepository(Team), uploads as any, {} as any);
    expect((await workflow.progress(team.id)).steps[2].deadline).toBe(approved.deadlineAfter);
    const stage = await applyTeamStageTiming(db.manager, await db.getRepository(Stage).findOneByOrFail({ id: stages[2].id }), team); expect(stage.isOpen()).toBe(true);
    const push = { sendToExternalUserIds: jest.fn().mockResolvedValue({ success: true }) };
    const reminders = new DeadlineReminderService(db.getRepository(Stage), db.getRepository(Submission), db.getRepository(Team), db.getRepository(TeamMember), push as any);
    await reminders.sendDeadlineReminders(24);
    expect(push.sendToExternalUserIds).toHaveBeenCalledWith(expect.arrayContaining([`participant:${lead.id}`]), expect.objectContaining({ data: expect.objectContaining({ deadline: approved.deadlineAfter }) }));
    expect(await db.getRepository(TeamStageTiming).findBy({ teamId: other.id })).toEqual(otherClocks);
  });
  it.each([{ decision: "pending" }, { decision: "approved", approvedDays: 0 }, { decision: "approved", approvedDays: 1.5 }, { decision: "approved", approvedDays: 3651 }, { decision: "declined", approvedDays: 3 }, { decision: "approved", notes: "x".repeat(2001) }, { decision: "approved", resolvedBy: "spoof" }])("rejects invalid staff decisions %j without touching the clock", async body => {
    const row = await start(); expect((await review(row.id, body)).status).toBe(400);
    expect((await db.getRepository(TeamStageTiming).findOneByOrFail({ id: clock.id })).dueAt).toEqual(clock.dueAt);
  });
  it("refuses to apply an extension from a replaced brief to the new brief clock", async () => {
    const briefs: Brief[] = [];
    for (let i = 0; i < 2; i++) briefs.push(await db.getRepository(Brief).save({ cohortId: cohort.id, title: randomUUID(), description: "Test", problemStatement: "Test", expectedOutcomes: "Test", status: BriefStatus.APPROVED, problemCountry: "Ghana" }));
    await db.getRepository(Team).update(team.id, { briefId: briefs[0].id, problemChosenAt: new Date() }); team = await db.getRepository(Team).findOneByOrFail({ id: team.id });
    await resolveTeamStageTiming(db.manager, team); const timing = await db.getRepository(TeamStageTiming).findOneByOrFail({ teamId: team.id, stageId: stages[2].id }); await db.getRepository(TeamStageTiming).update(timing.id, { dueAt: new Date(Date.now() + DAY) });
    const response = await request({ stageId: stages[2].id }); expect(response.status).toBe(201); const row = await response.json();
    await db.getRepository(Team).update(team.id, { briefId: briefs[1].id });
    expect((await review(row.id)).status).toBe(409);
    expect((await db.getRepository(StageExtensionRequest).findOneByOrFail({ id: row.id })).status).toBe("pending");
  });
  it("keeps the limited participant support view read-only on the new endpoints", async () => {
    const view = await new ParticipantViewService(db, jwt).start({ id: staff.id, sessionId: staffSession.id, role: staff.role } as any, lead.id);
    expect((await request({}, view.accessToken)).status).toBe(403);
    expect((await call("/team-workflow/extensions", view.accessToken)).status).toBe(200);
  });
  it("rolls back the deadline if saving the audit decision fails", async () => {
    const row = await start();
    await db.query(`CREATE FUNCTION extension_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_id='${row.id}' AND NEW.action='approval' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$`);
    await db.query("CREATE TRIGGER extension_audit_failure BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION extension_audit_failure()");
    try { await expect(service.review(row.id, staff.id, { decision: StageExtensionStatus.APPROVED })).rejects.toThrow("synthetic audit failure"); }
    finally { await db.query("DROP TRIGGER extension_audit_failure ON audit_logs"); await db.query("DROP FUNCTION extension_audit_failure()"); }
    expect((await db.getRepository(TeamStageTiming).findOneByOrFail({ id: clock.id })).dueAt).toEqual(clock.dueAt);
    expect((await db.getRepository(StageExtensionRequest).findOneByOrFail({ id: row.id })).status).toBe("pending");
  });
  it("allows an ongoing evaluation cohort but rejects requests and approvals after archival", async () => {
    await db.getRepository(Cohort).update(cohort.id, { status: CohortStatus.EVALUATION }); const row = await start();
    expect((await review(row.id, { decision: "approved", approvedDays: 1 })).status).toBe(201);
    await db.getRepository(Cohort).update(cohort.id, { status: CohortStatus.ARCHIVED });
    await expect(service.request(lead.id, { stageId: stages[1].id, requestedDays: 1, reason: "Late request" })).rejects.toThrow("ongoing cohort");
  });
  it("keeps the migration schema aligned and never destroys decision history on rollback", async () => {
    expect((await db.driver.createSchemaBuilder().log()).upQueries.map(q => q.query)).toEqual([]);
    expect(await db.runMigrations()).toEqual([]); await expect(db.undoLastMigration()).rejects.toThrow("must be preserved");
  });
});
