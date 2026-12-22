import 'reflect-metadata';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Cohort, CohortStatus } from '@/database/entities/cohort.entity';
import { Team, TeamMember, TeamMemberStatus, TeamRole, TeamStatus } from '@/database/entities/team.entity';
import { Participant } from '@/database/entities/participant.entity';
import { Brief, BriefStatus } from '@/database/entities/brief.entity';
import { Stage, StageType, Submission, SubmissionStatus } from '@/database/entities/stage.entity';
import { Evaluation } from '@/database/entities/evaluation.entity';
import { TeamsService } from '@/modules/teams/teams.service';
import { TeamQueryDto } from '@/modules/teams/dto/team.dto';
import { loadTeamProgramme, validateTeamProgrammeFilter } from '@/common/services/team-programme';
import { PROPOSAL_EVALUATION_RUBRIC, proposalEvaluationContext } from '@/modules/evaluations/proposal-evaluation';
import { WARMUP_RUBRIC } from '@/modules/evaluations/warmup-rubric';
import { warmupEvaluationContext } from '@/common/services/warmup-evaluation';
import { warmupConfigHash } from '@/common/services/team-workflow';
import { snapshotEvaluation } from '@/common/services/evaluation-publication';

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)('Staff team current-stage filters', () => {
  let db: DataSource, service: TeamsService, cohort: Cohort, stages: Stage[], brief: Brief;
  beforeAll(async () => {
    const url = new URL(databaseUrl!); if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('Disposable local database required');
    db = await new DataSource({ type: 'postgres', url: databaseUrl, entities: [path.join(__dirname, '../../src/database/entities/*.entity.ts')], migrations: [path.join(__dirname, '../../src/database/migrations/*.ts')] }).initialize(); await db.runMigrations();
    service = Object.assign(Object.create(TeamsService.prototype), { teamRepository: db.getRepository(Team) });
  }, 120000);
  afterAll(async () => { await db?.destroy(); });
  beforeEach(async () => {
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    stages = [];
    for (const [index, key] of ['team', 'problem', 'proposal', 'warmup', 'evaluation', 'build'].entries()) stages.push(await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: key as any, number: index + 1, name: key, isActive: true, requiresAiEvaluation: ['proposal', 'warmup', 'build'].includes(key), type: StageType.MIXED, deadline: new Date('2040-01-01'), requirements: {} }));
    brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: 'Synthetic brief', description: 'Synthetic', problemStatement: 'Synthetic', expectedOutcomes: 'Synthetic', status: BriefStatus.APPROVED });
  });
  async function team(options: Partial<Team> = {}) {
    const row = await db.getRepository(Team).save({ cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID(), registeredAt: new Date(), briefId: brief.id, briefAssignmentId: randomUUID(), status: TeamStatus.FORMING, ...options });
    const participant = await db.getRepository(Participant).save({ cohortId: cohort.id, participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: 'Synthetic', lastName: 'Lead', country: 'Ghana' });
    await db.getRepository(TeamMember).save({ teamId: row.id, participantId: participant.id, role: TeamRole.LEAD, status: TeamMemberStatus.CONFIRMED });
    return db.getRepository(Team).findOneByOrFail({ id: row.id });
  }
  async function assessment(t: Team, stage: Stage, pass = true, published = false) {
    const warmup = stage.workflowKey === 'warmup';
    const s = await db.getRepository(Submission).save({ teamId: t.id, stageId: stage.id, content: { briefId: brief.id, deploymentUrl: 'https://example.test/todo' }, githubUrl: 'https://github.com/example/todo', status: SubmissionStatus.PENDING_APPROVAL, submittedAt: new Date() });
    const rubric = warmup ? WARMUP_RUBRIC.criteria : PROPOSAL_EVALUATION_RUBRIC.criteria;
    const scores = rubric.map((c, i) => ({ criterionId: c.id, criterionName: c.name, score: pass || i ? (warmup ? 2 : 3) : 1, maxScore: c.maxScore, explanation: 'Synthetic evidence', confidence: 1 }));
    const e = await db.getRepository(Evaluation).save({ teamId: t.id, cohortId: cohort.id, stageId: stage.id, scoringRubric: [...rubric], aiScores: scores, aiOverallScore: 65, ...(warmup ? { warmupContext: warmupEvaluationContext(stage, t, s) } : { proposalContext: proposalEvaluationContext(stage, t, s) }), isPublished: published });
    if (published) {
      s.status = pass ? warmup ? SubmissionStatus.EVALUATED : SubmissionStatus.APPROVED : SubmissionStatus.REJECTED;
      s.approvedAt = pass ? new Date() : undefined; s.evaluatedAt = new Date();
      if (warmup) s.feedback = { warmup: { ...e.warmupContext!, passed: pass, configHash: warmupConfigHash(stage) } } as any;
      await db.getRepository(Submission).save(s); e.publishedResult = snapshotEvaluation(e, s); await db.getRepository(Evaluation).save(e);
    }
    return { s, e };
  }
  const list = (options: Partial<TeamQueryDto> = {}) => service.findAll({ cohortId: cohort.id, includeProgramme: true, ...options });
  it('stage alone filters all matching teams before pagination; already advanced teams are excluded', async () => {
    const rows = await Promise.all(Array.from({ length: 23 }, () => team()));
    const advanced = await team(); await assessment(advanced, stages[2], true, true);
    const p1 = await list({ programmeStage: 'proposal', limit: 20, page: 1 }), p2 = await list({ programmeStage: 'proposal', limit: 20, page: 2 });
    expect(p1.total).toBe(23); expect(p1.data).toHaveLength(20); expect(p2.data).toHaveLength(3);
    expect(new Set([...p1.data, ...p2.data].map(t => t.id))).toEqual(new Set(rows.map(t => t.id)));
    expect(p1.stageCounts).toMatchObject({ proposal: 23, warmup: 1 });
    expect(p1.data.every(t => t.status === 'forming' && t.programme?.key === 'proposal')).toBe(true);
  });
  it('narrows draft approvals and changes requested independently by publication', async () => {
    const approved = await team(), changes = await team(), publishedChanges = await team();
    await assessment(approved, stages[2]); await assessment(changes, stages[2], false); await assessment(publishedChanges, stages[2], false, true);
    expect((await list({ programmeStage: 'proposal' })).total).toBe(3);
    expect((await list({ programmeStage: 'proposal', stageState: 'approved', publication: 'unpublished' })).data.map(t => t.id)).toEqual([approved.id]);
    expect((await list({ programmeStage: 'proposal', stageState: 'changes_requested', publication: 'published' })).data.map(t => t.id)).toEqual([publishedChanges.id]);
    expect((await list({ programmeStage: 'proposal', stageState: 'changes_requested', publication: 'unpublished' })).data.map(t => t.id)).toEqual([changes.id]);
  });
  it('keeps proposal pending while warmup is available; publishing warmup moves it to build only after proposal approval', async () => {
    const t = await team(); const proposal = await assessment(t, stages[2], true, false);
    let progress = (await list()).data[0].programme!; expect(progress).toMatchObject({ key: 'proposal', state: 'approved', warmupAvailable: true, publication: 'unpublished' });
    proposal.s.status = SubmissionStatus.APPROVED; proposal.s.approvedAt = new Date(); await db.manager.save(Submission, proposal.s);
    proposal.e.publishedResult = snapshotEvaluation(proposal.e, proposal.s); proposal.e.isPublished = true; await db.manager.save(Evaluation, proposal.e);
    const w = await assessment(t, stages[3], true, false);
    expect((await list({ programmeStage: 'warmup', stageState: 'approved', publication: 'unpublished' })).total).toBe(1);
    w.s.status = SubmissionStatus.EVALUATED; w.s.evaluatedAt = new Date(); w.s.feedback = { warmup: { ...w.e.warmupContext!, passed: true } } as any; await db.manager.save(Submission, w.s);
    w.e.isPublished = true; w.e.publishedResult = snapshotEvaluation(w.e, w.s); await db.manager.save(Evaluation, w.e);
    progress = (await list()).data[0].programme!; expect(progress.key).toBe('build');
    expect((await list({ programmeStage: 'warmup' })).total).toBe(0);
  });
  it('ignores stale evaluation/submission contexts after reassignment or resubmission', async () => {
    const t = await team(); const { s } = await assessment(t, stages[2], true, true);
    await db.manager.update(Submission, s.id, { version: s.version + 1, status: SubmissionStatus.PENDING_APPROVAL });
    expect((await list()).data[0].programme).toMatchObject({ key: 'proposal', state: 'awaiting_review', publication: 'unpublished' });
    await db.manager.update(Submission, s.id, { content: { briefId: randomUUID() } });
    expect((await list()).data[0].programme).toMatchObject({ key: 'proposal', state: 'not_submitted' });
  });
  it('resolves problem-selection subfilters and leaves automatic stages empty without inventing progress', async () => {
    await team({ briefId: null as any, registeredAt: null });
    const own = await team({ briefId: null as any, briefPreference: 'own' as any });
    await db.manager.save(Brief, { cohortId: cohort.id, submittedByTeamId: own.id, source: 'team', title: 'Synthetic own', description: 'Synthetic', problemStatement: 'Synthetic', expectedOutcomes: 'Synthetic', status: BriefStatus.REVISION_REQUESTED });
    expect((await list({ programmeStage: 'problem' })).total).toBe(2);
    expect((await list({ programmeStage: 'problem', stageState: 'own_changes' })).data.map(t => t.id)).toEqual([own.id]);
    expect((await list({ programmeStage: 'problem', stageState: 'awaiting_registration' })).total).toBe(1);
    expect((await list({ programmeStage: 'evaluation' })).total).toBe(0);
  });
  it('keeps completed and disqualified teams distinct and excludes deleted memberships and other cohorts', async () => {
    const t = await team(); await db.manager.update(Team, t.id, { status: TeamStatus.DISQUALIFIED });
    expect((await list({ programmeStage: 'disqualified' })).total).toBe(1);
    await db.manager.softDelete(TeamMember, { teamId: t.id }); await db.manager.update(Team, t.id, { status: TeamStatus.FORMING });
    expect((await list({ programmeStage: 'team', stageState: 'no_members' })).total).toBe(1);
    const other = await db.manager.save(Cohort, { name: 'Other synthetic', status: CohortStatus.ACTIVE });
    expect((await loadTeamProgramme(db.manager, other.id)).size).toBe(0);
  });
  it('uses human overrides per criterion for unpublished decisions', async () => {
    const t = await team(); const { e } = await assessment(t, stages[2], false, false);
    const c = PROPOSAL_EVALUATION_RUBRIC.criteria[0];
    await db.manager.update(Evaluation, e.id, { humanScores: [{ criterionId: c.id, criterionName: c.name, maxScore: 5, score: 3 }] });
    expect((await list({ programmeStage: 'proposal', stageState: 'approved', publication: 'unpublished' })).total).toBe(1);
    await db.manager.update(Evaluation, e.id, { humanScores: [{ criterionId: c.id, criterionName: c.name, maxScore: 5, score: 1 }] });
    expect((await list({ programmeStage: 'proposal', stageState: 'changes_requested' })).total).toBe(1);
  });
  it('uses the actual released decision when eligibility prevented approval despite passing scores', async () => {
    const t = await team(); const { e, s } = await assessment(t, stages[2], true, true);
    s.status = SubmissionStatus.REJECTED; s.approvedAt = undefined;
    await db.manager.update(Submission, s.id, { status: SubmissionStatus.REJECTED, approvedAt: null as any });
    e.publishedResult = snapshotEvaluation(e, s); await db.manager.save(Evaluation, e);
    expect((await list({ programmeStage: 'proposal', stageState: 'changes_requested', publication: 'published' })).total).toBe(1);
  });
  it('preserves a released proposal pass while staff change its unpublished assessment', async () => {
    const t = await team(); const { e } = await assessment(t, stages[2], true, true);
    const c = PROPOSAL_EVALUATION_RUBRIC.criteria[0];
    await db.manager.update(Evaluation, e.id, { isPublished: false, humanScores: [{ criterionId: c.id, criterionName: c.name, maxScore: 5, score: 1 }] });
    expect((await list()).data[0].programme?.key).toBe('warmup');
    expect((await list({ programmeStage: 'proposal' })).total).toBe(0);
  });
  it('applies search and brief filters together with stage filters and uses a fixed query count', async () => {
    await team({ name: 'Synthetic Alpha' }); await team({ name: 'Synthetic Beta' });
    const queries: string[] = [], original = db.logger.logQuery.bind(db.logger);
    db.logger.logQuery = (query, parameters, runner) => { queries.push(query); original(query, parameters, runner); };
    try {
      const result = await list({ programmeStage: 'proposal', search: 'alpha', hasbrief: true, limit: 500 });
      expect(result.total).toBe(1); expect(result.data[0].name).toBe('Synthetic Alpha');
      expect(queries.filter(q => /^SELECT/i.test(q)).length).toBeLessThanOrEqual(10);
      expect(queries.some(q => /^(UPDATE|INSERT|DELETE)/i.test(q))).toBe(false);
    } finally { db.logger.logQuery = original; }
  });
  it('enforces dependent filter validation and accepts query boolean strings', async () => {
    expect(await validate(plainToInstance(TeamQueryDto, { includeProgramme: 'true', programmeStage: 'proposal', publication: 'published' }))).toHaveLength(0);
    expect(await validate(plainToInstance(TeamQueryDto, { programmeStage: 'bad' }))).not.toHaveLength(0);
    expect(() => validateTeamProgrammeFilter({ publication: 'published' })).toThrow('Select a stage');
    await expect(list({ programmeStage: 'problem', publication: 'published' })).rejects.toThrow('Publication filtering');
    await expect(list({ programmeStage: 'proposal', stageState: 'own_changes' })).rejects.toThrow('review state');
  });
});
