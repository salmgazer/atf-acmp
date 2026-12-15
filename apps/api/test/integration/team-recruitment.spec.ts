import "reflect-metadata";
import { DataSource } from "typeorm";
import { Logger } from "@nestjs/common";
import { randomUUID } from "crypto";
import * as path from "path";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Team, TeamMember, TeamMemberStatus, TeamRole, TeamStatus, TeamInvitation, InvitationStatus } from "@/database/entities/team.entity";
import { Participant, ParticipantPreference, ParticipantStatus } from "@/database/entities/participant.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Stage } from "@/database/entities/stage.entity";
import { TeamsService } from "@/modules/teams/teams.service";
import { TeamFormationService } from "@/modules/matching/team-formation.service";

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("Team recruitment closure and confirmed/pending counts", () => {
  let db: DataSource, teams: TeamsService, formation: TeamFormationService;
  let cohort: Cohort, team: Team, lead: Participant, member: Participant;
  const cache = new Map<string, unknown>();
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["localhost", "127.0.0.1", "postgres"].includes(url.hostname)) throw new Error("Disposable local regression database required");
    db = await new DataSource({ type: "postgres", url: databaseUrl, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await db.runMigrations();
    const effects = new Proxy({}, { get: () => jest.fn(async () => undefined) });
    teams = Object.assign(Object.create(TeamsService.prototype), { logger: new Logger("Recruitment regression"), teamRepository: db.getRepository(Team), memberRepository: db.getRepository(TeamMember), invitationRepository: db.getRepository(TeamInvitation), participantRepository: db.getRepository(Participant), cohortRepository: db.getRepository(Cohort), briefRepository: db.getRepository(Brief), chatChannelRepository: db.getRepository("ChatChannel"), channelMemberRepository: db.getRepository("ChannelMember"), oneSignalService: effects, notificationTriggersService: effects, emailService: effects });
    formation = new TeamFormationService({ get: async (key: string) => cache.get(key), set: async (key: string, value: unknown) => cache.set(key, value), del: async (key: string) => cache.delete(key) } as any, db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(Cohort), db.getRepository(Participant), db.getRepository(ParticipantPreference), db.getRepository(Brief), db.getRepository("Vertical") as any, effects, effects);
    jest.spyOn(formation as any, "sendTeamFormationNotifications").mockResolvedValue(undefined);
  }, 120000);
  afterAll(async () => { await db?.destroy(); });
  beforeEach(async () => {
    cache.clear();
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE, teamSizeMin: 3, teamSizeMax: 5 });
    const joining = await db.getRepository(Stage).save({ cohortId: cohort.id, number: 1, name: "Joining", deadline: new Date(Date.now() + 30 * 86400000) });
    const certification = await db.getRepository(Stage).save({ cohortId: cohort.id, number: 2, name: "Certification", deadline: new Date(Date.now() + 60 * 86400000) });
    await db.getRepository(Cohort).update(cohort.id, { teamJoiningStageId: joining.id, learningCertificationStageId: certification.id });
    team = await db.getRepository(Team).save({ cohortId: cohort.id, name: "Recruitment test " + randomUUID(), inviteCode: randomUUID(), registeredAt: new Date(), competitionCountry: "Ghana" });
    [lead, member] = await Promise.all([person(), person()]);
    for (const [index, p] of [lead, member, await person(), await person()].entries()) await db.getRepository(TeamMember).save({ teamId: team.id, participantId: p.id, role: index ? TeamRole.MEMBER : TeamRole.LEAD, status: TeamMemberStatus.CONFIRMED });
  });
  afterEach(async () => { await db.getRepository(Cohort).softDelete(cohort.id); });
  async function person() {
    const p = await db.getRepository(Participant).save({ cohortId: cohort.id, participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Member", country: "Ghana", status: ParticipantStatus.READY, onboardingComplete: true, learningHalfwayReached: true, fieldOfStudy: "Medicine", builderConfirm: true, developmentExperience: true, testingExperience: true, deploymentExperience: true });
    await db.getRepository(ParticipantPreference).save({ participantId: p.id, matchingProfileCompletedAt: new Date(), firstChoiceSector: "health", teamStatus: "need_team", crossCountryWilling: false });
    return p;
  }
  async function pending() { const p = await person(); return db.getRepository(TeamMember).save({ teamId: team.id, participantId: p.id, status: TeamMemberStatus.PENDING }); }
  const close = () => teams.updateRecruitment(team.id, false, lead.id);

  it("closes recruitment and removes only pending requests while preserving the confirmed roster, registration and profiles", async () => {
    expect(team.recruitmentOpen).toBe(true);
    const request = await pending();
    const closed = await close();
    expect(closed).toMatchObject({ recruitmentOpen: false, registeredAt: team.registeredAt, briefId: null, status: TeamStatus.FORMING });
    expect(closed.members).toHaveLength(4);
    expect(closed.members.every(row => row.status === TeamMemberStatus.CONFIRMED)).toBe(true);
    expect(closed).toHaveProperty('clearedPendingRequestCount', 1);
    expect(await db.getRepository(TeamMember).findOneBy({ id: request.id })).toBeNull();
    expect((await db.getRepository(Participant).findOneByOrFail({ id: request.participantId })).status).toBe(ParticipantStatus.READY);
    expect((await teams.updateRecruitment(team.id, true, lead.id)).recruitmentOpen).toBe(true);
    expect(await db.getRepository(TeamMember).findOneBy({ id: request.id })).toBeNull();
  });
  it.each([TeamRole.MEMBER, TeamRole.CO_LEAD])("denies a %s even when confirmed", async role => {
    const request = await pending();
    await db.getRepository(TeamMember).update({ teamId: team.id, participantId: member.id }, { role });
    await expect(teams.updateRecruitment(team.id, false, member.id)).rejects.toThrow("Only the confirmed team lead");
    expect(await db.getRepository(TeamMember).findOneBy({ id: request.id })).not.toBeNull();
  });
  it("denies pending leads, foreign leads and nonboolean values", async () => {
    await db.getRepository(TeamMember).update({ teamId: team.id, participantId: lead.id }, { status: TeamMemberStatus.PENDING });
    await expect(close()).rejects.toThrow("confirmed team lead");
    await expect(teams.updateRecruitment(team.id, false, (await person()).id)).rejects.toThrow("confirmed team lead");
    await expect(teams.updateRecruitment(team.id, 'false' as any, lead.id)).rejects.toThrow("Choose whether");
  });
  it("hides complete teams from discovery, clears applications and rejects direct invite-code requests", async () => {
    const old = await pending(), incoming = await person(); await close();
    expect(await teams.findOpenTeams(cohort.id, undefined, incoming.id)).toEqual([]);
    await expect(teams.joinByInviteCode(team.inviteCode, incoming.id)).rejects.toThrow("marked complete");
    expect(await db.getRepository(TeamMember).findOneBy({ participantId: incoming.id })).toBeNull();
    expect(await db.getRepository(TeamMember).findOneBy({ id: old.id })).toBeNull();
    await teams.updateRecruitment(team.id, true, lead.id);
    expect((await teams.findOpenTeams(cohort.id, undefined, incoming.id)).map(item => item.id)).toContain(team.id);
    await teams.joinByInviteCode(team.inviteCode, incoming.id);
    expect((await db.getRepository(TeamMember).findOneByOrFail({ participantId: incoming.id })).status).toBe('pending');
  });
  it("stops staff additions, new invitations and acceptance of outstanding invitations while recruitment is closed", async () => {
    const incoming = await person();
    const invite = await db.getRepository(TeamInvitation).save({ teamId: team.id, participantId: incoming.id, invitedBy: lead.id, status: InvitationStatus.PENDING, expiresAt: new Date(Date.now() + 86400000) });
    await close();
    await expect(teams.addMember(team.id, { participantId: incoming.id })).rejects.toThrow("marked complete");
    const other = await person();
    await expect(teams.sendInvitation(team.id, { participantId: other.id, invitedBy: lead.id })).rejects.toThrow("marked complete");
    await expect(teams.acceptInvitation(invite.id)).rejects.toThrow("marked complete");
    expect((await db.getRepository(TeamInvitation).findOneByOrFail({ id: invite.id })).status).toBe(InvitationStatus.PENDING);
    expect(await db.getRepository(TeamMember).findOneBy({ participantId: incoming.id })).toBeNull();
  });
  it("does not allow deleted requests to be approved or resurrected after the team is marked complete", async () => {
    const requests = await Promise.all([pending(), pending(), pending()]); await close();
    await expect(teams.declinePendingMember(team.id, requests[0].id, lead.id)).rejects.toThrow('Pending member not found');
    await expect(teams.withdrawJoinRequest(team.id, requests[1].participantId)).rejects.toThrow('already approved or withdrawn');
    await expect(teams.confirmPendingMember(team.id, requests[2].id, lead.id)).rejects.toThrow('Pending member not found');
    const current = await teams.findOne(team.id);
    expect(current.recruitmentOpen).toBe(false); expect(current.members.filter(row => row.status === 'confirmed')).toHaveLength(4);
    expect(current.members.filter(row => row.status === 'pending')).toHaveLength(0);
  });
  it("releases historical surplus requests after one of two concurrent approvals fills the last spot", async () => {
    const requests = await Promise.all(Array.from({ length: 5 }, () => pending()));
    const stats = await teams.getStatistics(cohort.id); expect(stats.averageMembers).toBe(4);
    const outcomes = await Promise.allSettled(requests.slice(0, 2).map(request => teams.confirmPendingMember(team.id, request.id, lead.id)));
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const current = await teams.findOne(team.id);
    expect(current.members.filter(row => row.status === 'confirmed')).toHaveLength(5);
    expect(current.members.filter(row => row.status === 'pending')).toHaveLength(0);
    const closed = await close();
    expect(closed.members).toHaveLength(5);
    expect(closed).toHaveProperty('clearedPendingRequestCount', 0);
  });
  it("accepts only one concurrent ordinary request for the last spot, then lets a direct invitation use the seat", async () => {
    const [first, second, invited] = await Promise.all([person(), person(), person()]);
    const outcomes = await Promise.allSettled([first, second].map(candidate => teams.joinByInviteCode(team.inviteCode, candidate.id)));
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find(result => result.status === 'rejected')).toMatchObject({ reason: { message: expect.stringContaining('pending requests') } });
    expect(await teams.findOpenTeams(cohort.id, team.name, invited.id)).toEqual([]);

    const invitation = await teams.sendInvitation(team.id, { participantId: invited.id, invitedBy: lead.id });
    const current = await teams.acceptInvitation(invitation.id);
    expect(current.members).toHaveLength(5);
    expect(current.members.every(row => row.status === TeamMemberStatus.CONFIRMED)).toBe(true);
    expect(await db.getRepository(Participant).countBy([{ id: first.id, status: ParticipantStatus.READY }, { id: second.id, status: ParticipantStatus.READY }])).toBe(2);
  });
  it("skips closed teams in automatic backfill previews without using their remaining slot", async () => {
    const candidate = await person(); await close();
    const preview = await formation.runTeamFormation(cohort.id, { config: { matchingScope: 'backfill' } });
    expect(preview.proposedBackfills).toEqual([]); expect(preview.unassignedParticipantIds).toContain(candidate.id);
    expect(preview.warnings.join()).toContain('marked the team complete');
  });
  it("treats four confirmed members and one pending request as fully reserved for automatic formation", async () => {
    const request = await pending(), candidate = await person();
    const preview = await formation.runTeamFormation(cohort.id, { config: { matchingScope: 'backfill' } });
    expect(preview.proposedBackfills).toEqual([]);
    expect(preview.unassignedParticipantIds).toContain(candidate.id);
    expect(preview.warnings.join()).toContain('4 confirmed members and 1 pending request already reserve all 5 places');
    expect(preview.statistics.backfillStats?.teamsToBackfillCount).toBe(0);
    expect((await teams.findOne(team.id)).members.find(row => row.id === request.id)?.status).toBe('pending');
  });
  it("does not backfill an open team whose historical applications already exceed its remaining space", async () => {
    await Promise.all(Array.from({ length: 5 }, () => pending())); const candidate = await person();
    const preview = await formation.runTeamFormation(cohort.id, { config: { matchingScope: 'backfill' } });
    expect(preview.proposedBackfills).toEqual([]); expect(preview.unassignedParticipantIds).toContain(candidate.id);
    expect(preview.warnings.join()).toContain('4 confirmed members and 5 pending requests');
  });
  it("with three confirmed members and one applicant proposes only one additional pending member", async () => {
    await db.getRepository(TeamMember).delete({ teamId: team.id, participantId: member.id });
    await pending();
    const candidates = await Promise.all([person(), person()]);
    const preview = await formation.runTeamFormation(cohort.id, { participantIds: candidates.map(person => person.id), config: { matchingScope: 'backfill' } });
    expect(preview.proposedBackfills).toHaveLength(1); expect(preview.proposedBackfills[0].participantIdsToAdd).toHaveLength(1);
    await formation.finalizeTeamFormation(cohort.id, { previewId: preview.previewId });
    const current = await teams.findOne(team.id);
    expect(current.members.filter(row => row.status === 'confirmed')).toHaveLength(3);
    expect(current.members.filter(row => row.status === 'pending')).toHaveLength(2);
  });
  it.each([{ cohortMaximum: 4, previewMaximum: 5 }, { cohortMaximum: 5, previewMaximum: 4 }])("honors the smaller cohort/preview maximum with pending reservations: %j", async ({ cohortMaximum, previewMaximum }) => {
    await db.getRepository(TeamMember).delete({ teamId: team.id, participantId: member.id });
    await db.getRepository(Cohort).update(cohort.id, { teamSizeMax: cohortMaximum });
    await pending(); const candidate = await person();
    const preview = await formation.runTeamFormation(cohort.id, { participantIds: [candidate.id], config: { matchingScope: 'backfill', teamSizeMax: previewMaximum } });
    expect(preview.proposedBackfills).toEqual([]); expect(preview.warnings.join()).toContain('already reserve all 4 places');
  });
  it("rechecks reservations if a new join request fills the last place after a formation preview", async () => {
    const candidate = await person();
    const preview = await formation.runTeamFormation(cohort.id, { config: { matchingScope: 'backfill' } });
    expect(preview.proposedBackfills[0].participantIdsToAdd).toContain(candidate.id);
    const laterApplicant = await person(); await teams.joinByInviteCode(team.inviteCode, laterApplicant.id);
    await expect(formation.finalizeTeamFormation(cohort.id, { previewId: preview.previewId })).rejects.toThrow('pending requests already reserve');
    expect(await db.getRepository(TeamMember).findOneBy({ participantId: candidate.id })).toBeNull();
    expect((await teams.findOne(team.id)).members).toHaveLength(5);
  });
  it("frees cleared applicants to request another team without changing their eligibility data", async () => {
    const request = await pending();
    const before = await db.getRepository(Participant).findOneByOrFail({ id: request.participantId });
    await close();
    expect(await db.getRepository(Participant).findOneByOrFail({ id: request.participantId })).toEqual(before);
    const anotherLead = await person();
    const another = await db.getRepository(Team).save({ cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID() });
    await db.getRepository(TeamMember).save({ teamId: another.id, participantId: anotherLead.id, role: TeamRole.LEAD, status: TeamMemberStatus.CONFIRMED });
    await teams.joinByInviteCode(another.inviteCode, request.participantId);
    expect(await db.getRepository(TeamMember).findOneByOrFail({ participantId: request.participantId })).toMatchObject({ teamId: another.id, status: TeamMemberStatus.PENDING });
  });
  it("rolls request deletion back if the recruitment change cannot be saved", async () => {
    const request = await pending();
    const constraint = 'recruitment_test_' + randomUUID().replace(/-/g, '');
    await db.query(`ALTER TABLE teams ADD CONSTRAINT ${constraint} CHECK (recruitment_open OR id <> '${team.id}'::uuid)`);
    try { await expect(close()).rejects.toThrow(); }
    finally { await db.query(`ALTER TABLE teams DROP CONSTRAINT ${constraint}`); }
    expect((await teams.findOne(team.id)).recruitmentOpen).toBe(true);
    expect(await db.getRepository(TeamMember).findOneBy({ id: request.id })).not.toBeNull();
  });
  it("does not remove a confirmed member or resurrect a request when approval races marking the team complete", async () => {
    const request = await pending();
    const beforeIds = (await teams.findOne(team.id)).members.filter(row => row.status === TeamMemberStatus.CONFIRMED).map(row => row.id);
    const outcomes = await Promise.allSettled([close(), teams.confirmPendingMember(team.id, request.id, lead.id)]);
    expect(outcomes[0].status).toBe('fulfilled');
    const current = await teams.findOne(team.id);
    expect(current.recruitmentOpen).toBe(false); expect(current.members.every(row => row.status === TeamMemberStatus.CONFIRMED)).toBe(true);
    expect(current.members.map(row => row.id)).toEqual(expect.arrayContaining(beforeIds));
    expect(current.members.length).toBeLessThanOrEqual(5);
  });
  it("refuses a stale backfill preview if the lead closes recruitment before staff finalize", async () => {
    const candidate = await person();
    const preview = await formation.runTeamFormation(cohort.id, { config: { matchingScope: 'backfill' } });
    expect(preview.proposedBackfills[0].participantIdsToAdd).toContain(candidate.id);
    await close();
    await expect(formation.finalizeTeamFormation(cohort.id, { previewId: preview.previewId })).rejects.toThrow('marked complete');
    expect(await db.getRepository(TeamMember).findOneBy({ participantId: candidate.id })).toBeNull();
  });
  it("serializes a racing join behind closure so a stale invitation code cannot create another request", async () => {
    const candidate = await person();
    const lock = db.createQueryRunner(); await lock.connect(); await lock.startTransaction();
    try {
      await lock.query('SELECT id FROM teams WHERE id=$1 FOR UPDATE', [team.id]);
      const joining = teams.joinByInviteCode(team.inviteCode, candidate.id);
      await lock.manager.update(Team, team.id, { recruitmentOpen: false });
      await lock.commitTransaction();
      await expect(joining).rejects.toThrow('marked complete');
    } finally { if (lock.isTransactionActive) await lock.rollbackTransaction(); await lock.release(); }
    expect(await db.getRepository(TeamMember).findOneBy({ participantId: candidate.id })).toBeNull();
  });
  it("keeps brief assignment independent of recruitment closure", async () => {
    const brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: 'Synthetic challenge', description: 'Test', problemStatement: 'Test', expectedOutcomes: 'Test', problemCountry: 'Ghana', status: BriefStatus.APPROVED });
    await close();
    const assigned = await teams.assignBrief(team.id, brief.id);
    expect(assigned).toMatchObject({ recruitmentOpen: false, briefId: brief.id });
  });
});
