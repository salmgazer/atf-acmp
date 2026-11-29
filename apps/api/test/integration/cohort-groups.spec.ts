import { Stage } from "@/database/entities/stage.entity";
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import * as path from 'path';
import { Cohort } from '@/database/entities/cohort.entity';
import { Participant } from '@/database/entities/participant.entity';
import { Team, TeamMember, TeamMemberStatus, TeamRole, TeamInvitation } from '@/database/entities/team.entity';
import { ParticipantsService } from '@/modules/participants/participants.service';
import { TeamsService } from '@/modules/teams/teams.service';

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)('Cohort groups in PostgreSQL', () => {
  let db: DataSource;
  let cohort: Cohort;
  let participants: ParticipantsService;
  let teams: TeamsService;
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !['localhost', '127.0.0.1', 'postgres'].includes(url.hostname)) throw new Error('A disposable local regression database is required');
    db = new DataSource({ type: 'postgres', url: databaseUrl, entities: [path.join(__dirname, '../../src/database/entities/*.entity.ts')], migrations: [path.join(__dirname, '../../src/database/migrations/*.ts')], synchronize: false });
    await db.initialize();
    await db.runMigrations();
    cohort = await db.getRepository(Cohort).save({ name: 'Groups regression', groups: ['North', 'South'], teamSizeMax: 5, status: "active" as any });
    await configureStages(cohort);
    participants = new ParticipantsService(db.getRepository(Participant), db.getRepository('ParticipantPreference') as any, db.getRepository(Cohort), {} as any, {} as any, new ConfigService(), {} as any);
    teams = Object.assign(Object.create(TeamsService.prototype), {
      logger: new Logger('Groups regression'),
      oneSignalService: { sendToExternalUserIds: async () => ({ success: true }) },
      emailService: new Proxy({}, { get: () => async () => {} }), notificationTriggersService: new Proxy({}, { get: () => async () => {} }),
      teamRepository: db.getRepository(Team), memberRepository: db.getRepository(TeamMember), invitationRepository: db.getRepository(TeamInvitation), participantRepository: db.getRepository(Participant), cohortRepository: db.getRepository(Cohort), chatChannelRepository: db.getRepository('ChatChannel'), channelMemberRepository: db.getRepository('ChannelMember'),
    });
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  async function configureStages(c: Cohort) {
    const joining = await db.getRepository(Stage).save({ cohortId: c.id, number: 91, name: "Team joining", deadline: new Date(Date.now() + 7 * 86400000) });
    const certification = await db.getRepository(Stage).save({ cohortId: c.id, number: 92, name: "Learning certification", deadline: new Date(Date.now() + 21 * 86400000) });
    await db.getRepository(Cohort).update(c.id, { teamJoiningStageId: joining.id, learningCertificationStageId: certification.id });
    Object.assign(c, { teamJoiningStageId: joining.id, learningCertificationStageId: certification.id });
  }
  function row() { const id = randomUUID(); return { participantId: id, email: id + '@example.test', firstName: 'Group', lastName: 'Test', country: 'GH' }; }
  async function person(group: string | null, targetCohort = cohort) {
    const p = await db.getRepository(Participant).save({ ...row(), cohortId: targetCohort.id, group, status: "ready" as any, onboardingComplete: true, learningHalfwayReached: true });
    await db.getRepository("ParticipantPreference").save({ participantId: p.id, matchingProfileCompletedAt: new Date() }); return p;
  }
  async function team(group: string) { return db.getRepository(Team).save({ name: randomUUID(), inviteCode: randomUUID(), cohortId: cohort.id, group }); }

  it('requires a cohort group for single creation and bulk import before saving any row', async () => {
    const data = row();
    await expect(participants.create({ ...data, cohortId: cohort.id })).rejects.toThrow('Select a group');
    for (const group of [undefined, 'Foreign']) await expect(participants.bulkImport({ cohortId: cohort.id, group, participants: [data], sendWelcomeEmail: false })).rejects.toThrow('Select a group');
    expect(await db.getRepository(Participant).countBy({ email: data.email })).toBe(0);
  });
  it('assigns every imported participant the selected canonical group and filters by it', async () => {
    const rows = [row(), row()];
    const result = await participants.bulkImport({ cohortId: cohort.id, group: ' north ', participants: rows, sendWelcomeEmail: false });
    expect(result.successCount).toBe(2);
    const found = await participants.findAll({ cohortId: cohort.id, group: 'North' });
    expect(found.data.map(p => p.email)).toEqual(expect.arrayContaining(rows.map(p => p.email)));
    expect(found.data.every(p => p.group === 'North')).toBe(true);
    expect((await participants.findAll({ cohortId: cohort.id, ungrouped: true })).total).toBe(0);
  });
  it('creates untagged teams and ignores legacy team group filters', async () => {
    const lead = await person('South');
    const created = await teams.create({ name: 'Manual grouped team', cohortId: cohort.id, creatorId: lead.id });
    expect(created.group).toBeNull();
    expect(created.members[0].participantId).toBe(lead.id);
    expect((await teams.findAll({ cohortId: cohort.id, group: 'North' })).data.some(t => t.id === created.id)).toBe(true);
    expect((await teams.findAll({ cohortId: cohort.id, group: 'South' })).data.some(t => t.id === created.id)).toBe(true);
  });
  it('supports staff additions, join requests, invitations and acceptance across import batches', async () => {
    const t = await team('North'), lead = await person('North');
    await db.getRepository(TeamMember).save({ teamId: t.id, participantId: lead.id, role: TeamRole.LEAD });
    const added = await person('South'), joining = await person('South'), invited = await person('South');
    await expect(teams.addMember(t.id, { participantId: added.id })).resolves.toMatchObject({ participantId: added.id, status: TeamMemberStatus.CONFIRMED });
    await teams.joinByInviteCode(t.inviteCode, joining.id);
    expect(await db.getRepository(TeamMember).findOneBy({ participantId: joining.id })).toMatchObject({ status: TeamMemberStatus.PENDING });
    const invitation = await teams.sendInvitation(t.id, { participantId: invited.id, invitedBy: lead.id });
    await teams.acceptInvitation(invitation.id);
    expect(await db.getRepository(TeamMember).findOneBy({ participantId: invited.id })).toMatchObject({ status: TeamMemberStatus.CONFIRMED });
  });
  it.each([TeamMemberStatus.PENDING, TeamMemberStatus.CONFIRMED])('allows cross-batch %s memberships and batch corrections without moving teams', async status => {
    const t = await team('North'), p = await person('South');
    await expect(db.getRepository(TeamMember).save({ teamId: t.id, participantId: p.id, status })).resolves.toBeDefined();
    await expect(participants.assignGroup(p.id, 'North')).resolves.toMatchObject({ group: 'North' });
    await expect(db.getRepository(Participant).update(p.id, { group: 'South' })).resolves.toBeDefined();
    expect(await db.getRepository(TeamMember).findOneBy({ participantId: p.id })).toMatchObject({ teamId: t.id });
  });
  it('keeps participant batch validity and labels independent of teams', async () => {
    await person('South');
    await expect(db.getRepository(Cohort).update(cohort.id, { groups: ['North'] })).rejects.toThrow('cannot be removed');
    await expect(person('Foreign')).rejects.toThrow('belong to their cohort');
    await expect(db.getRepository(Participant).save({ ...row(), cohortId: cohort.id })).rejects.toThrow('group is required');
    await expect(db.getRepository(Team).save({ name: randomUUID(), inviteCode: randomUUID(), cohortId: cohort.id })).resolves.toBeDefined();
  });
  it('allows deleting a batch label used only by historical team metadata', async () => {
    const c = await db.getRepository(Cohort).save({ name: 'Batch metadata regression', groups: ['Old import', 'Current import'] });
    const p = await person('Old import', c);
    const t = await db.getRepository(Team).save({ name: 'Historical team label', cohortId: c.id, group: 'Old import', inviteCode: randomUUID() });
    await db.getRepository(TeamMember).save({ teamId: t.id, participantId: p.id, role: TeamRole.LEAD });
    await db.getRepository(Participant).update(p.id, { group: 'Current import' });
    await expect(db.getRepository(Cohort).update(c.id, { groups: ['Current import'] })).resolves.toBeDefined();
    expect((await db.getRepository(Team).findOneByOrFail({ id: t.id })).group).toBe('Old import');
    expect((await db.getRepository(Participant).findOneByOrFail({ id: p.id })).group).toBe('Current import');
  });
  it('admits legacy participants without a batch and allows staff to label them after joining', async () => {
    const c = await db.getRepository(Cohort).save({ name: 'Legacy cohort', status: 'active' as any });
    await configureStages(c);
    const p = await person(null, c);
    await db.getRepository(Cohort).update(c.id, { groups: ['North'] });
    const created = await teams.create({ name: 'Legacy ungrouped team', cohortId: c.id, creatorId: p.id });
    expect(created.group).toBeNull();
    expect((await participants.assignGroup(p.id, 'North')).group).toBe('North');
    expect((await teams.findOne(created.id)).members[0].participantId).toBe(p.id);
  });
  it('restores an imported participant into the newly selected group', async () => {
    const p = await person('North');
    await db.getRepository(Participant).softDelete(p.id);
    const result = await participants.bulkImport({ cohortId: cohort.id, group: 'South', participants: [{ ...row(), participantId: p.participantId, email: p.email }], sendWelcomeEmail: false });
    expect(result.successCount).toBe(1);
    expect((await db.getRepository(Participant).findOneByOrFail({ id: p.id })).group).toBe('South');
  });
});
