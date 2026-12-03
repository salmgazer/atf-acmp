import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Reflector } from '@nestjs/core';
import { FORMATION_REPORT_REASONS } from '@acmp/shared';
import { RolesGuard } from '@/auth/guards/roles.guard';
import { Participant, ParticipantPreference, ParticipantStatus } from '@/database/entities/participant.entity';
import { Cohort, CohortStatus } from '@/database/entities/cohort.entity';
import { Team, TeamMember, TeamMemberStatus, TeamRole, TeamStatus } from '@/database/entities/team.entity';
import { FormationReportController } from './formation-report.controller';
import { FormationReportQueryDto } from './dto/formation-report.dto';
import { buildFormationReport, formationReportCsv } from './formation-report.service';

const now = new Date('2026-11-29T09:22:00Z'), ago = (days: number) => new Date(now.getTime() - days * 86400000);
const cohort = Object.assign(new Cohort(), { id: 'cohort', name: 'Synthetic cohort', status: CohortStatus.ACTIVE, stageTimingMode: 'rolling', formationOpen: true, updatedAt: ago(1), teamRuleDeadlineVersion: 'current' });
const person = (id: string, changes: Partial<Participant> = {}) => Object.assign(new Participant(), { id, participantId: 'TEST-'+id, firstName: 'Synthetic', lastName: id, email: id+'@example.test', cohortId: cohort.id, country: 'Ghana', group: 'Batch A', status: ParticipantStatus.READY, onboardingComplete: true, learningHalfwayReached: true, updatedAt: ago(1),
  preference: Object.assign(new ParticipantPreference(), { updatedAt: ago(1), matchingProfileCompletedAt: ago(2), teamStatus: 'need_team', preferredRole: 'builder', crossCountryWilling: true }), ...changes });
const team = Object.assign(new Team(), { id: 'team', cohortId: cohort.id, name: 'Synthetic team', status: TeamStatus.FORMING });
const membership = (p: Participant, status = TeamMemberStatus.PENDING, t = team, role = TeamRole.MEMBER) => Object.assign(new TeamMember(), { id: 'member-'+p.id, participantId: p.id, teamId: t.id, team: t, status, role, joinedAt: ago(8) });
const run = (participants: Participant[], memberships: TeamMember[] = [], filters = {}, preview: any = null) => buildFormationReport({ cohort, participants, memberships, preview, now }, filters);

describe('Formation follow-up report', () => {
  it('does not describe a stale backfill as current after the lead closes recruitment', () => {
    const lead = person('complete-lead', { status: ParticipantStatus.ASSIGNED }), candidate = person('candidate');
    const closedTeam = { ...team, recruitmentOpen: false } as Team;
    const preview = { cohortId: cohort.id, deadlineVersion: 'current', generatedAt: now, sourceVersions: {}, proposedTeams: [], proposedBackfills: [{ teamId: team.id, participantIdsToAdd: [candidate.id] }], unassignedParticipantIds: [], configUsed: {} };
    const result = run([lead, candidate], [membership(lead, TeamMemberStatus.CONFIRMED, closedTeam, TeamRole.LEAD)], {}, preview);
    expect(result.report.preview?.usable).toBe(false); expect(result.rows[0].reason).toBe('ready_to_match');
  });
  it('reconciles the 536 Ready records into 473 pending approvals and 63 Full team exclusions', () => {
    const lead = person('lead', { status: ParticipantStatus.ASSIGNED });
    const pending = Array.from({ length: 473 }, (_, i) => person('pending-'+i));
    const free = Array.from({ length: 63 }, (_, i) => person('free-'+i, { preference: { ...person('x').preference, teamStatus: 'full_team' } as ParticipantPreference }));
    const result = run([lead, ...pending, ...free], [membership(lead, TeamMemberStatus.CONFIRMED, team, TeamRole.LEAD), ...pending.map(p => membership(p))]);
    expect(result.report.summary).toMatchObject({ readyParticipants: 536, readyAwaitingApproval: 473, readyWithoutMembership: 63, scopeTotal: 536, awaitingApproval: 473, withoutMembership: 63 });
    expect(result.rows.filter(r => r.reason === 'full_team')).toHaveLength(63);
    expect(result.rows.filter(r => r.reason === 'pending_approval').every(r => r.team?.lead?.id === lead.id)).toBe(true);
    expect(result.report.reasons.reduce((n, r) => n+r.count, 0)).toBe(536);
  });
  it('uses actual memberships rather than a stale Ready or Assigned label, and never counts a person twice', () => {
    const confirmed = person('confirmed'), pending = person('pending'), imported = person('imported', { status: ParticipantStatus.IMPORTED, onboardingComplete: false });
    const result = run([confirmed, pending, imported], [membership(confirmed, TeamMemberStatus.CONFIRMED), membership(confirmed), membership(pending)], { scope: 'all' });
    expect(result.report.summary.confirmedParticipants).toBe(1);
    expect(result.rows.map(r => r.reason)).toEqual(['pending_approval', 'onboarding_incomplete']);
    expect(run([imported]).rows).toHaveLength(0);
  });
  it.each([
    ['opted_out', { programmeOptedOut: true }], ['inactive', { status: ParticipantStatus.INACTIVE }],
    ['onboarding_incomplete', { onboardingComplete: false }], ['matching_incomplete', { preference: null }],
    ['learning_incomplete', { learningHalfwayReached: false }], ['profile_incomplete', { country: '' }],
    ['status_review', { status: ParticipantStatus.ASSIGNED }],
  ])('classifies %s with an actionable explanation', (reason, changes) => {
    const result = run([person('test', changes as any)], [], { scope: 'all' });
    expect(result.rows[0].reason).toBe(reason); expect(FORMATION_REPORT_REASONS[reason as keyof typeof FORMATION_REPORT_REASONS].action).toBeTruthy();
  });
  it('requires staff review for foreign/deleted teams or multiple pending memberships and does not expose foreign contacts', () => {
    const p = person('test');
    for (const members of [[membership(p, TeamMemberStatus.PENDING, { ...team, cohortId: 'foreign' } as Team)], [membership(p, TeamMemberStatus.PENDING, { ...team, deletedAt: now } as Team)], [membership(p), { ...membership(p), id: 'second' } as TeamMember]]) {
      const row = run([p], members).rows[0]; expect(row.reason).toBe('membership_review');
      if (members.length === 1) expect(row.team).toBeNull();
    }
  });
  it('does not recommend approving an opted-out pending member and flags a missing confirmed lead', () => {
    const p = person('out', { programmeOptedOut: true });
    const row = run([p], [membership(p)]).rows[0]; expect(row.reason).toBe('membership_review'); expect(row.issues.join(' ')).toContain('opted out');
    expect(row.issues.join(' ')).toContain('confirmed team lead');
  });
  it('keeps confirmed members of disqualified teams out of the unassigned pool, while flagging pending requests for review', () => {
    const p = person('confirmed'), pending = person('pending'), disqualified = { ...team, status: TeamStatus.DISQUALIFIED } as Team;
    const result = run([p, pending], [membership(p, TeamMemberStatus.CONFIRMED, disqualified), membership(pending, TeamMemberStatus.PENDING, disqualified)]);
    expect(result.report.summary.confirmedParticipants).toBe(1); expect(result.rows.map(r => r.reason)).toEqual(['membership_review']);
  });
  it('flags stale Assigned status before suggesting that a Full team preference alone can unblock matching', () => {
    const p = person('stale', { status: ParticipantStatus.ASSIGNED, preference: { ...person('x').preference, teamStatus: 'full_team' } as ParticipantPreference });
    expect(run([p], [], { scope: 'all' }).rows[0].reason).toBe('status_review');
  });
  it('distinguishes current preview placements and unplaced eligible participants from stale previews', () => {
    const p = person('preview');
    const preview = { cohortId: cohort.id, cohortVersion: cohort.updatedAt.toISOString(), deadlineVersion: 'current', generatedAt: ago(0), sourceVersions: { [p.id]: JSON.stringify([p.updatedAt.toISOString(), p.preference!.updatedAt.toISOString()]) }, proposedTeams: [{ suggestedName: 'Preview team', participantIds: [p.id], leadParticipantId: p.id }], proposedBackfills: [], unassignedParticipantIds: [], configUsed: { builderEligibility: 'recorded' } };
    expect(run([p], [], {}, preview).rows[0]).toMatchObject({ reason: 'proposed_team', team: { id: null, proposed: true } });
    const unplaced = { ...preview, proposedTeams: [], unassignedParticipantIds: [p.id] };
    expect(run([p], [], {}, unplaced).rows[0].reason).toBe('matching_constraints');
    expect(run([p], [membership(p)], {}, unplaced).report.preview?.usable).toBe(false);
    const stale = run([person(p.id, { updatedAt: now })], [], {}, preview);
    expect(stale.report.preview?.usable).toBe(false); expect(stale.rows[0].reason).toBe('ready_to_match');
    expect(run([p], [membership(p)], {}, preview).report.preview?.usable).toBe(false);
  });
  it('keeps totals, filters, pagination and exports consistent and deduplicates team-lead outreach', () => {
    const lead = person('lead', { status: ParticipantStatus.ASSIGNED }), a = person('a'), b = person('b', { country: 'Nigeria' });
    const roster = [membership(lead, TeamMemberStatus.CONFIRMED, team, TeamRole.LEAD), membership(a), membership(b)];
    const all = run([lead, a, b], roster, { reason: 'pending_approval', limit: 1 });
    expect(all.report.data).toHaveLength(1); expect(all.rows).toHaveLength(2); expect(all.report.summary.pendingSevenDays).toBe(2);
    expect(formationReportCsv(all.rows, 'participants', now.toISOString()).total).toBe(2);
    expect(formationReportCsv(all.rows, 'leads', now.toISOString()).total).toBe(1);
    const filtered = run([lead, a, b], roster, { country: 'Nigeria', search: 'lead@example', group: 'Batch A' });
    expect(filtered.rows.map(r => r.participant.id)).toEqual(['b']); expect(formationReportCsv(filtered.rows, 'leads', now.toISOString()).csv).toContain('"1","TEST-b"');
  });
  it('filters exact preview exclusions and long-waiting approvals without guessing shortage reasons', () => {
    const a = person('a'), b = person('b');
    const preview = { cohortId: cohort.id, deadlineVersion: 'current', generatedAt: now, sourceVersions: {}, proposedTeams: [], proposedBackfills: [], unassignedParticipantIds: [b.id], configUsed: { builderEligibility: 'recorded' } };
    expect(run([a, b], [], { previewUnassigned: true }, preview).rows.map(r => r.participant.id)).toEqual([b.id]);
    expect(run([a, b], [], { previewUnassigned: true }).rows).toHaveLength(0);
    const older = { ...membership(a), joinedAt: ago(18) } as TeamMember;
    expect(run([a, b], [older, membership(b)], { minWaitingDays: 14 }).rows.map(r => r.participant.id)).toEqual([a.id]);
  });
  it('exports safe UTF-8 CSV, escapes quotes/newlines/formulas and excludes certificate identifiers and authentication data', () => {
    const p = person('csv', { firstName: '=FORMULA', lastName: 'A,"quoted"\nname', phoneNumber: '+233000', learningCertificateId: 'PRIVATE-CERTIFICATE', firebaseUid: 'PRIVATE-AUTH' });
    const { rows } = run([p]); const result = formationReportCsv(rows, 'participants', now.toISOString());
    expect(result.csv.startsWith('\uFEFF')).toBe(true); expect(result.csv).toContain("'=FORMULA"); expect(result.csv).toContain('""quoted""'); expect(result.csv).toContain("'+233000");
    expect(result.csv).not.toContain('PRIVATE-CERTIFICATE'); expect(JSON.stringify(rows)).not.toContain('PRIVATE-AUTH');
  });
  it('restricts participant-contact reports and exports to formation managers', () => {
    const guard = new RolesGuard(new Reflector());
    const ctx = (role: string, name: 'report' | 'export') => ({ getClass: () => FormationReportController, getHandler: () => FormationReportController.prototype[name], switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }) }) as any;
    for (const name of ['report', 'export'] as const) {
      for (const role of ['participant', 'mentor', 'organization', 'viewer', 'evaluator']) expect(() => guard.canActivate(ctx(role, name))).toThrow();
      for (const role of ['super_admin', 'program_manager']) expect(guard.canActivate(ctx(role, name))).toBe(true);
    }
  });
  it('validates pagination, reason and scope before querying', async () => {
    for (const query of [{ page: '0' }, { limit: '501' }, { reason: 'invalid' }, { scope: 'invalid' }]) expect((await validate(plainToInstance(FormationReportQueryDto, query))).length).toBeGreaterThan(0);
    expect(await validate(plainToInstance(FormationReportQueryDto, { scope: 'all', reason: 'full_team', page: '2', limit: '50' }))).toHaveLength(0);
  });
});
