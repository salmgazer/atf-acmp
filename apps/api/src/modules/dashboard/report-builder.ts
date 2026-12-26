import { ProgrammeReport, ReportColumn, ReportMetric, ReportPoint, ReportRow, ReportSection, ReportTable, TEAM_PROGRAMME_STAGES, TEAM_STAGE_STATES, formationBuilderStatus, BUILDER_STATUS_LABELS, normalizeTeamCountry, FORMATION_REPORT_REASONS } from '@acmp/shared';
import { teamProgrammeProgress } from '@/common/services/team-programme';
import { matchingSectorForVertical } from '../matching/brief-assignment-rules';
import { sameProposalEvaluation, proposalEvaluationContext } from '../evaluations/proposal-evaluation';
import { sameWarmupEvaluation } from '@/common/services/warmup-evaluation';
import { releasedEvaluation, releasedForSubmission } from '@/common/services/evaluation-publication';
import { resolvedEvaluationScores } from '@/common/services/evaluation-scoring';
import { warmupScoreDecision } from '@/common/services/warmup-evaluation';
import { briefCountry } from '@/common/services/brief-country-access';
import { warmupSubmissionMatchesTeam } from '@/common/services/warmup-carryover';
import { isPoolBrief } from '@/common/services/team-workflow';
import { buildFormationReport } from '../matching/formation-report.service';
import { TeamMemberStatus } from '@/database/entities/team.entity';
import { Submission } from '@/database/entities/stage.entity';
import { ReportsQueryDto } from './dto/reports.dto';
import { ReportData } from './report-data';

const day = 86400000;
const iso = (d: Date | string | null | undefined) => d ? new Date(d).toISOString() : null;
const textDate = (d: Date | string | null | undefined) => iso(d)?.replace('T', ' ').slice(0, 16) || null;
const mean = (values: Array<number | null>) => { const known = values.filter((v): v is number => v != null && Number.isFinite(v)); return known.length ? Math.round(known.reduce((s, v) => s + v, 0) / known.length * 10) / 10 : null; };
const countBy = <T>(rows: T[], get: (r: T) => string | null | undefined): ReportPoint[] => {
  const counts = new Map<string, number>(); for (const row of rows) { const label = get(row)?.trim() || 'Not recorded'; counts.set(label, (counts.get(label) || 0) + 1); }
  return [...counts].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
};
const metric = (key: string, label: string, value: number | null, description: string, unit?: ReportMetric['unit']): ReportMetric => ({ key, label, value, description, unit });
const columns = (names: Record<string, string>): ReportColumn[] => Object.entries(names).map(([key, label]) => ({ key, label }));
const table = (key: string, title: string, description: string, names: Record<string, string>, rows: ReportRow[]): ReportTable => ({ key, title, description, columns: columns(names), rows, total: rows.length });
const grouped = <T>(rows: T[], key: (r: T) => string) => { const map = new Map<string, T[]>(); for (const row of rows) { const k = key(row); if (!map.has(k)) map.set(k, []); map.get(k)!.push(row); } return map; };
const money = (n: number) => Math.round(n * 100) / 100;

export function buildProgrammeReport(d: ReportData, q: ReportsQueryDto, now = new Date()): ProgrammeReport {
  const country = (v?: string | null) => normalizeTeamCountry(v).toLowerCase();
  const countryMatch = (v?: string | null) => !q.country || country(v) === country(q.country);
  const inPeriod = (value?: Date | string | null) => !!value && (!q.startDate || new Date(value) >= new Date(q.startDate)) && (!q.endDate || new Date(value) <= new Date(q.endDate));
  const people = new Map(d.participants.map(p => [p.id, p])), teamsById = new Map(d.teams.map(t => [t.id, t]));
  const members = grouped(d.memberships.filter(m => people.has(m.participantId)), m => m.teamId);
  const confirmed = (id: string) => (members.get(id) || []).filter(m => m.status === TeamMemberStatus.CONFIRMED);
  const pending = (id: string) => (members.get(id) || []).filter(m => m.status === TeamMemberStatus.PENDING);
  const byPerson = grouped(d.memberships.filter(m => teamsById.has(m.teamId)), m => m.participantId);
  const timingsByTeam = grouped(d.timings, t => t.teamId);
  const subsByTeam = grouped(d.submissions, s => s.teamId), evalsByTeam = grouped(d.evaluations, e => e.teamId);
  const own = new Map([...d.briefs].filter(b => b.source === 'team').sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt)).map(b => [b.submittedByTeamId, b]));
  const programme = new Map(d.teams.map(t => [t.id, teamProgrammeProgress(t, d.stages, subsByTeam.get(t.id) || [], evalsByTeam.get(t.id) || [], own.get(t.id), { confirmed: confirmed(t.id).length, pending: pending(t.id).length })]));
  const verticalForPerson = (id: string) => { const p = people.get(id); const sector = matchingSectorForVertical(d.verticals.find(v => v.id === q.verticalId)?.name); return p?.preference?.verticalId1 === q.verticalId || p?.preference?.verticalId2 === q.verticalId || !!sector && [p?.preference?.firstChoiceSector, p?.preference?.backupSector].includes(sector as never); };
  const teams = d.teams.filter(t => (!q.programmeStage || programme.get(t.id)?.key === q.programmeStage) &&
    (!q.country || confirmed(t.id).some(m => countryMatch(people.get(m.participantId)?.country))) &&
    (!q.verticalId || t.brief?.verticalId === q.verticalId || confirmed(t.id).some(m => verticalForPerson(m.participantId))));
  const teamIds = new Set(teams.map(t => t.id));
  const participants = d.participants.filter(p => countryMatch(p.country) && (!q.group || p.group === q.group) &&
    (!q.programmeStage || (byPerson.get(p.id) || []).some(m => m.status === 'confirmed' && teamIds.has(m.teamId))) &&
    (!q.verticalId || verticalForPerson(p.id) || (byPerson.get(p.id) || []).some(m => m.status === 'confirmed' && teamsById.get(m.teamId)?.brief?.verticalId === q.verticalId)));
  const personIds = new Set(participants.map(p => p.id));
  const allAssignments = grouped(d.teams.filter(t => t.status !== 'disqualified' && !!t.briefId), t => t.briefId!);
  const briefs = d.briefs.filter(b => countryMatch(briefCountry(b)) && (!q.verticalId || b.verticalId === q.verticalId) &&
    (!q.programmeStage || (allAssignments.get(b.id) || []).some(t => teamIds.has(t.id))));
    const partners = d.partners.filter(o => countryMatch(o.country) && ((!q.verticalId && !q.programmeStage) || briefs.some(b => b.organizationId === o.id)));
  const lead = (id: string) => { const m = confirmed(id).find(m => m.role === 'lead'); return m && people.get(m.participantId); };
  const leadCells = (id: string) => { const p = lead(id); return { lead: p ? `${p.firstName} ${p.lastName}` : null, leadEmail: p?.email || null, leadHref: p ? `/staff/participants/${p.id}` : null }; };
  const teamRow = (id: string): ReportRow => ({ id, href: teamsById.has(id) ? `/staff/teams/${id}` : '', name: teamsById.get(id)?.name || 'Removed team', ...leadCells(id) });
  const pRow = (p: typeof participants[number]): ReportRow => ({ id: p.id, href: `/staff/participants/${p.id}`, name: `${p.firstName} ${p.lastName}`, participantId: p.participantId, email: p.email, phone: p.phoneNumber || null, whatsapp: p.whatsappNumber || null, country: normalizeTeamCountry(p.country), group: p.group || null });
  const participantColumns = { name: 'Participant', participantId: 'Participant ID', email: 'Email', country: 'Country', group: 'Import group' };
  const teamColumns = { name: 'Team', lead: 'Team lead', leadEmail: 'Lead email' };
  const hasTeam = (id: string) => (byPerson.get(id) || []).some(m => m.status === 'confirmed');
  const learningComplete = (p: typeof participants[number]) => p.learningFinishedAllLessons === true && p.learningCertificateIssued === true && !!p.learningCertificateId?.trim();
  const stageName = (id: string) => d.stages.find(s => s.id === id)?.name || 'Removed stage';
  const stageFor = (key: string) => d.stages.find(s => s.workflowKey === key);
  const submissionFor = (teamId: string, key: string) => (subsByTeam.get(teamId) || []).find(s => s.stageId === stageFor(key)?.id);
  const currentSubmission = (s: Submission) => { const t = teamsById.get(s.teamId), stage = d.stages.find(st => st.id === s.stageId); return !!t && (stage?.workflowKey === 'warmup' ?
    warmupSubmissionMatchesTeam(s, t) : s.content?.briefId === t.briefId); };
  const activeSubmissions = d.submissions.filter(s => teamIds.has(s.teamId) && currentSubmission(s));
  const periodSubmissions = activeSubmissions.filter(s => s.status !== 'draft' && inPeriod(s.submittedAt));
  const outcome = (teamId: string, key: string) => {
    const stage = stageFor(key), sub = submissionFor(teamId, key), t = teamsById.get(teamId);
    if (!stage || !sub || !t || !currentSubmission(sub)) return null;
    if (!stage.requiresAiEvaluation) return sub;
    const e = (evalsByTeam.get(teamId) || []).find(e => e.stageId === stage.id);
    return releasedForSubmission(e, sub, t, stage) ? Object.assign(new Submission(), sub, e!.publishedResult!.submissionResult) : null;
  };
  const reviewed = (teamId: string, key: string) => { const s = outcome(teamId, key); return !!s?.approvedAt && ['approved', 'evaluated'].includes(s.status); };
  const evaluationRows = d.evaluations.filter(e => teamIds.has(e.teamId)).map(e => {
    const stage = d.stages.find(s => s.id === e.stageId), sub = submissionFor(e.teamId, stage?.workflowKey || ''), t = teamsById.get(e.teamId)!;
    const released = !!sub && !!stage && releasedForSubmission(e, sub, t, stage);
    const current = !!sub && !!stage && currentSubmission(sub) && (stage.workflowKey === 'proposal' ? sameProposalEvaluation(e.proposalContext, proposalEvaluationContext(stage, t, sub)) : stage.workflowKey === 'warmup' ? sameWarmupEvaluation(e.warmupContext, stage, t, sub) : true);
    const official = released ? releasedEvaluation(e) : null;
    let pass: boolean | null = null;
    if (official) { try { official.stage = stage!; pass = stage?.workflowKey === 'warmup' ? warmupScoreDecision(official).passed : stage?.workflowKey === 'proposal' ? resolvedEvaluationScores(official).every(c => c.score >= 3) : null; } catch { /* Missing legacy rubric is unknown, never a zero or assumed pass. */ } }
    return { evaluation: e, official, pass, current, row: { ...teamRow(e.teamId), id: e.id, href: `/staff/evaluations/${e.id}`, stage: stageName(e.stageId),
      publication: released ? e.isPublished ? 'Published' : 'Published; draft amendment' : current ? 'Unpublished' : 'Stale assessment', score: official?.finalScore == null ? null : Number(official.finalScore),
      decision: pass === null ? 'Not released / not scored' : pass ? 'Passed' : 'Changes requested',
      humanOverrides: official?.humanScores?.length || 0, evaluatedAt: textDate(e.aiEvaluatedAt || e.humanEvaluatedAt), publishedAt: textDate(e.publishedAt) } as ReportRow };
  });
  const releasedRows = evaluationRows.filter(e => !!e.official);
  const awaitingPublication = evaluationRows.filter(e => e.current && (!e.official || !e.evaluation.isPublished) && (e.evaluation.aiScores?.length || e.evaluation.humanScores?.length));
  const jobs = d.jobs.filter(j => teamIds.has(j.teamId));
  const calls = d.calls.filter(c => ((!q.country && !q.verticalId && !q.programmeStage) || teamIds.has(c.teamId)) && inPeriod(c.startedAt));
  const knownCosts = calls.filter(c => c.estimatedUsd != null);
  const dueRows: ReportRow[] = [];
  for (const t of teams) {
    const progress = programme.get(t.id)!;
    for (const stage of d.stages.filter(s => !!s.workflowKey && !['team', 'evaluation'].includes(s.workflowKey))) {
      // Submitted work awaiting ATF review is not unfinished participant work.
      const sub = submissionFor(t.id, stage.workflowKey!);
      if (sub && currentSubmission(sub) && sub.status !== 'draft' && outcome(t.id, stage.workflowKey!)?.status !== 'rejected') continue;
      const active = progress.key === stage.workflowKey || (stage.workflowKey === 'warmup' && progress.warmupAvailable);
      if (!active) continue;
      const context = ['proposal', 'warmup', 'build'].includes(stage.workflowKey!) ? t.briefId || null : null;
      const clock = (timingsByTeam.get(t.id) || []).find(x => x.stageId === stage.id && x.contextBriefId === context);
      const due = d.cohort.stageTimingMode === 'rolling' ? clock?.dueAt : clock?.correctionDueAt || stage.deadline;
      if (due) dueRows.push({ ...teamRow(t.id), id: `${t.id}:${stage.id}`, href: `/staff/teams/${t.id}`, stage: stage.name, deadline: iso(due), daysRemaining: (+new Date(due) - +now) / day,
        actionBy: 'Team', extensions: d.extensions.filter(x => x.teamId === t.id && x.stageId === stage.id && x.status === 'approved').length });
    }
  }
  const overdue = dueRows.filter(r => Number(r.daysRemaining) < 0), dueSoon = dueRows.filter(r => Number(r.daysRemaining) >= 0 && Number(r.daysRemaining) <= 2);
  const reportWithoutTeams = buildFormationReport({ cohort: d.cohort, participants: d.participants, memberships: d.memberships.map(m => Object.assign(Object.create(Object.getPrototypeOf(m)), m, { team: teamsById.get(m.teamId) })), preview: null, now }, { scope: 'all', limit: 100 }).rows.filter(r => personIds.has(r.participant.id));
  const formationRows: ReportRow[] = reportWithoutTeams.map(r => ({ ...pRow(people.get(r.participant.id)!), reason: FORMATION_REPORT_REASONS[r.reason].label, action: FORMATION_REPORT_REASONS[r.reason].action,
    waitingDays: r.waitingDays, team: r.team?.name || null, teamHref: r.team?.id ? `/staff/teams/${r.team.id}` : null,
    lead: r.team?.lead?.name || null, leadEmail: r.team?.lead?.email || null, leadHref: r.team?.lead ? `/staff/participants/${r.team.lead.id}` : null }));
  const builders = participants.filter(p => formationBuilderStatus(p) !== 'non_builder');
  const stagePoints = TEAM_PROGRAMME_STAGES.map(s => ({ label: s.name, value: teams.filter(t => programme.get(t.id)?.key === s.key).length }));
  const shortages: ReportRow[] = [];
  const pool = briefs.filter(b => isPoolBrief(b) && b.status === 'approved');
  const supplyCountries = [...new Set([...briefs.map(b => briefCountry(b)), ...participants.map(p => normalizeTeamCountry(p.country))])].filter(Boolean);
  const demand = teams.filter(t => !t.briefId && t.briefPreference !== 'own' && t.status !== 'disqualified');
  for (const location of supplyCountries) for (const v of d.verticals.filter(v => !q.verticalId || v.id === q.verticalId)) {
    const matchingBriefs = pool.filter(b => country(briefCountry(b)) === country(location) && b.verticalId === v.id);
    const interested = demand.filter(t => confirmed(t.id).some(m => country(people.get(m.participantId)?.country) === country(location)) && confirmed(t.id).some(m => [people.get(m.participantId)?.preference?.verticalId1, people.get(m.participantId)?.preference?.verticalId2].includes(v.id) || !!matchingSectorForVertical(v.name) && [people.get(m.participantId)?.preference?.firstChoiceSector, people.get(m.participantId)?.preference?.backupSector].includes(matchingSectorForVertical(v.name) as never)));
    if (!matchingBriefs.length && !interested.length) continue;
    shortages.push({ id: `${location}:${v.id}`, href: '', country: location, vertical: v.name, briefs: matchingBriefs.length,
      name: `${location} / ${v.name}`, places: matchingBriefs.reduce((s, b) => s + Math.max(0, b.maxTeams - (allAssignments.get(b.id)?.length || 0)), 0), demand: interested.length });
  }
  const scopedSessions = d.sessions.filter(s => (!q.country && !q.verticalId && !q.programmeStage) || teamIds.has(s.teamId));
  const sessionMentorIds = new Set([...d.claims, ...d.assignments].filter(c => teamIds.has(c.teamId)).map(c => c.mentorId));
  const mentors = d.mentors.filter(m => !q.country || sessionMentorIds.has(m.id)).filter(m =>
    (!q.programmeStage || sessionMentorIds.has(m.id)) && (!q.verticalId || !m.verticalScope?.length || m.verticalScope.includes(q.verticalId)));
  const mentorIds = new Set(mentors.map(m => m.id));
  const payments = d.payments.filter(p => mentorIds.has(p.mentorId) && p.status === 'completed');
  const completedSessions = scopedSessions.filter(s => mentorIds.has(s.mentorId) && s.status === 'completed');
  const mentorRows: ReportRow[] = mentors.map(m => {
    const connected = new Set([...d.claims.filter(c => c.mentorId === m.id && c.status === 'active'), ...d.assignments.filter(a => a.mentorId === m.id && a.isActive)].map(c => c.teamId));
    const connectedCount = d.mentorConnections?.get(m.id) ?? connected.size;
    const earned = completedSessions.filter(s => s.mentorId === m.id).length * Number(m.sessionRateOverride ?? d.cohort.sessionRate ?? 0);
    const scopedCompleted = new Set(completedSessions.filter(s => s.mentorId === m.id).map(s => s.id));
    const paid = payments.filter(p => p.mentorId === m.id).reduce((sum, p) => sum + (p.sessionIds?.length ? Number(p.amount) * p.sessionIds.filter(id => scopedCompleted.has(id)).length / p.sessionIds.length : 0), 0);
    return { id: m.id, href: `/staff/mentors/${m.id}`, name: `${m.firstName} ${m.lastName}`, email: m.email, status: m.status, capacity: m.maxTeams,
      connectedTeams: connectedCount, available: Math.max(0, m.maxTeams - connectedCount), completedCalls: completedSessions.filter(s => s.mentorId === m.id).length,
      earned: money(earned), paid: money(paid), outstanding: money(earned - paid) };
  });
  const mentorEligible = teams.filter(t => !['draft', 'archived'].includes(d.cohort.status) && stageFor('proposal')?.isActive && !!t.registeredAt && t.brief?.status === 'approved' && !!submissionFor(t.id, 'proposal')?.submittedAt && reviewed(t.id, 'proposal') && t.status !== 'disqualified');
  const eligibleWithoutMentor = mentorEligible.filter(t => !d.claims.some(c => c.teamId === t.id && c.status === 'active') && !d.assignments.some(a => a.teamId === t.id && a.isActive));
  const activity = d.activity.filter(a => personIds.has(a.participantId) && inPeriod(a.at));
  const lastActivity = new Map<string, number>(); for (const a of d.activity.filter(a => personIds.has(a.participantId))) lastActivity.set(a.participantId, Math.max(lastActivity.get(a.participantId) || 0, +new Date(a.lastAt)));
  const inactive = participants.filter(p => !p.programmeOptedOut && (!lastActivity.has(p.id) || +now - lastActivity.get(p.id)! >= 14 * day));
  const missingClassification = pool.filter(b => !b.verticalId);
  const needsLearning = teams.filter(t => confirmed(t.id).some(m => !learningComplete(people.get(m.participantId)!)));
  const performance = [...grouped(teams, t => `${t.brief?.verticalId || 'unclassified'}:${normalizeTeamCountry(t.competitionCountry) || 'Not recorded'}`)].map(([id, group]) => {
    const results = releasedRows.filter(e => group.some(t => t.id === e.evaluation.teamId));
    return { id, href: '', verticalId: group[0].brief?.verticalId || null, vertical: group[0].brief?.vertical?.name || d.verticals.find(v => v.id === group[0].brief?.verticalId)?.name || 'Unclassified', country: normalizeTeamCountry(group[0].competitionCountry) || 'Not recorded', name: `${group[0].brief?.vertical?.name || d.verticals.find(v => v.id === group[0].brief?.verticalId)?.name || 'Unclassified'} / ${normalizeTeamCountry(group[0].competitionCountry) || 'Not recorded'}`,
      teams: group.length, results: results.length, average: mean(results.map(e => e.row.score as number | null)) } as ReportRow;
  });
  const countryOverview = [...grouped(participants, p => normalizeTeamCountry(p.country) || 'Not recorded')].map(([name, group]) => ({ id: name, href: '', name, participants: group.length, onboarded: group.filter(p => p.onboardingComplete).length,
    onboardingRate: group.length ? money(group.filter(p => p.onboardingComplete).length / group.length * 100) : null, confirmed: group.filter(p => hasTeam(p.id)).length, certified: group.filter(learningComplete).length } as ReportRow));
  const stageSubmissionRows = ['proposal', 'warmup', 'build'].flatMap(key => {
    const stage = stageFor(key); if (!stage) return [];
    const ready = teams.filter(t => t.status !== 'disqualified' && !!t.registeredAt && t.brief?.status === 'approved' && (key === 'proposal' ||
      key === 'warmup' && !!submissionFor(t.id, 'proposal')?.submittedAt && currentSubmission(submissionFor(t.id, 'proposal')!) && submissionFor(t.id, 'proposal')!.status !== 'draft' ||
      key === 'build' && reviewed(t.id, 'proposal') && outcome(t.id, 'warmup')?.feedback?.warmup?.passed && confirmed(t.id).length > 0 && confirmed(t.id).every(m => learningComplete(people.get(m.participantId)!))));
    const submitted = ready.filter(t => activeSubmissions.some(s => s.teamId === t.id && s.stageId === stage.id && s.status !== 'draft' && !!s.submittedAt));
    return [{ id: stage.id, href: '/staff/submissions/review', name: stage.name, ready: ready.length, submitted: submitted.length, pending: ready.length - submitted.length,
      rate: ready.length ? money(submitted.length / ready.length * 100) : null } as ReportRow];
  });
  const sections: ReportSection[] = [
    { key: 'overview', title: 'Programme overview', description: 'Current inventory and mutually exclusive stages. Activity dates filter flows, not the current headcounts.', metrics: [
      metric('participants', 'Unique participants', participants.length, 'Distinct participant records in the selected cohort and participant filters.'),
      metric('onboardingRate', 'Onboarding completion', participants.length ? money(participants.filter(p => p.onboardingComplete).length / participants.length * 100) : null, 'Completed onboarding divided by scoped participant records.', 'percent'),
      metric('onboarded', 'Onboarding completed', participants.filter(p => p.onboardingComplete).length, 'Completed participant onboarding.'),
      metric('teams', 'Teams', teams.length, 'Each team appears in exactly one current stage, including completed/disqualified exceptions.'),
      metric('assigned', 'With a confirmed team', participants.filter(p => hasTeam(p.id)).length, 'Pending join requests do not count as membership.'),
      metric('building', 'In the build stage', teams.filter(t => programme.get(t.id)?.key === 'build').length, 'Current earliest unfinished programme step; learning checks remain separately visible.'),
      metric('mvp', 'MVPs submitted', activeSubmissions.filter(s => s.stageId === stageFor('build')?.id && s.submittedAt && s.status !== 'draft').length, 'Current-brief final submissions, including those awaiting review.'),
    ], charts: [{ title: 'Current stage', points: stagePoints }, { title: 'Participants by country', points: countBy(participants, p => normalizeTeamCountry(p.country)) }, { title: 'New participants by week (selected period)', points: countBy(participants.filter(p => inPeriod(p.createdAt)), p => week(p.createdAt)).sort((a, b) => a.label.localeCompare(b.label)) }], tables: [
      table('attention', 'Needs attention', 'Follow these links to the relevant team, brief or staff review page.', { name: 'Record', issue: 'Issue', actionBy: 'Next action', lead: 'Team lead', leadEmail: 'Lead email' }, [
        ...formationRows.filter(r => r.waitingDays != null && Number(r.waitingDays) >= 7).map(r => ({ ...r, issue: `Join request waiting ${r.waitingDays} days`, actionBy: 'Team lead' })),
        ...teams.filter(t => !t.briefId && t.briefPreference !== 'own').map(t => ({ ...teamRow(t.id), issue: 'No partner brief assigned', actionBy: 'ATF staff' })),
        ...missingClassification.map(b => ({ id: b.id, href: `/staff/briefs/${b.id}`, name: b.title, issue: 'Approved partner brief has no vertical', actionBy: 'ATF staff' })),
        ...awaitingPublication.map(e => ({ ...e.row, issue: `${e.row.stage}: assessment awaits publication`, actionBy: 'ATF staff' })),
        ...overdue.map(r => ({ ...r, issue: `${r.stage}: overdue`, actionBy: 'Team' })),
        ...d.extensions.filter(e => teamIds.has(e.teamId) && e.status === 'pending').map(e => ({ ...teamRow(e.teamId), id: e.id, href: '/staff/teams/deadline-requests', issue: 'Deadline extension requested', actionBy: 'ATF staff' })),
        ...d.rereviews.filter(e => teamIds.has(e.teamId) && ['pending', 'human_review'].includes(e.status)).map(e => ({ ...teamRow(e.teamId), id: e.id, href: '/staff/evaluations/requests', issue: 'Re-evaluation requested', actionBy: 'ATF staff' })),
      ]),
      table('countries', 'Country outcomes', 'Exclusive participant residence totals with an explicit onboarding denominator.', { name: 'Country', participants: 'Participants', onboarded: 'Onboarded', onboardingRate: 'Onboarded (%)', confirmed: 'Confirmed membership', certified: 'Learning complete with ID' }, countryOverview),
      table('performance', 'Performance heatmap data', 'Exclusive competition-country / assigned-vertical cells. The mean uses known published percentage scores across evaluated stages; no results means unknown, not zero.', { name: 'Assigned vertical / competition country', teams: 'Teams', results: 'Published results', average: 'Mean published score (%)' }, performance),
      table('teams', 'Team progress', 'The same canonical stage calculation is used on the Teams page.', { ...teamColumns, stage: 'Current stage', review: 'Stage state', publication: 'Publication', confirmed: 'Confirmed', pending: 'Pending', countries: 'Member countries', competition: 'Competition country', brief: 'Assigned brief' }, teams.map(t => ({ ...teamRow(t.id), stage: programme.get(t.id)!.name, review: TEAM_STAGE_STATES[programme.get(t.id)!.state], publication: programme.get(t.id)!.publication,
        confirmed: confirmed(t.id).length, pending: pending(t.id).length, countries: [...new Set(confirmed(t.id).map(m => normalizeTeamCountry(people.get(m.participantId)?.country)))].join(' | '), competition: t.competitionCountry || null, brief: t.brief?.title || null, briefHref: t.briefId ? `/staff/briefs/${t.briefId}` : null }))),
    ] },
    { key: 'participants', title: 'Participants & learning', description: 'Import groups apply only to participants. Learning certificates are separate from Build programme certificates.', metrics: [
      metric('imported', 'Initial password unchanged', participants.filter(p => p.mustChangePassword).length, 'Invitation pending; not a measure of first page access.'),
      metric('matching', 'Matching profile complete', participants.filter(p => !!p.preference?.matchingProfileCompletedAt).length, 'Matching questionnaire completion recorded.'),
      metric('certified', 'Learning complete with ID', participants.filter(learningComplete).length, 'All lessons finished, certificate issued and a non-empty learning certificate ID.'),
      metric('certificateGap', 'Certificate ID missing', participants.filter(p => p.learningCertificateIssued && !p.learningCertificateId?.trim()).length, 'Certificate marked issued without its ID; requires ATF data correction.'),
      metric('optOutRate', 'Programme opt-out rate', participants.length ? money(participants.filter(p => p.programmeOptedOut).length / participants.length * 100) : null, 'Explicit opt-outs divided by scoped participants. Disqualification is not dropout.', 'percent'),
      metric('optOut', 'Programme opt-outs', participants.filter(p => p.programmeOptedOut).length, 'Explicit opt-outs only. Inactivity and disqualification are not treated as dropouts.'),
    ], charts: [{ title: 'Import groups', points: countBy(participants, p => p.group) }, { title: 'Institutions', points: countBy(participants, p => p.institution) }, { title: 'Gender (as recorded)', points: countBy(participants, p => p.gender) }], tables: [
      table('participants', 'Participant register', 'Full filtered export includes contact details and learning status.', { ...participantColumns, phone: 'Phone', whatsapp: 'WhatsApp', institution: 'Institution', gender: 'Gender', onboarded: 'Onboarded', matching: 'Matching complete', team: 'Confirmed team', learning: 'Learning complete', certificateId: 'Learning certificate ID', optOut: 'Opted out', updated: 'Learning last imported' }, participants.map(p => {
        const m = (byPerson.get(p.id) || []).find(m => m.status === 'confirmed'); return { ...pRow(p), institution: p.institution || null, gender: p.gender || null, onboarded: p.onboardingComplete, matching: !!p.preference?.matchingProfileCompletedAt, team: m ? teamsById.get(m.teamId)?.name || null : null, teamHref: m ? `/staff/teams/${m.teamId}` : null, learning: learningComplete(p), certificateId: p.learningCertificateId || null, optOut: p.programmeOptedOut, updated: textDate(p.learningImportedAt) }; })),
      table('learning-gaps', 'Learning gaps before final build', 'These gaps block final build, not proposal assessment or warmup.', { ...teamColumns, incomplete: 'Members missing learning completion' }, needsLearning.map(t => ({ ...teamRow(t.id), incomplete: confirmed(t.id).filter(m => !learningComplete(people.get(m.participantId)!)).map(m => { const p = people.get(m.participantId)!; return `${p.firstName} ${p.lastName}`; }).join(' | ') }))),
    ] },
    { key: 'formation', title: 'Formation & builders', description: 'Reasons reuse the formation report. No hypothetical preview is run and no matching assignments are changed.', metrics: [
      metric('unassigned', 'Without confirmed membership', formationRows.length, 'Includes pending requests and people not yet ready for matching; reasons distinguish them.'),
      metric('pending', 'Awaiting team approval', formationRows.filter(r => r.waitingDays !== null).length, 'A pending request reserves a participant until accepted, declined or released.'),
      metric('builders', 'Confirmed builders', builders.filter(p => formationBuilderStatus(p) === 'confirmed').length, 'All three experience answers true and confirmation recorded, regardless of language proficiency.'),
      metric('builderAwaiting', 'Builders awaiting confirmation', builders.filter(p => ['awaiting', 'potential'].includes(formationBuilderStatus(p))).length, 'Includes potential builders with unanswered experience questions, clearly distinguished in the register.'),
    ], charts: [{ title: 'Why participants have no confirmed team', points: countBy(formationRows, r => String(r.reason)) }, { title: 'Preferred languages', points: countBy(builders, p => p.preferredLanguage === 'Other' ? p.otherLanguage : p.preferredLanguage) }, { title: 'Preferred matching roles', points: countBy(participants, p => p.preference?.preferredRole) }], tables: [
      table('formation', 'Unassigned participant breakdown', 'Names link to participant profiles; team leads are linked for follow-up. Current cohort builder policy is used.', { ...participantColumns, reason: 'Reason', action: 'Recommended action', waitingDays: 'Days waiting', team: 'Team', lead: 'Team lead', leadEmail: 'Lead email' }, formationRows),
      table('builders', 'Builder register', 'Beginner and intermediate participants remain included when their recorded experience qualifies.', { ...participantColumns, builder: 'Builder status', language: 'Preferred language', proficiency: 'Proficiency', development: 'Development', testing: 'Testing', deployment: 'Deployment', team: 'Team' }, builders.map(p => { const m = (byPerson.get(p.id) || []).find(m => m.status === 'confirmed'); return { ...pRow(p), builder: BUILDER_STATUS_LABELS[formationBuilderStatus(p)], language: p.preferredLanguage === 'Other' ? p.otherLanguage : p.preferredLanguage, proficiency: p.languageProficiency, development: p.developmentExperience, testing: p.testingExperience, deployment: p.deploymentExperience, team: m ? teamsById.get(m.teamId)?.name || null : null, teamHref: m ? `/staff/teams/${m.teamId}` : null }; })),
    ] },
    { key: 'briefs', title: 'Briefs & partners', description: 'Partner supply excludes every team-created brief. Available places use actual active assignments across the cohort, even with a stage filter.', metrics: [
      metric('partners', 'Partners', partners.length, 'All scoped partners, including those without a brief.'),
      metric('onboardedPartners', 'Partners accessed portal', partners.filter(o => d.partnerSignIns.some(a => a.id === o.id && !!a.lastAt)).length, 'Successful sign-in by a linked organization account, separate from approval.'),
      metric('partnerPool', 'Approved partner briefs', pool.length, 'Only partner-origin briefs eligible for allocation.'),
      metric('privateBriefs', 'Team-created briefs', briefs.filter(b => !isPoolBrief(b)).length, 'Private work belonging to its creator team; never partner capacity.'),
      metric('classification', 'Missing vertical', missingClassification.length, 'Approved partner briefs that need classification.'),
    ], charts: [{ title: 'Assignments per partner brief', points: pool.map(b => ({ label: b.title, value: allAssignments.get(b.id)?.length || 0 })) }, { title: 'Partner onboarding', points: [{ label: 'Accessed portal', value: partners.filter(o => d.partnerSignIns.some(a => a.id === o.id && !!a.lastAt)).length }, { label: 'No sign-in recorded', value: partners.filter(o => !d.partnerSignIns.some(a => a.id === o.id && !!a.lastAt)).length }] }], tables: [
      table('briefs', 'Brief register & capacity', 'Team-created briefs have no shared allocation capacity.', { name: 'Brief', source: 'Source', country: 'Problem country', vertical: 'Vertical', partner: 'Partner', status: 'Review state', assignments: 'Active assignments', available: 'Available places' }, briefs.map(b => ({ id: b.id, href: `/staff/briefs/${b.id}`, name: b.title, source: isPoolBrief(b) ? 'Partner' : 'Team-created (private)', country: briefCountry(b), vertical: b.vertical?.name || null, partner: b.organization?.name || null, partnerHref: b.organizationId ? `/staff/partners/${b.organizationId}` : null, status: b.status, assignments: allAssignments.get(b.id)?.length || 0, available: isPoolBrief(b) && b.status === 'approved' ? Math.max(0, b.maxTeams - (allAssignments.get(b.id)?.length || 0)) : null }))),
      table('supply', 'Sector supply & team demand', 'Demand counts unassigned partner-seeking teams with a matching vertical preference and a confirmed resident. Countries/sectors may overlap; these are indicators, not a matching preview.', { name: 'Country / vertical', country: 'Country', vertical: 'Vertical', briefs: 'Approved partner briefs', places: 'Available places', demand: 'Interested unassigned teams' }, shortages),
      table('events', 'Partner brief events', 'Scheduled calls are not proof of attendance. Dates apply to scheduled event start times.', { name: 'Event', brief: 'Brief', starts: 'Starts (UTC)', status: 'Status', assigned: 'Teams assigned to brief' }, d.events.filter(e => briefs.some(b => b.id === e.briefId) && inPeriod(e.startAt)).map(e => ({ id: e.id, href: `/staff/briefs/${e.briefId}`, name: e.title, brief: d.briefs.find(b => b.id === e.briefId)?.title || null, starts: textDate(e.startAt), status: e.status, assigned: allAssignments.get(e.briefId)?.length || 0 }))),
      table('partners', 'Partner onboarding register', 'Approval does not mean a partner has signed in.', { name: 'Partner', email: 'Main email', country: 'Country', status: 'Approval', accessed: 'Portal accessed', lastAt: 'Last sign-in', briefs: 'Briefs' }, partners.map(o => { const lastAt = d.partnerSignIns.find(a => a.id === o.id)?.lastAt; return { id: o.id, href: `/staff/partners/${o.id}`, name: o.name, email: o.email, country: normalizeTeamCountry(o.country), status: o.status, accessed: !!lastAt, lastAt: textDate(lastAt), briefs: d.briefs.filter(b => b.organizationId === o.id).length }; })),
    ] },
    { key: 'deadlines', title: 'Stages & deadlines', description: 'Rolling clocks belong to each team. Submitted work awaiting review is an ATF action, not an overdue participant submission.', metrics: [
      metric('overdue', 'Overdue team actions', overdue.length, 'Started, unfinished submission stages with a recorded effective deadline in the past.'),
      metric('soon', 'Due within 48 hours', dueSoon.length, 'Unfinished team actions due in the next two days.'),
      metric('extensions', 'Pending extension requests', d.extensions.filter(x => teamIds.has(x.teamId) && x.status === 'pending').length, 'Open requests across the selected teams.'),
      metric('periodSubmissions', 'Submissions in period', periodSubmissions.length, 'Non-draft, current-context submissions whose submitted time is in the selected period.'),
    ], charts: [{ title: 'Submissions by week (selected period)', points: countBy(periodSubmissions, s => week(s.submittedAt!)).sort((a, b) => a.label.localeCompare(b.label)) }, { title: 'Submitted / awaiting review', points: countBy(activeSubmissions.filter(s => s.submittedAt && s.status !== 'draft' && !outcome(s.teamId, d.stages.find(st => st.id === s.stageId)?.workflowKey || '')?.approvedAt), s => stageName(s.stageId)) }], tables: [
      table('stage-submissions', 'Submission readiness', 'Current prerequisite-ready opportunities for submission stages only. Warmup opens on proposal submission; final build also needs published approval, a warmup pass and complete learning. Submitted work awaiting review counts as submitted.', { name: 'Stage', ready: 'Prerequisite-ready teams', submitted: 'Submitted', pending: 'Not submitted', rate: 'Submitted (%)' }, stageSubmissionRows),
      table('deadlines', 'Team deadlines', 'Only active unfinished team actions. A missing rolling clock is not treated as overdue.', { ...teamColumns, stage: 'Stage', deadline: 'Deadline (UTC)', daysRemaining: 'Days remaining', extensions: 'Past approved extensions' }, dueRows),
      table('extensions', 'Extension history', 'Requested days and approved days are distinct.', { ...teamColumns, stage: 'Stage', status: 'Decision', requested: 'Days requested', approved: 'Days approved', created: 'Requested (UTC)' }, d.extensions.filter(e => teamIds.has(e.teamId)).map(e => ({ ...teamRow(e.teamId), id: e.id, href: '/staff/teams/deadline-requests', stage: stageName(e.stageId), status: e.status, requested: e.requestedDays, approved: e.approvedDays, created: textDate(e.createdAt) }))),
    ] },
    { key: 'evaluations', title: 'Evaluations & spend', description: 'Published snapshots are official. Draft amendments, missing assessments and historical failed attempts are kept distinct.', metrics: [
      metric('published', 'Published current results', releasedRows.length, 'Results released for the current submission version and brief context.'),
      metric('pass', 'Published passes', releasedRows.filter(e => e.pass === true).length, 'Proposal: every criterion ≥3/5. Warmup: canonical rubric pass rule, every current criterion ≥2/3.'),
      metric('unpublished', 'Awaiting publication', awaitingPublication.length, 'Recorded draft assessments with no valid released snapshot for the current submission.'),
      metric('score', 'Average published score', mean(releasedRows.map(e => e.row.score as number | null)), 'Mean of known published overall scores on their percentage scale. Missing scores excluded.', 'percent'),
      metric('spend', 'Estimated AI spend', !calls.length ? 0 : knownCosts.length ? knownCosts.reduce((sum, c) => sum + Number(c.estimatedUsd), 0) : null, 'Known priced requests in the selected period, including retries and unsuccessful responses; excludes unknown costs.', 'usd'),
      metric('unknownCost', 'Unpriced AI requests', calls.length - knownCosts.length, 'Unknown spend is not represented as free.'),
    ], charts: [{ title: 'Latest job status per team / stage', points: countBy(jobs, j => j.status) }, { title: 'Published results by stage', points: countBy(releasedRows, e => String(e.row.stage)) }, { title: 'Estimated spend by model (USD)', points: [...grouped(knownCosts, c => c.model)].map(([label, rows]) => ({ label, value: rows.reduce((sum, c) => sum + Number(c.estimatedUsd), 0) })) }], tables: [
      table('evaluations', 'Evaluation results', 'Published scores stay unchanged when staff edit a draft; only republishing releases changes.', { name: 'Team', stage: 'Stage', publication: 'Publication', score: 'Published score (%)', decision: 'Published decision', humanOverrides: 'Published human overrides', publishedAt: 'Published (UTC)' }, evaluationRows.map(e => e.row)),
      table('queue-controls', 'Independent stage queues', 'Activation is managed independently per stage on the evaluations page. Counts show latest attempts for the selected team scope.', { name: 'Stage', active: 'Queue active', pending: 'Pending', processing: 'Processing', completed: 'Completed', failed: 'Failed' }, d.stages.filter(s => s.requiresAiEvaluation).map(s => ({ id: s.id, href: '/staff/evaluations', name: s.name, active: d.queueControls.some(c => c.stageId === s.id && c.isActive), pending: jobs.filter(j => j.stageId === s.id && j.status === 'pending').length, processing: jobs.filter(j => j.stageId === s.id && j.status === 'processing').length, completed: jobs.filter(j => j.stageId === s.id && j.status === 'completed').length, failed: jobs.filter(j => j.stageId === s.id && j.status === 'failed').length }))),
      table('jobs', 'Latest evaluation attempts', 'Earlier failed attempts are excluded once a newer attempt exists. Spend includes all attempts.', { name: 'Team', stage: 'Stage', status: 'Latest status', created: 'Queued (UTC)' }, jobs.map(j => ({ ...teamRow(j.teamId), id: j.id, href: `/staff/evaluations?cohortId=${d.cohort.id}`, stage: stageName(j.stageId), status: j.status, created: textDate(j.createdAt) }))),
      table('spend-teams', 'AI spend by team', 'All recorded calls and retries in the selected period. Removed teams remain part of unfiltered cohort spend. Blank cost means no priced requests; partial cost excludes the unpriced requests shown.', { name: 'Team', requests: 'Requests', cost: 'Known estimated USD', unpriced: 'Unpriced requests' }, [...grouped(calls, c => c.teamId)].map(([teamId, rows]) => ({ ...teamRow(teamId), requests: rows.length, cost: rows.some(c => c.estimatedUsd != null) ? rows.reduce((sum, c) => sum + Number(c.estimatedUsd || 0), 0) : null, unpriced: rows.filter(c => c.estimatedUsd == null).length }))),
      table('spend', 'AI usage ledger', 'Estimated USD; retries included. Blank cost means unpriced. See the evaluations spend page for token/rate details.', { name: 'Team', stage: 'Stage', model: 'Model', cost: 'Estimated USD', input: 'Input tokens', output: 'Output tokens', started: 'Started (UTC)' }, calls.map(c => ({ ...teamRow(c.teamId), id: c.id, href: '/staff/evaluations/spend', stage: stageName(c.stageId), model: c.model, cost: c.estimatedUsd, input: c.inputTokens, output: c.outputTokens, started: textDate(c.startedAt) }))),
    ] },
    { key: 'mentorship', title: 'Mentorship & payments', description: 'Mentor capacity counts connected teams, not booked calls. Only completed booked calls earn payment.', metrics: [
      metric('mentors', 'Mentors', mentors.length, 'Cohort-scoped mentors; country/stage filters use connected teams because mentor country is not stored.'),
      metric('needsMentor', 'Eligible without mentor', eligibleWithoutMentor.length, 'Published current-proposal approval with no active claim or staff assignment.'),
      metric('completedCalls', 'Completed booked calls', completedSessions.length, 'Manually logged calls are excluded from earnings.'),
      metric('bookedPeriod', 'Calls booked in period', scopedSessions.filter(s => inPeriod(s.bookedAt)).length, 'Bookings created during the selected activity period.'),
    ], charts: [{ title: 'Booked session outcomes', points: countBy(scopedSessions, s => s.status) }], tables: [
      table('mentors', 'Mentor capacity & earnings', 'Amounts use the configured session rate and staff-recorded completed payments. Currency follows cohort payment settings; do not add these to USD AI spend.', { name: 'Mentor', email: 'Email', status: 'Status', capacity: 'Team capacity', connectedTeams: 'Connected teams', available: 'Free team places', completedCalls: 'Completed booked calls', earned: 'Earned', paid: 'Paid', outstanding: 'Outstanding' }, mentorRows),
      table('needs-mentor', 'Eligible teams without a mentor', 'Team lead contacts help ATF follow up.', teamColumns, eligibleWithoutMentor.map(t => teamRow(t.id))),
    ] },
    { key: 'engagement', title: 'Engagement & outcomes', description: 'Recorded successful participant writes are activity evidence, not proof of productivity. No activity recorded does not imply dropout.', metrics: [
      metric('active7', 'Recorded activity in 7 days', participants.filter(p => (lastActivity.get(p.id) || 0) >= +now - 7 * day).length, 'Distinct participants with a successful recorded write in the last seven days; excludes background reads and auth.'),
      metric('no14', 'No activity recorded in 14 days', inactive.length, 'Includes missing telemetry, not proof of disengagement. Excludes explicit opt-outs.'),
      metric('completed', 'Programme completed', teams.filter(t => programme.get(t.id)?.key === 'completed').length, 'Current canonical programme completion, separate from submitted-but-unreviewed MVPs.'),
    ], charts: [{ title: 'Recorded active participants by week (selected period)', points: [...grouped(activity, a => week(a.at))].map(([label, rows]) => ({ label, value: new Set(rows.map(a => a.participantId)).size })).sort((a, b) => a.label.localeCompare(b.label)) }, { title: 'Completed teams by competition country', points: countBy(teams.filter(t => programme.get(t.id)?.key === 'completed'), t => normalizeTeamCountry(t.competitionCountry)) }], tables: [
      table('engagement', 'Participant activity follow-up', 'Not a dropout list. Confirm with participants before drawing conclusions from absent logs.', { ...participantColumns, lastActivity: 'Last recorded action (UTC)', days: 'Days since action', onboarded: 'Onboarded' }, inactive.map(p => ({ ...pRow(p), lastActivity: lastActivity.has(p.id) ? textDate(new Date(lastActivity.get(p.id)!)) : null, days: lastActivity.has(p.id) ? Math.floor((+now - lastActivity.get(p.id)!) / day) : null, onboarded: p.onboardingComplete }))),
    ] },
  ];
  return { generatedAt: now.toISOString(), cohort: { id: d.cohort.id, name: d.cohort.name }, filters: { country: q.country, verticalId: q.verticalId, programmeStage: q.programmeStage, group: q.group, startDate: q.startDate, endDate: q.endDate },
    options: { countries: [...new Set(d.participants.map(p => normalizeTeamCountry(p.country)).concat(d.cohort.countries.map(normalizeTeamCountry)))].filter(Boolean).sort(), groups: [...new Set(d.participants.map(p => p.group).filter((v): v is string => !!v))].sort(), verticals: d.verticals.map(v => ({ id: v.id, name: v.name })) }, sections,
    definitions: [
      { title: 'Current inventory versus activity dates', description: 'Headcounts, current stage, current outcomes, learning and balances describe the present snapshot. Start/end dates apply to imports, submissions, AI calls and activity flows labelled “selected period”. They do not reconstruct historical state.' },
      { title: 'Country and sector scope', description: 'Participant country is residence. A team matches a country if a confirmed member lives there, and a sector if its assigned brief or a confirmed member preference matches. Brief country is its problem country. Cross-country representation and multi-sector demand overlap; never sum them as unique teams.' },
      { title: 'Import groups', description: 'The import-group filter affects participant, builder, formation and engagement reports only; teams never belong to an import group.' },
      { title: 'Official and draft results', description: 'Programme progress and official scores use valid published snapshots. Mutable staff drafts cannot replace a released score until republished. Criterion-level pass rules apply, not an overall percentage threshold.' },
      { title: 'Unassigned reasons', description: 'Uses the same eligibility reasons as the formation wizard without running a new preview. A ready participant may still need a compatible pool; this report does not promise a match.' },
      { title: 'Dropout and completion', description: 'Only explicit programme opt-outs are counted as opt-outs. Inactive accounts, disqualified teams and absent activity are shown separately. Learning completion requires all lessons, certificate issuance and the learning certificate ID.' },
    ], coverage: [
      'Learning is based on manual imports. Latest scoped learning import: ' + (textDate(participants.map(p => p.learningImportedAt).filter((v): v is Date => !!v).sort((a, b) => +new Date(b) - +new Date(a))[0]) || 'not recorded') + ' UTC.',
      'Historical stage snapshots, email opens, meeting attendance, verified real-world impact and conversion attribution are not recorded reliably and are not inferred.',
      'A blank score, deadline or cost is unknown, not zero. Rolling deadline reports use persisted current-context clocks; clocks not yet recorded need a team progress refresh.',
      'Partner capacity is a supply indicator, not a guaranteed assignment. Historical ranked-choice versus fallback attribution is not inferred from today’s rankings.',
      'Mentor financial figures use current configured rates, as on the mentor payments page; they are operational balances, not an accounting ledger.',
    ] };
}
function week(date: Date | string) { const value = new Date(date); value.setUTCHours(0, 0, 0, 0); value.setUTCDate(value.getUTCDate() - (value.getUTCDay() + 6) % 7); return value.toISOString().slice(0, 10); }
