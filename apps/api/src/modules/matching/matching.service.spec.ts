import { randomUUID } from 'crypto';
import { MatchingService } from './matching.service';
import { BriefStatus } from '@/database/entities/brief.entity';
import { TeamStatus } from '@/database/entities/team.entity';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { FinalizeMatchingDto, RunMatchingDto } from './dto/matching.dto';

function setup() {
  const cohort = { id: 'cohort', name: 'Cohort', status: 'active', teamSizeMin: 3, teamSizeMax: 5 };
  const makeTeam = (id: string, countries = ['Ghana', 'Ghana', 'Ghana']): any => ({ id, name: id, cohortId: cohort.id, cohort, status: TeamStatus.FORMING, briefPreference: 'partner', briefId: null, members: countries.map((country, index) => ({ participantId: id + index, status: 'confirmed', participant: { id: id + index, cohortId: cohort.id, country, status: 'ready', skills: [], interests: [], builderConfirm: false } })) });
  const makeBrief = (id: string, country = 'Ghana') => ({ id, title: id, cohortId: cohort.id, status: BriefStatus.APPROVED, source: 'partner', problemCountry: country, maxTeams: 3, tags: [], verticalId: 'health', vertical: { name: 'Health' }, organization: { name: 'Partner', country } });
  const state: any = { cohort, teams: [makeTeam('team')], briefs: [makeBrief('brief')], preferences: [] };
  const stored = new Map<string, unknown>();
  const cache = { get: jest.fn(async (key: string) => stored.get(key)), set: jest.fn(async (key: string, value: unknown) => { stored.set(key, value); }), del: jest.fn(async (key: string) => { stored.delete(key); }) };
  const teams = { manager: { query: jest.fn(async () => []), findOne: jest.fn(async (_entity, { where }) => state.teams.find((team: any) => team.id === where.id)) }, find: jest.fn(async () => state.teams), findOne: jest.fn(async ({ where }) => state.teams.find((team: any) => team.id === where.id) || null), count: jest.fn(async ({ where }) => state.teams.filter((team: any) => team.briefId === where.briefId && team.status !== TeamStatus.DISQUALIFIED).length), save: jest.fn(async (team: any) => team) };
  const briefs = { find: jest.fn(async () => state.briefs), findOne: jest.fn(async ({ where }) => state.briefs.find((brief: any) => brief.id === where.id && (!where.status || brief.status === where.status)) || null), update: jest.fn(async (id: string, patch: object) => Object.assign(state.briefs.find((brief: any) => brief.id === id), patch)) };
  const cohorts = { findOne: jest.fn(async () => state.cohort) };
  const preferences = { find: jest.fn(async () => state.preferences) };
  const service = new MatchingService(cache as any, teams as any, briefs as any, cohorts as any, preferences as any);
  const run = (config: any = {}) => service.runMatching(cohort.id, { config });
  const finalize = async (extra = {}) => service.finalizeMatching(cohort.id, { previewId: (await service.getMatchingPreview(cohort.id))!.previewId, ...extra });
  return { service, state, cache, stored, teams, briefs, preferences, makeTeam, makeBrief, run, finalize };
}

describe('Partner brief assignment', () => {
  it('validates preview identity, configuration bounds, unique overrides and explicit false settings', async () => {
    const valid = plainToInstance(RunMatchingDto, { config: { allowUnrankedAssignments: false, requireSectorMatch: false, balanceDistribution: false, interestOverlapWeight: 0, minimumMatchScore: 0, teamSelection: 'unranked' } }, { enableImplicitConversion: true });
    expect(await validate(valid)).toEqual([]);
    expect(valid.config).toMatchObject({ allowUnrankedAssignments: false, requireSectorMatch: false, balanceDistribution: false, interestOverlapWeight: 0 });
    for (const config of [{ minimumMatchScore: 101 }, { minimumMatchScore: 0.5 }, { teamSelection: 'unknown' }, { interestOverlapWeight: -1 }, { maxTeamsPerBrief: 2.5 }]) expect((await validate(plainToInstance(RunMatchingDto, { config }))).length).toBeGreaterThan(0);
    for (const value of [{}, { previewId: 'old-preview' }, { previewId: randomUUID(), overrides: [{ teamId: randomUUID(), briefId: 'not-a-uuid' }] }]) expect((await validate(plainToInstance(FinalizeMatchingDto, value))).length).toBeGreaterThan(0);
  });
  it('requires an existing active cohort', async () => {
    const { run, state } = setup(); state.cohort = null; await expect(run()).rejects.toThrow('Cohort not found');
    state.cohort = { id: 'cohort', status: 'archived' }; await expect(run()).rejects.toThrow('active cohort');
  });
  it('returns a versioned, strictly nonempty preview and assigns an actual three-member team', async () => {
    const { run, finalize, state, service } = setup();
    const preview = await run(); expect(preview.previewId).toMatch(/^[\da-f-]{36}$/); expect(preview.matches).toHaveLength(1);
    expect(preview.policyVersion).toBe('partner-only-brief-assignment-v3');
    expect(await finalize()).toEqual({ assignedCount: 1, errors: [] });
    expect(state.teams[0]).toMatchObject({ briefId: 'brief', competitionCountry: 'Ghana', status: 'forming' });
    expect(await service.getMatchingPreview('cohort')).toBeNull();
  });
  it('ignores groups and builder confirmation, proficiency or experience when assigning briefs', async () => {
    const { run, state, makeTeam } = setup();
    state.teams = [makeTeam('unconfirmed'), makeTeam('no-builder'), makeTeam('beginner')];
    for (const [index, team] of state.teams.entries()) for (const person of team.members) Object.assign(person.participant, { group: String(index), builderConfirm: false, languageProficiency: 'Beginner', developmentExperience: false, testingExperience: false, deploymentExperience: false });
    expect((await run()).matches).toHaveLength(3);
  });
  it('excludes own-brief teams, existing assignments and invalid current rosters with explanations', async () => {
    const { run, state, makeTeam } = setup();
    const own = { ...makeTeam('own'), briefPreference: 'own' }, assigned = { ...makeTeam('assigned'), briefId: 'existing' };
    const small = makeTeam('small', ['Ghana']), optedOut = makeTeam('opted-out'); optedOut.members[0].participant.programmeOptedOut = true;
    state.teams = [own, assigned, small, optedOut]; const preview = await run();
    expect(preview.matches).toEqual([]); expect(preview.unmatchedTeamIds).toEqual(['small', 'opted-out']);
    expect(preview.warnings.join(' ')).toContain('confirmed members'); expect(preview.warnings.join(' ')).toContain('opted-out');
  });
  it('uses any confirmed member country, but never a pending member country', async () => {
    const { run, state, makeTeam, makeBrief } = setup();
    state.teams = [makeTeam('mixed', ['Ghana', 'Nigeria', 'Ghana'])]; state.briefs = [makeBrief('nigeria', 'Nigeria')];
    expect((await run()).matches[0].briefId).toBe('nigeria');
    state.teams[0].members[1].status = 'pending'; state.teams[0].members.push(makeTeam('extra').members[0]);
    expect((await run()).matches).toEqual([]);
  });
  it('uses first/backup sector answers and interests even when imported briefs have no tags', async () => {
    const { run, state } = setup();
    state.preferences = [{ participantId: 'team0', firstChoiceSector: 'health', backupSector: 'education', briefRankings: [] }];
    state.teams[0].members[0].participant.interests = ['Healthcare'];
    const match = (await run()).matches[0]; expect(match.verticalMatch).toBe(true); expect(match.scoreBreakdown.verticalScore).toBeGreaterThan(0); expect(match.scoreBreakdown.interestScore).toBeGreaterThan(0);
    expect(Object.values(match.scoreBreakdown).reduce((sum: number, score) => sum + Number(score), 0)).toBe(match.score);
  });
  it('preserves exact legacy vertical preferences and explicit ranking priority', async () => {
    const { run, state, makeBrief } = setup(); state.briefs.push(makeBrief('other'));
    state.preferences = [{ participantId: 'team0', verticalId1: 'health', briefRankings: ['other', 'brief'] }];
    expect((await run()).matches[0]).toMatchObject({ briefId: 'other', rankPosition: 1, verticalMatch: true });
  });
  it('filters unavailable rankings before taking the top five aggregated choices', async () => {
    const { run, state } = setup();
    state.preferences = Array.from({ length: 3 }, (_, index) => ({ participantId: 'team' + index, briefRankings: ['old-a', 'old-b', 'old-c', 'old-d', 'old-e'] }));
    state.preferences[2].briefRankings = ['brief'];
    expect((await run()).matches[0]).toMatchObject({ briefId: 'brief', rankPosition: 1 });
  });
  it('supports ranked-only fallback, strict sector and minimum-fit controls', async () => {
    const { run, state } = setup();
    expect((await run({ allowUnrankedAssignments: false })).matches).toEqual([]);
    expect((await run({ requireSectorMatch: true })).matches).toEqual([]);
    expect((await run({ minimumMatchScore: 1 })).matches).toEqual([]);
    state.preferences = [{ participantId: 'team0', firstChoiceSector: 'health', briefRankings: ['brief'] }];
    expect((await run({ allowUnrankedAssignments: false, requireSectorMatch: true, minimumMatchScore: 30 })).matches).toHaveLength(1);
  });
  it('supports only ranked or unranked teams without treating scoped-out teams as assignment failures', async () => {
    const { run, state, makeTeam } = setup(); state.teams.push(makeTeam('unranked'));
    state.preferences = [{ participantId: 'team0', briefRankings: ['brief'] }];
    expect((await run({ teamSelection: 'ranked' })).matches.map(match => match.teamId)).toEqual(['team']);
    expect((await run({ teamSelection: 'unranked' })).matches.map(match => match.teamId)).toEqual(['unranked']);
    expect((await run({ teamSelection: 'ranked' })).statistics).toMatchObject({ totalTeams: 1, unmatchedTeams: 0 });
  });
  it('never previews more than the real capacity and respects a smaller staff ceiling through finalization', async () => {
    const { run, finalize, state, makeTeam } = setup(); state.teams.push(makeTeam('second')); state.briefs[0].maxTeams = 1;
    expect((await run({ maxTeamsPerBrief: 10 })).matches).toHaveLength(1);
    state.briefs[0].maxTeams = 4; const preview = await run({ maxTeamsPerBrief: 1 });
    expect(preview.matches).toHaveLength(1); expect(preview.statistics.briefsAtCapacity).toBe(1);
    expect(await finalize({ overrides: [{ teamId: 'team', briefId: 'brief' }, { teamId: 'second', briefId: 'brief' }] })).toMatchObject({ assignedCount: 1, errors: [expect.stringContaining('capacity')] });
  });
  it('rejects finalization of a replaced preview, including from a second staff browser', async () => {
    const { run, service, state } = setup(); const original = await run(); const newer = await run();
    expect(newer.previewId).not.toBe(original.previewId);
    await expect(service.finalizeMatching('cohort', { previewId: original.previewId })).rejects.toThrow('preview has changed');
    expect(state.teams[0].briefId).toBeNull();
  });
  it.each(['members', 'preferences', 'brief'])('revalidates %s changed after preview and does not silently assign', async change => {
    const { run, finalize, state } = setup(); await run();
    if (change === 'members') state.teams[0].members.pop();
    if (change === 'preferences') state.preferences.push({ participantId: 'team0', briefRankings: ['brief'] });
    if (change === 'brief') state.briefs[0].title = 'Changed problem';
    const result = await finalize(); expect(result.assignedCount).toBe(0); expect(result.errors).toHaveLength(1); expect(state.teams[0].briefId).toBeNull();
  });
  it('exclusions win over overrides and unreviewed teams/briefs cannot be injected', async () => {
    const { run, finalize, state } = setup(); await run();
    expect(await finalize({ excludeTeamIds: ['team'], overrides: [{ teamId: 'team', briefId: 'brief' }] })).toEqual({ assignedCount: 0, errors: [] });
    expect(state.teams[0].briefId).toBeNull(); await run();
    expect(await finalize({ overrides: [{ teamId: 'foreign-team', briefId: 'brief' }] })).toMatchObject({ assignedCount: 1, errors: [expect.stringContaining('not eligible')] });
  });
  it('does not overwrite assignments or own-brief choices made after preview', async () => {
    const { run, finalize, state } = setup(); await run(); state.teams[0].briefId = 'staff-assignment';
    expect((await finalize()).errors[0]).toContain('already has a brief');
    state.teams[0].briefId = null; await run(); state.teams[0].briefPreference = 'own';
    expect((await finalize()).errors[0]).toContain('own brief');
  });
  it('ignores old cached policy results and rejects invalid preview IDs or duplicate overrides', async () => {
    const { run, service, stored } = setup(); stored.set('matching:cohort', { matches: [] });
    expect(await service.getMatchingPreview('cohort')).toBeNull();
    await expect(service.finalizeMatching('cohort', { previewId: randomUUID() })).rejects.toThrow('preview');
    await run(); const preview = (await service.getMatchingPreview('cohort'))!;
    await expect(service.finalizeMatching('cohort', { previewId: preview.previewId, overrides: [{ teamId: 'team', briefId: 'brief' }, { teamId: 'team', briefId: 'brief' }] })).rejects.toThrow('one override');
  });
});
