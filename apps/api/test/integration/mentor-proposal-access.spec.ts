import "reflect-metadata";
import { randomUUID } from "crypto";
import * as path from "path";
import { AddressInfo } from "net";
import { Controller, Get, INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { DataSource } from "typeorm";
import { TEAM_WORKFLOW_STEPS } from "@acmp/shared";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Team, TeamMember, TeamRole } from "@/database/entities/team.entity";
import { Participant } from "@/database/entities/participant.entity";
import { Stage, Submission, SubmissionStatus } from "@/database/entities/stage.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Mentor, MentorStatus, MentorClaim, MentorClaimStatus, MentorAvailability, MentorAvailabilityException, ScheduledSession, ScheduledSessionStatus, DayOfWeek } from "@/database/entities/mentor.entity";
import { User, Role } from "@/database/entities/user.entity";
import { RefreshToken } from "@/database/entities/refresh-token.entity";
import { mentorAccessForTeam } from "@/common/services/mentor-access";
import { JwtStrategy } from "@/auth/strategies/jwt.strategy";
import { JwtAuthGuard } from "@/auth/guards/jwt-auth.guard";
import { RolesGuard } from "@/auth/guards/roles.guard";
import { ResourceAccessGuard } from "@/common/guards/resource-access.guard";
import { MentorClaimsService } from "@/modules/mentors/mentor-claims.service";
import { MentorClaimsController, MentorClaimSessionsController, MentorPortalSessionsController } from "@/modules/mentors/mentor-claims.controller";
import { MentorAvailabilityPublicController } from "@/modules/mentors/mentor-availability.controller";
import { MentorAvailabilityService } from "@/modules/mentors/mentor-availability.service";

@Controller("mentors")
class LegacyMentorReadProbe { @Get(":id") profile() { return { readable: true }; } }
const url = process.env.ACMP_TEST_DATABASE_URL, DAY = 86400000;
(url ? describe : describe.skip)("Mentor access requires approval of the current proposal", () => {
  let admin: DataSource, db: DataSource, databaseName: string, app: INestApplication, base: string, jwt: JwtService, service: MentorClaimsService;
  let cohort: Cohort, team: Team, stages: Stage[], brief: Brief, lead: Participant, mentor: Mentor, claim: MentorClaim, session: ScheduledSession, accessToken: string;
  const future = new Date(Date.now() + 7 * DAY), date = future.toISOString().slice(0, 10);
  const availability = { getWeeklyAvailability: jest.fn().mockResolvedValue([]), getAvailableSlots: jest.fn().mockResolvedValue({ slots: [{ startTime: "10:00", startDateTime: `${date}T10:00:00Z`, durationMinutes: 45, isAvailable: true }] }) };
  const calendar = { isReady: jest.fn().mockReturnValue(false), createEvent: jest.fn(), updateEvent: jest.fn(), cancelEvent: jest.fn() };
  const notifications = { onMentorSessionRequested: jest.fn(), onMentorSessionConfirmed: jest.fn(), onMentorSessionDeclined: jest.fn() };
  beforeAll(async () => {
    const target = new URL(url!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(target.pathname) || !["localhost", "127.0.0.1"].includes(target.hostname)) throw new Error("Disposable local database required");
    databaseName = `acmp_regression_mentor_gate_${randomUUID().replace(/-/g, "").slice(0, 12)}_test`;
    target.pathname = "/postgres"; admin = await new DataSource({ type: "postgres", url: target.toString() }).initialize(); await admin.query(`CREATE DATABASE "${databaseName}"`);
    target.pathname = `/${databaseName}`;
    db = await new DataSource({ type: "postgres", url: target.toString(), entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize(); await db.runMigrations();
    service = new MentorClaimsService(db.getRepository(Mentor), db.getRepository(MentorClaim), db.getRepository(ScheduledSession), db.getRepository(Team), db.getRepository(Stage), db.getRepository(Submission), db.getRepository(MentorAvailability), db.getRepository(MentorAvailabilityException), calendar as any, availability as any, notifications as any);
    const module = await Test.createTestingModule({ imports: [PassportModule.register({ defaultStrategy: "jwt" }), JwtModule.register({ secret: "mentor-gate-regression-only" })],
      controllers: [MentorClaimsController, MentorClaimSessionsController, MentorPortalSessionsController, MentorAvailabilityPublicController, LegacyMentorReadProbe],
      providers: [JwtStrategy, { provide: DataSource, useValue: db }, { provide: MentorClaimsService, useValue: service }, { provide: MentorAvailabilityService, useValue: availability }, { provide: ConfigService, useValue: new ConfigService({ jwt: { secret: "mentor-gate-regression-only" } }) }] }).compile();
    app = module.createNestApplication({ logger: false }); jwt = module.get(JwtService); const reflector = new Reflector();
    app.useGlobalGuards(new JwtAuthGuard(reflector), new RolesGuard(reflector), new ResourceAccessGuard(reflector, db));
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, transformOptions: { enableImplicitConversion: true } }));
    await app.listen(0, "127.0.0.1"); base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  }, 120000);
  afterAll(async () => { await app?.close(); if (db?.isInitialized) await db.destroy(); if (admin?.isInitialized) { if (databaseName) await admin.query(`DROP DATABASE "${databaseName}"`); await admin.destroy(); } });
  async function token(id: string, role: string) {
    const session = await db.getRepository(RefreshToken).save({ token: randomUUID(), ...(role === "participant" ? { participantId: id } : { userId: id }), expiresAt: new Date(Date.now() + DAY) });
    return jwt.sign({ sub: id, sid: session.id, role }, { expiresIn: 3600 });
  }
  beforeEach(async () => {
    jest.clearAllMocks();
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    stages = [];
    for (const step of TEAM_WORKFLOW_STEPS) stages.push(await db.getRepository(Stage).save({ cohortId: cohort.id, name: step.name, number: step.number, workflowKey: step.key, deadline: future, isActive: true }));
    brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: randomUUID(), description: "Test", problemStatement: "Test", expectedOutcomes: "Test", problemCountry: "Ghana", status: BriefStatus.APPROVED });
    team = await db.getRepository(Team).save({ cohortId: cohort.id, briefId: brief.id, name: randomUUID(), inviteCode: randomUUID(), registeredAt: new Date() });
    lead = await db.getRepository(Participant).save({ cohortId: cohort.id, participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Lead", country: "Ghana", mustChangePassword: false });
    await db.getRepository(TeamMember).save({ teamId: team.id, participantId: lead.id, role: TeamRole.LEAD });
    mentor = await db.getRepository(Mentor).save({ cohortId: cohort.id, email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Mentor", status: MentorStatus.ACTIVE, maxClaims: 5 });
    await db.getRepository(MentorAvailability).save({ mentorId: mentor.id, dayOfWeek: DayOfWeek.MONDAY, startTime: "10:00", endTime: "12:00", timezone: "UTC" });
    claim = await db.getRepository(MentorClaim).save({ teamId: team.id, mentorId: mentor.id, status: MentorClaimStatus.ACTIVE, expiresAt: new Date(Date.now() + 14 * DAY), claimedBy: lead.id });
    session = await db.getRepository(ScheduledSession).save({ claimId: claim.id, teamId: team.id, mentorId: mentor.id, bookedBy: lead.id, sessionNumber: 1, scheduledAt: new Date(`${date}T11:00:00Z`), durationMinutes: 45, question: "Discuss our project design", status: ScheduledSessionStatus.SCHEDULED });
    accessToken = await token(lead.id, "participant");
  });
  const call = (path: string, method = "GET", body?: unknown, credential = accessToken) => fetch(base + path, { method, headers: { Authorization: `Bearer ${credential}`, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const proposal = (values: Partial<Submission> = {}) => db.getRepository(Submission).save({ teamId: team.id, stageId: stages[2].id, content: { briefId: brief.id }, status: SubmissionStatus.APPROVED, submittedAt: new Date(), approvedAt: new Date(), ...values });
  const booking = () => ({ date, startTime: "10:00", timezone: "UTC", question: "Review the architecture of our application" });

  it.each(["missing", "draft", "submitted", "pending_approval", "evaluated", "rejected"])('denies %s proposals even with an approved brief and an existing mentor claim', async status => {
    if (status !== "missing") await proposal({ status: status as SubmissionStatus, approvedAt: null as any });
    expect(await service.isMentorClaimUnlockedForTeam(team.id, cohort.id)).toMatchObject({ unlocked: false, stageName: "Submit a proposal" });
    const result = await (await call("/mentor-claims/team-status")).json(); expect(result).toMatchObject({ hasClaim: true, canSwap: false, mentorClaimUnlocked: false, sessionsRemaining: 0 }); expect(result.claim).toBeUndefined();
    for (const path of ["/mentor-claims/browse", `/mentors/${mentor.id}`, `/mentors/${mentor.id}/availability`, `/mentors/${mentor.id}/availability/slots?startDate=${date}&endDate=${date}`, `/mentor-claims/${claim.id}/sessions`]) expect((await call(path)).status).toBe(403);
    expect((await call(`/mentor-claims/${claim.id}/sessions`, "POST", booking())).status).toBe(403);
    expect((await call(`/mentor-claims/${claim.id}/sessions/${session.id}`, "PUT", { scheduledAt: `${date}T10:00:00Z` })).status).toBe(403);
    expect((await call("/mentor-claims/claim", "POST", { mentorId: mentor.id })).status).toBe(403);
    expect(availability.getAvailableSlots).not.toHaveBeenCalled(); expect(calendar.createEvent).not.toHaveBeenCalled();
    expect(await db.getRepository(ScheduledSession).countBy({ claimId: claim.id })).toBe(1);
  });
  it.each([SubmissionStatus.APPROVED, SubmissionStatus.EVALUATED])("opens access for %s only with a recorded staff approval", async status => {
    await proposal({ status });
    expect(await mentorAccessForTeam(db.manager, team.id)).toMatchObject({ unlocked: true });
    expect((await call(`/mentors/${mentor.id}/availability/slots?startDate=${date}&endDate=${date}`)).status).toBe(200);
    const browse = await call("/mentor-claims/browse"); expect(browse.status).toBe(200); expect((await browse.json()).data.map((m: Mentor) => m.id)).toContain(mentor.id);
    expect((await call("/mentor-claims/team-status")).status).toBe(200); expect((await (await call("/mentor-claims/team-status")).json()).mentorClaimUnlocked).toBe(true);
    expect((await call(`/mentor-claims/${claim.id}/sessions`, "POST", booking())).status).toBe(201);
  });
  it("allows claiming after approval when there is no existing claim", async () => {
    await db.getRepository(ScheduledSession).delete(session.id); await db.getRepository(MentorClaim).delete(claim.id);
    expect((await call("/mentor-claims/claim", "POST", { mentorId: mentor.id })).status).toBe(403);
    await proposal(); expect((await call("/mentor-claims/claim", "POST", { mentorId: mentor.id })).status).toBe(201);
  });
  it("does not trust stale approval timestamps on pending or rejected submissions, or an unsubmitted record", async () => {
    const saved = await proposal({ status: SubmissionStatus.PENDING_APPROVAL }); expect((await mentorAccessForTeam(db.manager, team.id)).unlocked).toBe(false);
    await db.getRepository(Submission).update(saved.id, { status: SubmissionStatus.REJECTED }); expect((await mentorAccessForTeam(db.manager, team.id)).unlocked).toBe(false);
    await db.getRepository(Submission).update(saved.id, { status: SubmissionStatus.APPROVED, submittedAt: null as any }); expect((await mentorAccessForTeam(db.manager, team.id)).unlocked).toBe(false);
  });
  it("does not accept approval of another stage or of a proposal for an old brief", async () => {
    await proposal({ stageId: stages[1].id }); expect((await mentorAccessForTeam(db.manager, team.id)).unlocked).toBe(false);
    await proposal({ content: { briefId: randomUUID() } }); expect((await mentorAccessForTeam(db.manager, team.id)).unlocked).toBe(false);
  });
  it("locks again after rejection or brief replacement and blocks service-level booking, rescheduling, swap and mentor confirmation", async () => {
    const saved = await proposal(); expect((await mentorAccessForTeam(db.manager, team.id)).unlocked).toBe(true);
    await db.getRepository(Submission).update(saved.id, { status: SubmissionStatus.REJECTED });
    await expect(service.bookSession(claim.id, booking(), lead.id)).rejects.toThrow("Resubmit");
    await expect(service.updateSession(session.id, { question: "Updated request for design help" })).rejects.toThrow("Resubmit");
    await expect(service.swapMentor(team.id, { newMentorId: mentor.id }, lead.id)).rejects.toThrow("Resubmit");
    await expect(service.confirmSession(session.id)).rejects.toThrow("Resubmit"); expect(calendar.createEvent).not.toHaveBeenCalled();
    await db.getRepository(Submission).update(saved.id, { status: SubmissionStatus.APPROVED });
    const nextBrief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: randomUUID(), description: "Next", problemStatement: "Next", expectedOutcomes: "Next", status: BriefStatus.APPROVED });
    await db.getRepository(Team).update(team.id, { briefId: nextBrief.id }); expect((await mentorAccessForTeam(db.manager, team.id)).unlocked).toBe(false);
  });
  it("fails closed for a missing/inactive proposal stage instead of following an old unlocking flag", async () => {
    await db.getRepository(Stage).update(stages[1].id, { unlocksMentorClaim: true });
    await proposal(); await db.getRepository(Stage).update(stages[2].id, { isActive: false }); expect((await mentorAccessForTeam(db.manager, team.id)).unlocked).toBe(false);
    await db.getRepository(Stage).softDelete(stages[2].id); expect((await mentorAccessForTeam(db.manager, team.id)).unlocked).toBe(false);
  });
  it("allows cancellation of a prematurely scheduled session without approving or deleting other records", async () => {
    expect((await call(`/mentor-claims/${claim.id}/sessions/${session.id}`, "DELETE", { reason: "Our proposal is not approved" })).status).toBe(200);
    expect((await db.getRepository(ScheduledSession).findOneByOrFail({ id: session.id })).status).toBe("cancelled");
    expect(await db.getRepository(MentorClaim).countBy({ id: claim.id })).toBe(1);
  });
  it("denies teamless participants and keeps staff access to mentor schedules", async () => {
    await db.getRepository(TeamMember).delete({ participantId: lead.id }); expect((await call("/mentor-claims/browse")).status).toBe(403); expect((await call(`/mentors/${mentor.id}/availability`)).status).toBe(403);
    const staff = await db.getRepository(User).save({ email: `${randomUUID()}@example.test`, role: Role.PROGRAM_MANAGER, isActive: true });
    expect((await call(`/mentors/${mentor.id}/availability`, "GET", undefined, await token(staff.id, staff.role))).status).toBe(200);
  });
  it("requires the same approval in rolling cohorts and preserves stage clocks when checking access", async () => {
    await db.getRepository(Cohort).update(cohort.id, { stageTimingMode: "rolling", rollingStartedAt: new Date() });
    expect((await mentorAccessForTeam(db.manager, team.id)).unlocked).toBe(false); await proposal(); expect((await mentorAccessForTeam(db.manager, team.id)).unlocked).toBe(true);
    expect(await db.query("SELECT id FROM team_stage_timings WHERE team_id=$1", [team.id])).toHaveLength(0);
  });
});
