import 'reflect-metadata';
import { randomUUID } from 'crypto';
import { buildProgrammeReport } from './report-builder';
import { ReportData } from './report-data';
import { reportCsv, reportPdf } from './reports-export';
import { ReportsService } from './reports.service';
import { Cohort } from '@/database/entities/cohort.entity';
import { Participant, ParticipantPreference } from '@/database/entities/participant.entity';
import { Team, TeamMember } from '@/database/entities/team.entity';
import { Brief } from '@/database/entities/brief.entity';
import { Stage, Submission } from '@/database/entities/stage.entity';
import { Evaluation } from '@/database/entities/evaluation.entity';
import { Mentor, MentorClaim, ScheduledSession, MentorPayment } from '@/database/entities/mentor.entity';
import { PROPOSAL_EVALUATION_RUBRIC, proposalEvaluationContext } from '../evaluations/proposal-evaluation';
import { snapshotEvaluation } from '@/common/services/evaluation-publication';
import { warmupConfigHash } from '@/common/services/team-workflow';
import { WARMUP_RUBRIC } from '../evaluations/warmup-rubric';

const now = new Date('2026-12-25T12:00:00Z');
const date = new Date('2026-12-20T12:00:00Z');
function fixture(): ReportData {
  const cohort = Object.assign(new Cohort(), { id: randomUUID(), name: 'Synthetic reporting cohort', status: 'active', teamSizeMin: 3, teamSizeMax: 5, countries: ['GH','NG'], groups: ['Batch 1','Batch 2'], stageTimingMode: 'rolling', sessionRate: 50 });
  const p = (name: string, country: string, group: string) => Object.assign(new Participant(), { id: randomUUID(), cohortId: cohort.id, participantId: name, firstName: name, lastName: 'Test', email: `${name}@example.test`, country, group, status: 'ready', onboardingComplete: true, mustChangePassword: false, programmeOptedOut: false, learningHalfwayReached: true, learningFinishedAllLessons: true, learningCertificateIssued: true, learningCertificateId: name, developmentExperience: true, testingExperience: true, deploymentExperience: true, builderConfirm: true, preferredLanguage: 'JavaScript', languageProficiency: 'Beginner', createdAt: date, preference: Object.assign(new ParticipantPreference(), { matchingProfileCompletedAt: date, firstChoiceSector: 'education', preferredRole: 'builder' }) });
  const participants = [p('Alpha','Ghana','Batch 1'), p('Beta','Nigeria','Batch 2'), p('Gamma','GH','Batch 1')];
  const vertical = { id: randomUUID(), name: 'Education', cohortId: cohort.id };
  const brief = Object.assign(new Brief(), { id: randomUUID(), source: 'partner', status: 'approved', title: 'Education brief', cohortId: cohort.id, verticalId: vertical.id, vertical, problemCountry: 'Ghana', maxTeams: 25, createdAt: date });
  const t = (name: string) => Object.assign(new Team(), { id: randomUUID(), name, status: 'forming', cohortId: cohort.id, registeredAt: date, briefId: brief.id, briefAssignmentId: randomUUID(), briefPreference: 'partner', brief, competitionCountry: 'Ghana', createdAt: date });
  const teams = [t('Cross country team'),t('Small team')];
  const memberships = participants.slice(0, 2).map(person => Object.assign(new TeamMember(), { id: randomUUID(), teamId: teams[0].id, participantId: person.id, role: person === participants[0] ? 'lead' : 'member', status: 'confirmed', joinedAt: date }));
  const stages = ['team','problem','proposal','warmup','evaluation','build'].map((key, i) => Object.assign(new Stage(), { id: randomUUID(), cohortId: cohort.id, workflowKey: key, number: i + 1, name: key, requiresAiEvaluation: ['proposal','warmup','build'].includes(key), isActive: true, instructions: 'Exercise', evaluationCriteria: key === 'warmup' ? WARMUP_RUBRIC.criteria : PROPOSAL_EVALUATION_RUBRIC.criteria, allowedDays: 7 }));
  return { cohort, participants, teams, memberships, briefs: [brief], partners: [], verticals: [vertical] as any, stages, submissions: [], evaluations: [], jobs: [], timings: [], mentors: [], claims: [], assignments: [], sessions: [], payments: [], extensions: [], rereviews: [], partnerSignIns: [], calls: [], activity: [], events: [], queueControls: [] };
}
const table = (report: ReturnType<typeof buildProgrammeReport>, key: string) => report.sections.flatMap(s => s.tables).find(t => t.key === key)!;
const metric = (report: ReturnType<typeof buildProgrammeReport>, key: string) => report.sections.flatMap(s => s.metrics).find(m => m.key === key)!.value;
function proposal(d: ReportData, scores = [4,4,4,4,4,4]) {
  const team = d.teams[0], stage = d.stages[2];
  const submission = Object.assign(new Submission(), { id: randomUUID(), teamId: team.id, stageId: stage.id, status: 'approved', submittedAt: date, approvedAt: date, content: { briefId: team.briefId }, version: 1 });
  const evaluation: Evaluation = Object.assign(new Evaluation(), { id: randomUUID(), teamId: team.id, stageId: stage.id, cohortId: d.cohort.id, stage, aiScores: PROPOSAL_EVALUATION_RUBRIC.criteria.map((c, i) => ({ criterionId: c.id, criterionName: c.name, score: scores[i], maxScore: 5 })), aiOverallScore: 80, finalScore: 80, scoringRubric: PROPOSAL_EVALUATION_RUBRIC.criteria, humanScores: [], proposalContext: proposalEvaluationContext(stage, team, submission), isPublished: true, publishedAt: date });
  evaluation.publishedResult = snapshotEvaluation(evaluation, submission) as any;
  d.submissions.push(submission); d.evaluations.push(evaluation); return { submission, evaluation };
}

describe('Programme reporting correctness', () => {
  it('uses confirmed memberships, normalized country scope and exclusive current stages', () => {
    const d = fixture();
    const result = buildProgrammeReport(d, { cohortId: d.cohort.id, country: 'GH' }, now);
    expect(metric(result, 'participants')).toBe(2); expect(metric(result, 'teams')).toBe(1); expect(metric(result, 'assigned')).toBe(1);
    expect(table(result, 'teams').rows[0]).toMatchObject({ confirmed: 2, stage: 'Submit a proposal', countries: 'Ghana | Nigeria' });
    expect(result.sections[0].charts[0].points.reduce((sum, p) => sum + p.value, 0)).toBe(1);
  });
  it('import groups affect participant reports, not team membership or headcounts', () => {
    const d = fixture(), result = buildProgrammeReport(d, { cohortId: d.cohort.id, group: 'Batch 2' }, now);
    expect(metric(result, 'participants')).toBe(1); expect(metric(result, 'teams')).toBe(2);
    expect(table(result, 'builders').rows).toHaveLength(1);
  });
  it('recognizes named matching sectors as well as legacy vertical IDs', () => {
    const d = fixture(), result = buildProgrammeReport(d, { cohortId: d.cohort.id, verticalId: d.verticals[0].id }, now);
    expect(metric(result, 'participants')).toBe(3);
    expect(table(result, 'formation').rows).toHaveLength(1);
    expect(table(result, 'formation').rows[0].reason).toBe('Ready for a fresh preview');
  });
  it('shows beginner builders and distinguishes unconfirmed / potential builders', () => {
    const d = fixture(); d.participants[1].builderConfirm = false;
    Object.assign(d.participants[2], { builderConfirm: false, developmentExperience: null, testingExperience: null, deploymentExperience: null });
    const result = buildProgrammeReport(d, { cohortId: d.cohort.id }, now);
    expect(metric(result, 'builders')).toBe(1); expect(metric(result, 'builderAwaiting')).toBe(2);
    expect(table(result, 'builders').rows.map(r => r.builder)).toEqual(['Confirmed builder','Awaiting confirmation','Potential builder']);
  });
  it('keeps current inventory when an activity period is selected', () => {
    const d = fixture(), result = buildProgrammeReport(d, { cohortId: d.cohort.id, startDate: '2026-12-24T00:00:00Z' }, now);
    expect(metric(result, 'participants')).toBe(3);
    expect(result.sections[0].charts[2].points).toEqual([]);
  });
  it('uses published snapshots instead of unpublished human amendments', () => {
    const d = fixture(), { evaluation } = proposal(d);
    evaluation.humanScores = [{ criterionId: 'problem', criterionName: 'Understanding of the problem', score: 0, maxScore: 5 }]; evaluation.finalScore = 65; evaluation.isPublished = false;
    const result = buildProgrammeReport(d, { cohortId: d.cohort.id }, now);
    expect(table(result, 'evaluations').rows[0]).toMatchObject({ score: 80, decision: 'Passed', publication: 'Published; draft amendment', humanOverrides: 0 });
    expect(metric(result, 'unpublished')).toBe(1);
    expect(table(result, 'teams').rows.find(r => r.id === d.teams[0].id)?.stage).toBe('Team warmup');
  });
  it('does not treat a high overall percentage as a criterion-level pass', () => {
    const d = fixture(); proposal(d, [5,5,5,5,5,1]);
    const result = buildProgrammeReport(d, { cohortId: d.cohort.id }, now);
    expect(metric(result, 'pass')).toBe(0); expect(table(result, 'evaluations').rows[0].decision).toBe('Changes requested');
  });
  it('excludes results for old submission versions from official averages and publication backlog', () => {
    const d = fixture(), { submission } = proposal(d); submission.version++;
    const result = buildProgrammeReport(d, { cohortId: d.cohort.id }, now);
    expect(metric(result, 'score')).toBeNull(); expect(metric(result, 'unpublished')).toBe(0);
    expect(table(result, 'evaluations').rows[0].score).toBeNull();
  });
  it('a submitted proposal does not become an overdue team task while ATF reviews it', () => {
    const d = fixture(), { submission, evaluation } = proposal(d);
    submission.status = 'pending_approval' as any; evaluation.publishedResult = undefined; evaluation.isPublished = false;
    d.timings.push({ teamId: d.teams[0].id, stageId: d.stages[2].id, contextBriefId: d.teams[0].briefId, dueAt: date } as any);
    const result = buildProgrammeReport(d, { cohortId: d.cohort.id }, now);
    expect(metric(result, 'overdue')).toBe(0);
    expect(table(result, 'stage-submissions').rows.find(r => r.id === d.stages[3].id)?.ready).toBe(1);
  });
  it('never uses a prior brief’s rolling clock after reassignment', () => {
    const d = fixture();
    d.timings.push({ teamId: d.teams[0].id, stageId: d.stages[2].id, contextBriefId: randomUUID(), dueAt: date } as any);
    expect(metric(buildProgrammeReport(d, { cohortId: d.cohort.id }, now), 'overdue')).toBe(0);
  });
  it('keeps private team briefs outside partner supply and shared capacity', () => {
    const d = fixture(); d.briefs.push(Object.assign(new Brief(), d.briefs[0], { id: randomUUID(), source: 'team', submittedByTeamId: d.teams[1].id }));
    const result = buildProgrammeReport(d, { cohortId: d.cohort.id }, now);
    expect(metric(result, 'partnerPool')).toBe(1); expect(metric(result, 'privateBriefs')).toBe(1);
    expect(table(result, 'briefs').rows[1].available).toBeNull();
  });
  it('counts all cohort assignments against capacity even with a current-stage filter', () => {
    const d = fixture(); proposal(d);
    const result = buildProgrammeReport(d, { cohortId: d.cohort.id, programmeStage: 'warmup' }, now);
    expect(metric(result, 'teams')).toBe(1); expect(table(result, 'briefs').rows[0].available).toBe(23);
  });
  it('counts explicit opt-outs separately from missing activity and disqualified teams', () => {
    const d = fixture(); d.participants[2].programmeOptedOut = true; d.teams[1].status = 'disqualified' as any;
    const result = buildProgrammeReport(d, { cohortId: d.cohort.id }, now);
    expect(metric(result, 'optOut')).toBe(1); expect(metric(result, 'no14')).toBe(2);
    expect(table(result, 'formation').rows[0].reason).toBe('Opted out');
  });
  it('unknown spend remains unknown, retries and failed responses still cost money', () => {
    const d = fixture(); d.calls = [{ id: randomUUID(), teamId: d.teams[0].id, stageId: d.stages[2].id, model: 'test', startedAt: date, estimatedUsd: null, inputTokens: null, outputTokens: null }];
    expect(metric(buildProgrammeReport(d, { cohortId: d.cohort.id }, now), 'spend')).toBeNull();
    d.calls.push({ ...d.calls[0], id: randomUUID(), estimatedUsd: 0.12 });
    const result = buildProgrammeReport(d, { cohortId: d.cohort.id }, now);
    expect(metric(result, 'spend')).toBe(0.12); expect(metric(result, 'unknownCost')).toBe(1);
  });
  it('retains spend from removed teams in cohort totals and scopes it explicitly for team filters', () => {
    const d = fixture(); d.calls = [{ id: randomUUID(), teamId: 'removed', stageId: d.stages[2].id, model: 'test', startedAt: date, estimatedUsd: 0.5, inputTokens: 1, outputTokens: 1 }];
    const all = buildProgrammeReport(d, { cohortId: d.cohort.id }, now);
    expect(metric(all, 'spend')).toBe(0.5); expect(table(all, 'spend-teams').rows[0]).toMatchObject({ name: 'Removed team', href: '', cost: 0.5 });
    expect(metric(buildProgrammeReport(d, { cohortId: d.cohort.id, country: 'Ghana' }, now), 'spend')).toBe(0);
  });
  it('only completed booked calls earn money; scoped payments follow the covered session IDs', () => {
    const d = fixture(), m = Object.assign(new Mentor(), { id: randomUUID(), firstName: 'Test', lastName: 'Mentor', email: 'mentor@example.test', cohortId: d.cohort.id, maxTeams: 10, verticalScope: [] });
    d.mentors.push(m); d.claims.push(Object.assign(new MentorClaim(), { mentorId: m.id, teamId: d.teams[0].id, status: 'active' }));
    d.sessions.push(Object.assign(new ScheduledSession(), { id: 'call-1', mentorId: m.id, teamId: d.teams[0].id, status: 'completed', bookedAt: date }), Object.assign(new ScheduledSession(), { id: 'call-2', mentorId: m.id, teamId: d.teams[0].id, status: 'scheduled' }));
    d.payments.push(Object.assign(new MentorPayment(), { mentorId: m.id, status: 'completed', amount: 100, sessionIds: ['call-1','outside-scope-call'] }));
    const result = buildProgrammeReport(d, { cohortId: d.cohort.id }, now);
    expect(table(result, 'mentors').rows[0]).toMatchObject({ available: 9, completedCalls: 1, earned: 50, paid: 50, outstanding: 0 });
  });
  it('warmup uses seven per-criterion thresholds with published human overrides', () => {
    const d = fixture(); proposal(d);
    const s = Object.assign(new Submission(), { id: randomUUID(), teamId: d.teams[0].id, stageId: d.stages[3].id, version: 1, submittedAt: date, status: 'evaluated', content: { briefId: d.teams[0].briefId, deploymentUrl: 'https://example.test' }, githubUrl: 'https://github.com/example/test' });
    const e = Object.assign(new Evaluation(), { id: randomUUID(), teamId: s.teamId, stageId: s.stageId, stage: d.stages[3], aiOverallScore: 95, finalScore: 85, scoringRubric: WARMUP_RUBRIC.criteria, humanScores: [{ criterionId: 'data', score: 1, maxScore: 3 }], aiScores: WARMUP_RUBRIC.criteria.map(c => ({ criterionId: c.id, score: 3, maxScore: 3 })), warmupContext: { submissionId: s.id, submissionVersion: 1, briefId: d.teams[0].briefId, briefAssignmentId: d.teams[0].briefAssignmentId, configHash: warmupConfigHash(d.stages[3]), deploymentUrl: s.content.deploymentUrl, repositoryUrl: s.githubUrl }, isPublished: true });
    e.publishedResult = snapshotEvaluation(e, s) as any; d.submissions.push(s); d.evaluations.push(e);
    expect(table(buildProgrammeReport(d, { cohortId: d.cohort.id }, now), 'evaluations').rows[1]).toMatchObject({ decision: 'Changes requested', humanOverrides: 1 });
  });
  it('protects CSV exports from formulas and exports every matching record, not one UI page', async () => {
    const d = fixture(); d.participants[0].firstName = '=HYPERLINK("bad")';
    const report = buildProgrammeReport(d, { cohortId: d.cohort.id }, now), csv = reportCsv(report, table(report, 'participants'));
    expect(csv.startsWith('\uFEFF')).toBe(true); expect(csv).toContain("'=HYPERLINK"); expect(csv).toContain(d.participants[2].email);
    expect(csv).toContain('Snapshot UTC'); expect(csv).toContain(now.toISOString());
    const service = new ReportsService({} as any); jest.spyOn(service, 'snapshot').mockResolvedValue(report);
    expect(await service.rows({ cohortId: d.cohort.id, report: 'participants', page: 2, limit: 2 })).toMatchObject({ total: 3, rows: [expect.objectContaining({ id: d.participants[2].id })] });
    expect((await service.export({ cohortId: d.cohort.id, report: 'participants', format: 'csv' })).buffer.toString()).toContain(d.participants[2].email);
    expect(await service.rows({ cohortId: d.cohort.id, report: 'participants', search: 'Beta', page: 1, limit: 25 })).toMatchObject({ total: 1 });
  });
  it('exports a real PDF and rejects invalid report names and reversed date ranges', async () => {
    const d = fixture(), report = buildProgrammeReport(d, { cohortId: d.cohort.id }, now);
    const pdf = await reportPdf(report); expect(pdf.subarray(0, 4).toString()).toBe('%PDF'); expect(pdf.length).toBeGreaterThan(5000);
    const service = new ReportsService({} as any); jest.spyOn(service, 'snapshot').mockResolvedValue(report);
    await expect(service.rows({ cohortId: d.cohort.id, report: 'no-report', page: 1, limit: 25 })).rejects.toThrow('Report not found');
    await expect(new ReportsService({} as any).snapshot({ cohortId: d.cohort.id, startDate: '2026-12-25', endDate: '2026-12-01' })).rejects.toThrow('Start date');
  });
});
