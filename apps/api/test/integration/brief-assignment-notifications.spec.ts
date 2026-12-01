import "reflect-metadata";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import * as path from "path";
import { ConfigService } from "@nestjs/config";
import { BriefAssignmentNotificationsService } from "@/modules/brief-assignment-notifications/brief-assignment-notifications.service";
import { enqueueBriefAssignmentNotices } from "@/common/services/brief-assignment-notices";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Team, TeamMember, TeamMemberStatus } from "@/database/entities/team.entity";
import { Participant } from "@/database/entities/participant.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { TeamsService } from "@/modules/teams/teams.service";

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("Partner brief assignment notices and reviewed historical notifications", () => {
  let db: DataSource, service: BriefAssignmentNotificationsService, cohort: Cohort, team: Team, brief: Brief, person: Participant, pending: Participant;
  const notices = { create: jest.fn(), deliverQueuedPush: jest.fn() };
  const config = new ConfigService({ FRONTEND_URL: "https://portal.example.test/" });
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["localhost", "127.0.0.1", "postgres"].includes(url.hostname)) throw new Error("Disposable local regression database required");
    db = await new DataSource({ type: "postgres", url: databaseUrl, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await db.runMigrations(); service = new BriefAssignmentNotificationsService(db, notices as any, config);
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  beforeEach(async () => {
    jest.restoreAllMocks(); notices.create.mockReset().mockResolvedValue({}); notices.deliverQueuedPush.mockReset().mockResolvedValue("sent");
    await db.query("DELETE FROM brief_assignment_notices");
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: "Synthetic partner challenge", description: "Description", problemStatement: "Problem", expectedOutcomes: "Working solution", status: BriefStatus.APPROVED, problemCountry: "Ghana", maxTeams: 5 });
    team = await db.getRepository(Team).save({ cohortId: cohort.id, name: "Synthetic team", inviteCode: randomUUID().slice(0, 8), briefId: brief.id, problemChosenAt: new Date() });
    const participant = () => db.getRepository(Participant).save({ participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Learner", country: "Ghana", cohortId: cohort.id });
    person = await participant(); pending = await participant();
    await db.getRepository(TeamMember).save({ teamId: team.id, participantId: person.id, status: TeamMemberStatus.CONFIRMED });
    await db.getRepository(TeamMember).save({ teamId: team.id, participantId: pending.id, status: TeamMemberStatus.PENDING });
  });
  it("does not silently backfill history and previews only confirmed, eligible recipients", async () => {
    await service.processDue(); expect(notices.create).not.toHaveBeenCalled();
    const preview = await service.preview(cohort.id);
    expect(preview).toMatchObject({ recipientCount: 1, teamCount: 1, previouslyRequested: 0 });
    expect(preview.teams[0]).toMatchObject({ teamId: team.id, briefId: brief.id, recipients: 1 });
    expect(await service.queueExisting(cohort.id, preview.snapshot)).toMatchObject({ queued: 1, teams: 1 });
    expect((await service.preview(cohort.id)).recipientCount).toBe(0);
    await expect(service.queueExisting(cohort.id, preview.snapshot)).rejects.toThrow("fresh notification preview");
  });
  it("queues manual assignments atomically and does not duplicate a repeated assignment", async () => {
    const manual = Object.assign(Object.create(TeamsService.prototype), { teamRepository: db.getRepository(Team), memberRepository: db.getRepository(TeamMember), briefRepository: db.getRepository(Brief) });
    await db.getRepository(Team).update(team.id, { briefId: null as any });
    await manual.assignBrief(team.id, brief.id);
    await manual.assignBrief(team.id, brief.id);
    expect(await db.query("SELECT * FROM brief_assignment_notices WHERE team_id=$1", [team.id])).toHaveLength(1);
    await service.processDue();
    expect(notices.create).toHaveBeenCalledWith(expect.objectContaining({ recipientId: person.id, type: "brief_selected", actionUrl: `https://portal.example.test/participant/briefs/${brief.id}` }), expect.objectContaining({ sendPush: false }));
    expect(notices.create).toHaveBeenCalledTimes(1);
  });
  it("limits a historical enqueue to the exact reviewed participant IDs", async () => {
    await db.getRepository(TeamMember).update({ teamId: team.id, participantId: pending.id }, { status: TeamMemberStatus.CONFIRMED });
    expect(await enqueueBriefAssignmentNotices(db.manager, [team.id], cohort.id, [person.id])).toBe(1);
    expect(await db.query("SELECT participant_id FROM brief_assignment_notices WHERE team_id=$1", [team.id])).toEqual([{ participant_id: person.id }]);
    expect((await service.preview(cohort.id)).recipientCount).toBe(1);
  });
  it("rolls back notice creation with a failed assignment transaction", async () => {
    await expect(db.transaction(async manager => { await enqueueBriefAssignmentNotices(manager, [team.id]); throw new Error("Abort assignment"); })).rejects.toThrow("Abort assignment");
    expect(await db.query("SELECT * FROM brief_assignment_notices WHERE team_id=$1", [team.id])).toHaveLength(0);
  });
  it("requires a fresh preview when membership, brief, audience eligibility or request state changes", async () => {
    const preview = await service.preview(cohort.id);
    await db.getRepository(TeamMember).update({ teamId: team.id, participantId: pending.id }, { status: TeamMemberStatus.CONFIRMED });
    await expect(service.queueExisting(cohort.id, preview.snapshot)).rejects.toThrow("fresh notification preview");
    const current = await service.preview(cohort.id);
    expect(current.recipientCount).toBe(2);
    await Promise.allSettled([service.queueExisting(cohort.id, current.snapshot), service.queueExisting(cohort.id, current.snapshot)]);
    expect(await db.query("SELECT * FROM brief_assignment_notices WHERE team_id=$1", [team.id])).toHaveLength(2);
  });
  it.each(["private-team-brief", "shared-team-brief", "own-preference", "opted-out", "inactive", "disqualified", "archived-cohort", "deleted-brief"])("excludes %s from retrospective notifications", async reason => {
    if (reason === "private-team-brief" || reason === "shared-team-brief") await db.getRepository(Brief).update(brief.id, { source: "team", submittedByTeamId: team.id, shareWithTeams: reason === "shared-team-brief" });
    if (reason === "own-preference") await db.getRepository(Team).update(team.id, { briefPreference: "own" as any });
    if (reason === "opted-out") await db.getRepository(Participant).update(person.id, { programmeOptedOut: true });
    if (reason === "inactive") await db.getRepository(Participant).update(person.id, { status: "inactive" as any });
    if (reason === "disqualified") await db.getRepository(Team).update(team.id, { status: "disqualified" as any });
    if (reason === "archived-cohort") await db.getRepository(Cohort).update(cohort.id, { status: CohortStatus.ARCHIVED });
    if (reason === "deleted-brief") await db.getRepository(Brief).softDelete(brief.id);
    if (reason === "archived-cohort") await expect(service.preview(cohort.id)).rejects.toThrow("accessible cohort");
    else expect((await service.preview(cohort.id)).recipientCount).toBe(0);
  });
  it("preserves legacy assignment timestamp microseconds when backfilling and delivering", async () => {
    await db.query("UPDATE teams SET problem_chosen_at=NULL,created_at='2026-01-01 12:34:56.123456'::timestamp WHERE id=$1", [team.id]);
    const preview = await service.preview(cohort.id); await service.queueExisting(cohort.id, preview.snapshot);
    await service.processDue(new Date(Date.now() + 60_000));
    expect(notices.create).toHaveBeenCalledTimes(1);
    expect((await db.query("SELECT assignment_key,status FROM brief_assignment_notices WHERE team_id=$1", [team.id]))[0]).toMatchObject({ assignment_key: "2026-01-01 12:34:56.123456", status: "sent" });
  });
  it("resumes a deferred push with the same ID and never duplicates a sent notice", async () => {
    await enqueueBriefAssignmentNotices(db.manager, [team.id]);
    notices.deliverQueuedPush.mockResolvedValueOnce("deferred");
    await service.processDue(new Date(Date.now() + 60_000));
    const job = (await db.query("SELECT * FROM brief_assignment_notices WHERE team_id=$1", [team.id]))[0];
    await db.query("UPDATE brief_assignment_notices SET due_at=now()-interval '1 minute' WHERE id=$1", [job.id]);
    await new BriefAssignmentNotificationsService(db, notices as any, config).processDue();
    expect(notices.create).toHaveBeenNthCalledWith(2, expect.objectContaining({ recipientId: person.id }), { id: job.id, sendPush: false });
    await service.processDue(); expect(notices.create).toHaveBeenCalledTimes(2);
  });
  it("cancels a queued notice when a participant leaves or the brief is unassigned", async () => {
    await enqueueBriefAssignmentNotices(db.manager, [team.id]);
    await db.getRepository(Team).update(team.id, { briefId: null as any });
    await service.processDue(new Date(Date.now() + 60_000));
    expect(notices.create).not.toHaveBeenCalled();
    expect((await db.query("SELECT status FROM brief_assignment_notices WHERE team_id=$1", [team.id]))[0].status).toBe("cancelled");
  });
  it("treats a later assignment as a new event while excluding already requested members of the old event", async () => {
    await enqueueBriefAssignmentNotices(db.manager, [team.id]);
    await db.getRepository(Team).update(team.id, { problemChosenAt: new Date(Date.now() + 60000) });
    expect((await service.preview(cohort.id)).recipientCount).toBe(1);
    await enqueueBriefAssignmentNotices(db.manager, [team.id]);
    expect(await db.query("SELECT * FROM brief_assignment_notices WHERE team_id=$1", [team.id])).toHaveLength(2);
  });
});
