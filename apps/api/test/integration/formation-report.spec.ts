import 'reflect-metadata';
import path from 'path';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';
import { Cohort, CohortStatus } from '@/database/entities/cohort.entity';
import { Participant, ParticipantPreference, ParticipantStatus } from '@/database/entities/participant.entity';
import { Team, TeamMember, TeamRole, TeamMemberStatus } from '@/database/entities/team.entity';
import { FormationReportService } from '@/modules/matching/formation-report.service';
import { FormationReportController } from '@/modules/matching/formation-report.controller';
import { TeamFormationService } from '@/modules/matching/team-formation.service';

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)('Formation report HTTP and PostgreSQL', () => {
  let db: DataSource, app: INestApplication, url: string, cohort: Cohort, lead: Participant, pending: Participant[], free: Participant, imported: Participant;
  const clearFormationPreviewCache = jest.fn(async (_cohortId: string) => undefined);
  beforeAll(async () => {
    const parsed = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(parsed.pathname) || !['localhost', '127.0.0.1'].includes(parsed.hostname)) throw new Error('Disposable local database required');
    db = await new DataSource({ type: 'postgres', url: databaseUrl, entities: [path.join(__dirname, '../../src/database/entities/*.entity.ts')], migrations: [path.join(__dirname, '../../src/database/migrations/*.ts')] }).initialize();
    await db.runMigrations();
    const module = await Test.createTestingModule({ controllers: [FormationReportController], providers: [FormationReportService, { provide: DataSource, useValue: db }, { provide: TeamFormationService, useValue: { getTeamFormationPreview: async () => null, clearFormationPreviewCache } }] })
      .overrideGuard(JwtAuthGuard).useValue({ canActivate: (ctx: any) => { const req = ctx.switchToHttp().getRequest(); req.user = { id: 'synthetic', role: req.headers['x-test-role'] }; return !!req.user.role; } }).compile();
    app = module.createNestApplication(); app.setGlobalPrefix('api'); app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.listen(0, '127.0.0.1'); url = await app.getUrl();
    cohort = await db.getRepository(Cohort).save({ name: 'Synthetic follow-up cohort', status: CohortStatus.ACTIVE, stageTimingMode: 'rolling', formationOpen: true });
    async function person(status = ParticipantStatus.READY, fullTeam = false) {
      const p = await db.getRepository(Participant).save({ participantId: randomUUID(), email: randomUUID()+'@example.test', firstName: 'Synthetic', lastName: 'Learner', country: 'Ghana', cohortId: cohort.id, status, onboardingComplete: status !== ParticipantStatus.IMPORTED, learningHalfwayReached: true });
      if (status !== ParticipantStatus.IMPORTED) await db.getRepository(ParticipantPreference).save({ participantId: p.id, matchingProfileCompletedAt: new Date(), teamStatus: fullTeam ? 'full_team' : 'need_team' });
      return p;
    }
    lead = await person(ParticipantStatus.ASSIGNED); pending = [await person(), await person()]; free = await person(ParticipantStatus.READY, true); imported = await person(ParticipantStatus.IMPORTED);
    const team = await db.getRepository(Team).save({ name: 'Synthetic review team', cohortId: cohort.id, inviteCode: randomUUID() });
    await db.getRepository(TeamMember).save([{ teamId: team.id, participantId: lead.id, role: TeamRole.LEAD, status: TeamMemberStatus.CONFIRMED }, ...pending.map(p => ({ teamId: team.id, participantId: p.id, role: TeamRole.MEMBER, status: TeamMemberStatus.PENDING, joinedAt: new Date(Date.now()-10*86400000) }))]);
    const unrelated = await db.getRepository(Cohort).save({ name: 'Foreign cohort' });
    await db.getRepository(Participant).save({ participantId: randomUUID(), email: 'foreign-'+randomUUID()+'@example.test', firstName: 'Foreign', lastName: 'Hidden', country: 'Nigeria', cohortId: unrelated.id, status: ParticipantStatus.READY });
  }, 120000);
  afterAll(async () => { await app?.close(); if (db?.isInitialized) await db.destroy(); });
  const get = (suffix = '', role = 'program_manager') => fetch(`${url}/api/admin/cohorts/${cohort.id}/matching/formation/report${suffix}`, { headers: { 'x-test-role': role } });
  it('returns cohort-scoped, exclusive counts with contact links and no participant mutations', async () => {
    const before = await db.getRepository(Participant).findOneByOrFail({ id: pending[0].id });
    const r = await get('?limit=1'); expect(r.status).toBe(200); expect(r.headers.get('cache-control')).toBe('no-store'); const report = await r.json();
    expect(report.summary).toMatchObject({ totalParticipants: 5, confirmedParticipants: 1, scopeTotal: 3, readyAwaitingApproval: 2, readyWithoutMembership: 1 });
    expect(report.data).toHaveLength(1); expect(report.data[0].team.lead).toMatchObject({ id: lead.id, email: lead.email });
    expect(JSON.stringify(report)).not.toContain('foreign-'); expect((await db.getRepository(Participant).findOneByOrFail({ id: pending[0].id })).updatedAt).toEqual(before.updatedAt);
    const all = await (await get('?scope=all')).json(); expect(all.summary.scopeTotal).toBe(4); expect(all.data.some((p: any) => p.participant.id === imported.id && p.reason === 'onboarding_incomplete')).toBe(true);
  });
  it('exports all filtered participants across pages and one lead row per team', async () => {
    const participants = await (await get('/export?reason=pending_approval&limit=1')).json(); expect(participants.total).toBe(2); expect(participants.csv).toContain(pending[0].participantId); expect(participants.csv).toContain(pending[1].participantId); expect(participants.csv).toContain(lead.email);
    const contacts = await (await get('/export?reason=pending_approval&format=leads&limit=1')).json(); expect(contacts.total).toBe(1); expect(contacts.csv).toContain(lead.email);
    const full = await (await get('?reason=full_team')).json(); expect(full.data.map((p: any) => p.participant.id)).toEqual([free.id]);
    const none = await (await get('?country=Nigeria')).json(); expect(none.summary.filteredTotal).toBe(0);
  });
  it('enforces role and query validation for contact report and exports', async () => {
    for (const endpoint of ['', '/export']) for (const role of ['participant', 'mentor', 'organization', 'viewer', 'evaluator']) expect((await get(endpoint, role)).status).toBe(403);
    for (const query of ['?scope=bad', '?reason=bad', '?limit=0', '?page=0', '?search='+encodeURIComponent('x'.repeat(201))]) expect((await get(query)).status).toBe(400);
    expect((await fetch(`${url}/api/admin/cohorts/${randomUUID()}/matching/formation/report`, { headers: { 'x-test-role': 'program_manager' } })).status).toBe(404);
  });
  it('previews and releases only cohort requests old enough for the cutoff', async () => {
    const memberships = db.getRepository(TeamMember);
    await memberships.update({ participantId: pending[1].id }, { joinedAt: new Date(Date.now() - 6 * 86400000) });
    const foreign = await db.getRepository(Participant).findOneByOrFail({ firstName: 'Foreign' });
    const foreignTeam = await db.getRepository(Team).save({ name: 'Foreign team', cohortId: foreign.cohortId, inviteCode: randomUUID() });
    const foreignRequest = await memberships.save({ teamId: foreignTeam.id, participantId: foreign.id, status: TeamMemberStatus.PENDING, joinedAt: new Date(0) });
    const release = (body: object, role = 'program_manager') => fetch(`${url}/api/admin/cohorts/${cohort.id}/matching/formation/report/pending-release`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-test-role': role }, body: JSON.stringify(body),
    });

    const preview = await get('/pending-release?minWaitingDays=7');
    expect(preview.headers.get('cache-control')).toBe('no-store');
    expect(await preview.json()).toEqual({ eligible: 1 });
    expect((await release({ minWaitingDays: 0 }, 'viewer')).status).toBe(403);
    for (const invalid of [{}, { minWaitingDays: -1 }, { minWaitingDays: 0.5 }, { minWaitingDays: '7' }]) {
      expect((await release(invalid)).status).toBe(400);
    }

    expect(await (await release({ minWaitingDays: 7 })).json()).toEqual({ released: 1, minWaitingDays: 7 });
    expect(clearFormationPreviewCache).toHaveBeenCalledWith(cohort.id);
    expect(await memberships.findOneBy({ participantId: pending[0].id })).toBeNull();
    expect(await memberships.findOneBy({ participantId: pending[1].id })).toMatchObject({ status: 'pending' });
    expect(await memberships.findOneBy({ participantId: lead.id })).toMatchObject({ status: 'confirmed' });
    expect(await memberships.findOneBy({ id: foreignRequest.id })).toMatchObject({ status: 'pending' });
    const ready = await (await get('?reason=ready_to_match')).json();
    expect(ready.data.map((row: any) => row.participant.id)).toContain(pending[0].id);
    expect(await (await release({ minWaitingDays: 7 })).json()).toMatchObject({ released: 0 });
    expect(await (await release({ minWaitingDays: 0 })).json()).toMatchObject({ released: 1 });
  });
});
