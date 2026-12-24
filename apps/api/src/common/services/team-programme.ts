import { BadRequestException } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { TEAM_PROGRAMME_STAGES, TEAM_STAGE_STATE_OPTIONS, type TeamProgrammeProgress, type TeamProgrammeStage } from '@acmp/shared';
import { Team, TeamMember, TeamStatus } from '@/database/entities/team.entity';
import { Brief } from '@/database/entities/brief.entity';
import { Stage, Submission, SubmissionStatus } from '@/database/entities/stage.entity';
import { Evaluation } from '@/database/entities/evaluation.entity';
import { proposalApprovedAt, proposalSubmittedAt, warmupIsPassed } from './team-workflow';
import { releasedForSubmission } from './evaluation-publication';
import { resolvedEvaluationScores } from './evaluation-scoring';
import { sameProposalEvaluation, proposalEvaluationContext } from '@/modules/evaluations/proposal-evaluation';
import { sameWarmupEvaluation, warmupScoreDecision } from './warmup-evaluation';
import { hasWarmupCarryover, warmupSubmissionMatchesTeam } from './warmup-carryover';

export interface TeamProgrammeFilter {
  programmeStage?: TeamProgrammeStage;
  stageState?: TeamProgrammeProgress['state'];
  publication?: 'published' | 'unpublished';
}
export function validateTeamProgrammeFilter(filter: TeamProgrammeFilter) {
  if ((filter.stageState || filter.publication) && !filter.programmeStage) throw new BadRequestException('Select a stage before narrowing its review or publication state');
  if (filter.stageState && !TEAM_STAGE_STATE_OPTIONS[filter.programmeStage!]?.includes(filter.stageState)) throw new BadRequestException('This review state is not available for the selected stage');
  if (filter.publication && !['proposal', 'warmup', 'build'].includes(filter.programmeStage!)) throw new BadRequestException('Publication filtering is available for proposal, warmup and final submission stages');
}
export function matchesTeamProgramme(progress: TeamProgrammeProgress, filter: TeamProgrammeFilter) {
  return (!filter.programmeStage || progress.key === filter.programmeStage) &&
    (!filter.stageState || progress.state === filter.stageState) && (!filter.publication || progress.publication === filter.publication);
}

/** Earliest unfinished step. Parallel warmup access does not move an unapproved proposal out of Stage 3. */
export function teamProgrammeProgress(team: Team, stages: Stage[], submissions: Submission[], evaluations: Evaluation[], ownBrief: Brief | undefined,
  roster: { confirmed: number; pending: number }): TeamProgrammeProgress {
  const result = (key: TeamProgrammeStage, state: TeamProgrammeProgress['state'], publication: TeamProgrammeProgress['publication'] = null): TeamProgrammeProgress => {
    const step = TEAM_PROGRAMME_STAGES.find(s => s.key === key)!;
    return { ...step, state, publication };
  };
  if (team.status === TeamStatus.DISQUALIFIED) return result('disqualified', 'disqualified');
  if (!stages.some(s => s.workflowKey)) return result('unconfigured', 'unconfigured');
  if (!roster.confirmed) return result('team', roster.pending ? 'pending_members' : 'no_members');
  if (!team.registeredAt) return result('problem', 'awaiting_registration');
  if (!team.briefId || team.brief?.status !== 'approved') {
    if (team.briefPreference !== 'own') return result('problem', 'awaiting_assignment');
    return result('problem', ['submitted', 'in_review'].includes(ownBrief?.status || '') ? 'own_review' : ownBrief?.status === 'revision_requested' ? 'own_changes' : ownBrief?.status === 'rejected' ? 'own_declined' : ownBrief?.status === 'approved' ? 'own_approved' : 'own_draft');
  }
  const stage = (key: string) => stages.find(s => s.workflowKey === key);
  const submission = (s: Stage | undefined) => submissions.find(item => item.stageId === s?.id &&
    (s?.workflowKey === 'warmup' ? warmupSubmissionMatchesTeam(item, team) : item.content?.briefId === team.briefId));
  const assessment = (s: Stage | undefined) => evaluations.find(item => item.stageId === s?.id);
  const releasedSubmission = (s: Stage | undefined, sub: Submission | undefined) => {
    if (!s || !sub) return undefined;
    if (!s.requiresAiEvaluation) return sub;
    const e = assessment(s);
    return releasedForSubmission(e, sub, team, s) ? Object.assign(new Submission(), sub, e!.publishedResult!.submissionResult) : undefined;
  };
  const stateFor = (s: Stage, sub: Submission | undefined): TeamProgrammeProgress => {
    const e = assessment(s);
    const published = !!sub && releasedForSubmission(e, sub, team, s);
    const publication = s.requiresAiEvaluation ? published && e?.isPublished ? 'published' : 'unpublished' : null;
    const outcomeStatus = published && e?.isPublished ? e.publishedResult!.submissionResult.status : sub?.status;
    let state: TeamProgrammeProgress['state'] = !sub ? 'not_submitted' : outcomeStatus === SubmissionStatus.DRAFT ? 'draft'
      : outcomeStatus === SubmissionStatus.REJECTED ? 'changes_requested'
      : [SubmissionStatus.APPROVED, SubmissionStatus.EVALUATED].includes(outcomeStatus) ? 'approved' : 'awaiting_review';
    if (s.requiresAiEvaluation && !published && state === 'approved') state = 'awaiting_review';
    // Staff see the latest draft assessment decision, but it cannot advance the programme until released.
    if (e && sub && !(published && e.isPublished) && sub.status !== SubmissionStatus.DRAFT && (e.aiScores?.length || e.humanScores?.length)) {
      const current = s.workflowKey === 'proposal' ? sameProposalEvaluation(e.proposalContext, proposalEvaluationContext(s, team, sub))
        : s.workflowKey === 'warmup' ? sameWarmupEvaluation(e.warmupContext, s, team, sub) : false;
      if (current) {
        try { state = (s.workflowKey === 'warmup' ? warmupScoreDecision(e).passed : resolvedEvaluationScores(e).every(c => c.score >= 3)) ? 'approved' : 'changes_requested'; }
        catch { state = 'assessment_incomplete'; }
      }
    }
    return result(s.workflowKey!, state, publication);
  };
  const proposalStage = stage('proposal'), proposal = submission(proposalStage);
  if (!proposalStage) return result('unconfigured', 'unconfigured');
  if (!proposalApprovedAt(releasedSubmission(proposalStage, proposal), team)) return {
    ...stateFor(proposalStage, proposal), warmupAvailable: (!!proposalSubmittedAt(proposal, team) || hasWarmupCarryover(team, submission(stage('warmup')))) && !!stage('warmup')?.isActive,
  };
  const warmupStage = stage('warmup'), warmup = submission(warmupStage);
  if (warmupStage && !warmupIsPassed(releasedSubmission(warmupStage, warmup), warmupStage, team)) return stateFor(warmupStage, warmup);
  // Stage 5 is automatic: passing the released warmup completes it without a separate submission.
  const buildStage = stage('build'), final = submission(buildStage);
  if (!buildStage) return result('unconfigured', 'unconfigured');
  const releasedFinal = releasedSubmission(buildStage, final);
  if (releasedFinal && [SubmissionStatus.APPROVED, SubmissionStatus.EVALUATED].includes(releasedFinal.status)) return result('completed', 'completed', buildStage.requiresAiEvaluation ? 'published' : null);
  return stateFor(buildStage, final);
}

/** Bounded query count, skinny records, no calls to progress()/rolling-clock reconciliation on list reads. */
export async function loadTeamProgramme(manager: EntityManager, cohortId?: string) {
  const teamQuery = manager.createQueryBuilder(Team, 't').leftJoinAndSelect('t.brief', 'b')
    .select(['t.id', 't.cohortId', 't.status', 't.briefId', 't.briefAssignmentId', 't.briefPreference', 't.registeredAt', 't.warmupCarryover', 'b.id', 'b.status']);
  if (cohortId) teamQuery.where('t.cohortId = :cohortId', { cohortId });
  const teams = await teamQuery.getMany();
  if (!teams.length) return new Map<string, TeamProgrammeProgress>();
  const ids = teams.map(t => t.id), cohortIds = [...new Set(teams.map(t => t.cohortId))];
  const subQuery = manager.createQueryBuilder(Submission, 's').where('s.teamId IN (:...ids)', { ids });
  const subFields = ['id', 'teamId', 'stageId', 'status', 'version', 'submittedAt', 'approvedAt', 'evaluatedAt', 'githubUrl', 'feedback'];
  subQuery.select(subFields.map(field => `s.${field} AS "${field}"`))
    .addSelect(`jsonb_build_object('briefId', s.content->'briefId', 'deploymentUrl', s.content->'deploymentUrl')`, 'content');
  const evalQuery = manager.createQueryBuilder(Evaluation, 'e').where('e.teamId IN (:...ids)', { ids });
  const evalFields = ['id', 'teamId', 'stageId', 'proposalContext', 'warmupContext', 'aiScores', 'humanScores', 'scoringRubric', 'isPublished', 'aiOverallScore', 'humanOverallScore'];
  evalQuery.select(evalFields.map(field => `e.${field} AS "${field}"`)).addSelect(`CASE WHEN e.published_result IS NULL THEN NULL ELSE jsonb_build_object(
    'proposalContext', e.published_result->'proposalContext', 'warmupContext', e.published_result->'warmupContext',
    'submissionResult', e.published_result->'submissionResult') END`, 'publishedResult');
  const [stages, submissions, evaluations, ownBriefs, memberships] = await Promise.all([
    manager.find(Stage, { where: { cohortId: In(cohortIds) } }), subQuery.getRawMany(), evalQuery.getRawMany(),
    manager.find(Brief, { where: { submittedByTeamId: In(ids), source: 'team' }, select: { id: true, submittedByTeamId: true, status: true, createdAt: true }, order: { createdAt: 'DESC' } }),
    manager.createQueryBuilder(TeamMember, 'm').select('m.teamId', 'teamId')
      .addSelect(`COUNT(*) FILTER (WHERE m.status = 'confirmed')`, 'confirmed')
      .addSelect(`COUNT(*) FILTER (WHERE m.status = 'pending')`, 'pending')
      .where('m.teamId IN (:...ids)', { ids }).groupBy('m.teamId').getRawMany(),
  ]);
  const grouped = <T>(rows: T[], key: (row: T) => string) => { const map = new Map<string, T[]>(); for (const row of rows) { const k = key(row); if (!map.has(k)) map.set(k, []); map.get(k)!.push(row); } return map; };
  const byCohort = grouped(stages, s => s.cohortId), byTeam = grouped(submissions as Submission[], s => s.teamId), evals = grouped(evaluations as Evaluation[], e => e.teamId);
  const own = grouped(ownBriefs, b => b.submittedByTeamId!), rosters = new Map(memberships.map(m => [m.teamId, { confirmed: Number(m.confirmed), pending: Number(m.pending) }]));
  return new Map(teams.map(team => [team.id, teamProgrammeProgress(team, byCohort.get(team.cohortId) || [], byTeam.get(team.id) || [], evals.get(team.id) || [], own.get(team.id)?.[0], rosters.get(team.id) || { confirmed: 0, pending: 0 })]));
}
