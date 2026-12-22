import 'reflect-metadata';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { Cohort, CohortStatus } from '@/database/entities/cohort.entity';
import { Team, TeamMember } from '@/database/entities/team.entity';
import { Participant } from '@/database/entities/participant.entity';
import { User } from '@/database/entities/user.entity';
import { Brief, BriefStatus } from '@/database/entities/brief.entity';
import { Stage, Submission, SubmissionStatus } from '@/database/entities/stage.entity';
import { Mentor, MentorStatus, MentorAssignment, MentorClaim, MentorClaimStatus, MentorSession, MentorPayment, ScheduledSession, ScheduledSessionStatus, MentorAvailability, MentorAvailabilityException } from '@/database/entities/mentor.entity';
import { MentorClaimsService } from '@/modules/mentors/mentor-claims.service';
import { MentorsService } from '@/modules/mentors/mentors.service';
import { mentorConnectionCounts } from '@/common/services/mentor-capacity';

const url = process.env.ACMP_TEST_DATABASE_URL;
(url ? describe : describe.skip)('One configured mentor capacity', () => {
  let admin: DataSource, databaseName: string;
  let db: DataSource, cohort: Cohort, mentor: Mentor, lead: Participant, brief: Brief, stage: Stage, claims: MentorClaimsService, staff: MentorsService;
  let legacyMentorId: string;
  beforeAll(async () => {
    const target = new URL(url!); if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(target.pathname) || !['localhost', '127.0.0.1'].includes(target.hostname)) throw Error('Disposable local database required');
    target.pathname = '/postgres'; admin = await new DataSource({ type: 'postgres', url: target.toString() }).initialize();
    databaseName = `acmp_regression_mentor_capacity_${randomUUID().replace(/-/g, '').slice(0, 10)}_test`;
    await admin.query(`CREATE DATABASE "${databaseName}"`); target.pathname = '/' + databaseName;
    db = await new DataSource({ type: 'postgres', url: target.toString(), entities: [path.join(__dirname, '../../src/database/entities/*.entity.ts')], migrations: [path.join(__dirname, '../../src/database/migrations/*.ts')] }).initialize();
    const migrationIndex = db.migrations.findIndex(m => m.constructor.name === 'UnifiedMentorCapacity1797948000000');
    if (migrationIndex < 0) throw Error('Capacity migration was not discovered');
    // Seed the old three-claim/six-team mismatch before applying its correction.
    const [migration] = db.migrations.splice(migrationIndex, 1); await db.runMigrations();
    const c = await db.manager.save(Cohort, { name: randomUUID(), status: CohortStatus.ACTIVE });
    const m = await db.manager.save(Mentor, { cohortId: c.id, email: `${randomUUID()}@example.test`, firstName: 'Legacy', lastName: 'Synthetic', maxTeams: 6, maxClaims: 3, status: MentorStatus.ACTIVE }); legacyMentorId = m.id;
    for (let i = 0; i < 3; i++) { const t = await db.manager.save(Team, { cohortId: c.id, name: randomUUID(), inviteCode: randomUUID() }); await db.manager.save(MentorClaim, { teamId: t.id, mentorId: m.id, claimedBy: randomUUID(), status: MentorClaimStatus.ACTIVE, expiresAt: new Date('2040-01-01') }); }
    db.migrations.push(migration); await db.runMigrations();
    claims = new MentorClaimsService(db.getRepository(Mentor), db.getRepository(MentorClaim), db.getRepository(ScheduledSession), db.getRepository(Team), db.getRepository(Stage), db.getRepository(Submission), db.getRepository(MentorAvailability), db.getRepository(MentorAvailabilityException), { isReady: () => false } as any, {} as any, {} as any);
    staff = new MentorsService(db.getRepository(Mentor), db.getRepository(MentorAssignment), db.getRepository(MentorSession), db.getRepository(ScheduledSession), db.getRepository(MentorPayment), db.getRepository(Team), db.getRepository(Cohort), db.getRepository(User), db.getRepository(TeamMember), {} as any, {} as any, {} as any, new ConfigService(), {} as any);
  }, 120000);
  afterAll(async () => { await db?.destroy(); if (admin?.isInitialized) { if (databaseName) await admin.query(`DROP DATABASE "${databaseName}"`); await admin.destroy(); } });
  beforeEach(async () => {
    cohort = await db.manager.save(Cohort, { name: randomUUID(), status: CohortStatus.ACTIVE });
    brief = await db.manager.save(Brief, { cohortId: cohort.id, title: 'Synthetic', description: 'Synthetic', problemStatement: 'Synthetic', expectedOutcomes: 'Synthetic', status: BriefStatus.APPROVED });
    stage = await db.manager.save(Stage, { cohortId: cohort.id, workflowKey: 'proposal', number: 3, name: 'Proposal', deadline: new Date('2040-01-01'), isActive: true, requiresAiEvaluation: false });
    mentor = await db.manager.save(Mentor, { cohortId: cohort.id, email: `${randomUUID()}@example.test`, firstName: 'Synthetic', lastName: 'Mentor', maxTeams: 6, status: MentorStatus.ACTIVE });
    lead = await db.manager.save(Participant, { cohortId: cohort.id, participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: 'Synthetic', lastName: 'Lead', country: 'Ghana' });
    await db.manager.save(MentorAvailability, { mentorId: mentor.id, dayOfWeek: 1, startTime: '10:00', endTime: '17:00', timezone: 'UTC' });
  });
  const newTeam = async () => {
    const t = await db.manager.save(Team, { cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID(), briefId: brief.id, registeredAt: new Date() });
    await db.manager.save(Submission, { teamId: t.id, stageId: stage.id, content: { briefId: brief.id }, status: SubmissionStatus.APPROVED, submittedAt: new Date(), approvedAt: new Date() });
    return t;
  };
  const claim = (t: Team, m = mentor) => db.manager.save(MentorClaim, { mentorId: m.id, teamId: t.id, claimedBy: lead.id, status: MentorClaimStatus.ACTIVE, expiresAt: new Date('2040-01-01') });
  const count = async (id = mentor.id) => (await mentorConnectionCounts(db.manager, [id])).get(id);
  it('backfills the old cap without changing chosen capacity or active connections', async () => {
    const m = await db.manager.findOneByOrFail(Mentor, { id: legacyMentorId });
    expect(m.maxTeams).toBe(6); expect(m.maxClaims).toBe(6); expect(await count(m.id)).toBe(3);
  });
  it('allows a fourth claim through browsing, eligibility, service and database when capacity is six', async () => {
    for (let i = 0; i < 3; i++) await claim(await newTeam());
    const t = await newTeam();
    expect((await claims.browseMentors({}, t.id)).data[0]).toMatchObject({ isAvailable: true, availableClaimSlots: 3 });
    expect(await claims.checkClaimEligibility(t.id, mentor.id)).toMatchObject({ eligible: true, mentorHasCapacity: true });
    await expect(claims.claimMentor(t.id, { mentorId: mentor.id }, lead.id)).resolves.toMatchObject({ mentorId: mentor.id });
    expect(await count()).toBe(4);
  });
  it('counts claims and staff assignments together, without counting the same team twice', async () => {
    const shared = await newTeam(); await claim(shared); await db.manager.save(MentorAssignment, { mentorId: mentor.id, teamId: shared.id });
    const other = await newTeam(); await db.manager.save(MentorAssignment, { mentorId: mentor.id, teamId: other.id });
    expect(await count()).toBe(2);
    const hydrated = await db.manager.findOneOrFail(Mentor, { where: { id: mentor.id }, relations: ['claims', 'assignments'] });
    expect(hydrated.assignedTeamsCount).toBe(2); expect(hydrated.availableClaimSlots).toBe(4);
    expect((await staff.getCapacityList(cohort.id))[0]).toMatchObject({ maxTeams: 6, assignedTeams: 2, availableSlots: 4 });
    expect(await staff.getStatistics(cohort.id)).toMatchObject({ totalCapacity: 6, assignedTeams: 2, availableSlots: 4 });
    expect((await staff.findAll({ cohortId: cohort.id, hasCapacity: true })).total).toBe(1);
  });
  it('enforces the configured cap across concurrent claims and staff assignments', async () => {
    await db.manager.update(Mentor, mentor.id, { maxTeams: 4 });
    const teams = await Promise.all(Array.from({ length: 12 }, () => newTeam()));
    const attempts = await Promise.allSettled(teams.map((t, i) => i % 2 ? claim(t) : db.manager.save(MentorAssignment, { mentorId: mentor.id, teamId: t.id })));
    expect(attempts.filter(a => a.status === 'fulfilled')).toHaveLength(4); expect(await count()).toBe(4);
    const extra = await newTeam();
    expect((await claims.checkClaimEligibility(extra.id, mentor.id)).mentorHasCapacity).toBe(false);
    expect((await claims.browseMentors({}, extra.id)).data[0]).toMatchObject({ isAvailable: false, availableClaimSlots: 0 });
    await expect(staff.assignToTeam(mentor.id, { teamId: extra.id })).rejects.toThrow('capacity');
    expect((await staff.findAll({ cohortId: cohort.id, hasCapacity: false })).total).toBe(1);
  });
  it('uses changed capacity immediately and keeps the deprecated column mirrored for old API instances', async () => {
    for (let i = 0; i < 4; i++) await claim(await newTeam());
    await db.manager.update(Mentor, mentor.id, { maxTeams: 4 });
    expect((await claims.browseMentors({}, (await newTeam()).id)).data[0].isAvailable).toBe(false);
    await db.manager.update(Mentor, mentor.id, { maxTeams: 10, maxClaims: 1 });
    expect((await db.manager.findOneByOrFail(Mentor, { id: mentor.id })).maxClaims).toBe(10);
    expect((await claims.browseMentors({}, (await newTeam()).id)).data[0].availableClaimSlots).toBe(6);
  });
  it('releases capacity when claims or assignments end or are soft-deleted', async () => {
    const a = await claim(await newTeam());
    const b = await db.manager.save(MentorAssignment, { mentorId: mentor.id, teamId: (await newTeam()).id });
    await db.manager.update(MentorClaim, a.id, { status: MentorClaimStatus.COMPLETED }); expect(await count()).toBe(1);
    await db.manager.softDelete(MentorAssignment, b.id); expect(await count()).toBe(0);
  });
  it('retains the three-session cap per claim while permitting more than three sessions for the mentor', async () => {
    const t = await newTeam(), c = await claim(t);
    const booking = (hour: number) => ({ mentorId: mentor.id, teamId: t.id, claimId: c.id, bookedBy: lead.id, sessionNumber: hour - 9, scheduledAt: new Date(`2040-01-01T${hour}:00:00Z`), durationMinutes: 45, question: 'Synthetic', status: ScheduledSessionStatus.SCHEDULED });
    for (const h of [10, 11, 12]) await db.manager.save(ScheduledSession, booking(h));
    await expect(db.manager.save(ScheduledSession, booking(13))).rejects.toThrow('three sessions');
    const t2 = await newTeam(), c2 = await claim(t2);
    await expect(db.manager.save(ScheduledSession, { ...booking(13), teamId: t2.id, claimId: c2.id, sessionNumber: 1 })).resolves.toBeTruthy();
    await expect(db.manager.save(ScheduledSession, { ...booking(12), teamId: t2.id, claimId: c2.id, sessionNumber: 2 })).rejects.toThrow();
  });
  it('uses configured capacity for a mentor swap beyond three target claims', async () => {
    const target = await db.manager.save(Mentor, { cohortId: cohort.id, email: `${randomUUID()}@example.test`, firstName: 'Synthetic', lastName: 'Swap', maxTeams: 6, status: MentorStatus.ACTIVE });
    for (let i = 0; i < 3; i++) await claim(await newTeam(), target);
    const t = await newTeam(), current = await claim(t); await db.manager.update(MentorClaim, current.id, { sessionCount: 1 });
    await expect(claims.swapMentor(t.id, { newMentorId: target.id }, lead.id)).resolves.toMatchObject({ mentorId: target.id });
    expect(await count(target.id)).toBe(4);
  });
  it('preserves existing connections when capacity is reduced but refuses additional teams', async () => {
    const existing = await claim(await newTeam()); await claim(await newTeam());
    const assigned = await db.manager.save(MentorAssignment, { mentorId: mentor.id, teamId: (await newTeam()).id });
    await db.manager.update(Mentor, mentor.id, { maxTeams: 1 });
    await expect(db.manager.update(MentorClaim, existing.id, { sessionCount: 1 })).resolves.toBeTruthy();
    await expect(db.manager.update(MentorAssignment, assigned.id, { notes: 'Existing support continues' })).resolves.toBeTruthy();
    await expect(claim(await newTeam())).rejects.toThrow('capacity'); expect(await count()).toBe(3);
  });
  it('has no schema drift after both new migrations', async () => { expect((await db.driver.createSchemaBuilder().log()).upQueries.map(q => q.query)).toEqual([]); });
});
