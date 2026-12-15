import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { Reflector } from '@nestjs/core';
import { TEAM_WORKFLOW_STEPS } from '@acmp/shared';
import { Cohort, CohortStatus } from '@/database/entities/cohort.entity';
import { Team, TeamMember, TeamRole } from '@/database/entities/team.entity';
import { Participant, ParticipantPreference } from '@/database/entities/participant.entity';
import { Brief, BriefStatus } from '@/database/entities/brief.entity';
import { Stage, Submission, SubmissionHistory, SubmissionStatus, TeamStageTiming } from '@/database/entities/stage.entity';
import { User } from '@/database/entities/user.entity';
import { ParticipantsService } from "@/modules/participants/participants.service";
import { CohortsService } from '@/modules/cohorts/cohorts.service';
import { CohortsController } from '@/modules/cohorts/cohorts.controller';
import { RolesGuard } from '@/auth/guards/roles.guard';
import { validateCohortDeadlineStages } from "@/common/services/cohort-team-deadlines";
import { resolveTeamStageTiming, applyTeamStageTiming } from '@/common/services/team-stage-timing';
import { assertJoiningWindow, teamRuleContext } from '@/common/services/team-rules';
import { warmupConfigHash } from '@/common/services/team-workflow';
import { TeamWorkflowService } from '@/modules/team-workflow/team-workflow.service';
import { SubmissionsService } from '@/modules/submissions/submissions.service';
import { DeadlineReminderService } from '@/modules/submissions/deadline-reminder.service';

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)('Per-team rolling deadlines in PostgreSQL', () => {
  let db: DataSource, cohort: Cohort, team: Team, stages: Stage[], lead: Participant;
  let cohorts: CohortsService, workflow: TeamWorkflowService, submissions: SubmissionsService;
  const days = 86400000;
  const uploads = { validateSubmissionDocuments: async (files: unknown[]) => files };
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('Disposable local database required');
    db = await new DataSource({ type: 'postgres', url: databaseUrl, entities: [path.join(__dirname, '../../src/database/entities/*.entity.ts')], migrations: [path.join(__dirname, '../../src/database/migrations/*.ts')] }).initialize();
    await db.runMigrations();
    cohorts = Object.assign(Object.create(CohortsService.prototype), { cohortRepository: db.getRepository(Cohort), stageRepository: db.getRepository(Stage), logger: { log: () => {} }, cacheService: { invalidateCohort: async () => {} } });
    workflow = new TeamWorkflowService(db.getRepository(Team), uploads as any, {} as any);
    submissions = new SubmissionsService(db.getRepository(Stage), db.getRepository(Submission), db.getRepository(SubmissionHistory), db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(User), {} as any, uploads as any);
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  beforeEach(async () => {
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    stages = [];
    for (const step of TEAM_WORKFLOW_STEPS) stages.push(await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: step.key, name: step.name, number: step.number, deadline: new Date('2000-01-01Z'), allowLateSubmissions: false }));
    await db.getRepository(Cohort).update(cohort.id, { teamJoiningStageId: stages[0].id, learningCertificationStageId: stages[2].id });
    team = await db.getRepository(Team).save({ name: randomUUID(), cohortId: cohort.id, inviteCode: randomUUID(), createdAt: new Date(Date.now() - 30 * days), registeredAt: new Date(Date.now() - 25 * days), competitionCountry: 'Ghana' });
    for (const index of [0, 1, 2]) {
      const person = await db.getRepository(Participant).save({ participantId: randomUUID(), email: randomUUID() + '@example.test', firstName: 'Synthetic', lastName: 'Learner', country: 'Ghana', cohortId: cohort.id, onboardingComplete: true, learningHalfwayReached: true, learningFinishedAllLessons: true, learningCertificateIssued: true, learningCertificateId: randomUUID(), learningCertificateDate: '2026-11-01', fieldOfStudy: 'Medicine', developmentExperience: true, testingExperience: true, deploymentExperience: true });
      await db.getRepository(ParticipantPreference).save({ participantId: person.id, matchingProfileCompletedAt: new Date(), preferredRole: 'builder' });
      await db.getRepository(TeamMember).save({ teamId: team.id, participantId: person.id, role: index ? TeamRole.MEMBER : TeamRole.LEAD });
      if (!index) lead = person;
    }
  });
  async function enable(open = true, allowance = 7) {
    return cohorts.configureStageTiming(cohort.id, { timingMode: 'rolling', formationOpen: open, stages: stages.filter(s => !['team', 'evaluation'].includes(s.workflowKey!)).map(s => ({ stageId: s.id, allowedDays: allowance })) });
  }
  async function assign() {
    const brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: randomUUID(), description: 'Test', problemStatement: 'Test', expectedOutcomes: 'Test', status: BriefStatus.APPROVED, problemCountry: 'Ghana' });
    await db.getRepository(Team).update(team.id, { briefId: brief.id, problemChosenAt: new Date() });
    team = await db.getRepository(Team).findOneByOrFail({ id: team.id });
    return brief;
  }
  it('restricts timing configuration to managers, rejects foreign stages and rolls back incomplete settings', async () => {
    const roles = new RolesGuard(new Reflector());
    const context = (role: string) => ({ getClass: () => CohortsController, getHandler: () => CohortsController.prototype.configureTiming, switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }) }) as any;
    for (const role of ['participant', 'mentor', 'organization', 'viewer', 'evaluator']) expect(() => roles.canActivate(context(role))).toThrow();
    expect(roles.canActivate(context('program_manager'))).toBe(true);
    await expect(cohorts.configureStageTiming(cohort.id, { timingMode: 'rolling', formationOpen: true, stages: [] })).rejects.toThrow('Set the number of days');
    await expect(cohorts.configureStageTiming(cohort.id, { timingMode: 'rolling', formationOpen: true, stages: [{ stageId: randomUUID(), allowedDays: 5 }] })).rejects.toThrow('participant action');
    expect((await db.getRepository(Cohort).findOneByOrFail({ id: cohort.id })).stageTimingMode).toBe('fixed');
    expect(await db.getRepository(TeamStageTiming).countBy({ teamId: team.id })).toBe(0);
  });
  it('preserves old dates, starts a fresh allowance, locks upcoming steps and records only one clock under concurrency', async () => {
    const enabled = await enable();
    const clocks = await Promise.all(Array.from({ length: 4 }, () => resolveTeamStageTiming(db.manager, team)));
    expect(clocks[0].get(stages[1].id)).toMatchObject({ startedAt: enabled.rollingStartedAt.toISOString(), dueAt: new Date(enabled.rollingStartedAt.getTime() + 7 * days).toISOString(), unlocked: true });
    expect(clocks[0].get(stages[2].id)).toMatchObject({ dueAt: null, startedAt: null, unlocked: false });
    expect(await db.getRepository(TeamStageTiming).countBy({ teamId: team.id, stageId: stages[1].id })).toBe(1);
    expect((await db.getRepository(Stage).findOneByOrFail({ id: stages[1].id })).deadline.toISOString()).toBe('2000-01-01T00:00:00.000Z');
    const participantStages = await submissions.personalizeStages(await submissions.getStages({ cohortId: cohort.id }), { id: lead.id, role: 'participant', cohortId: cohort.id });
    expect(participantStages.find(s => s.id === stages[2].id)?.isOpen()).toBe(false);
    const progress = await workflow.progress(team.id);
    expect(progress.steps[1]).toMatchObject({ status: 'available', timing: { allowedDays: 7 } });
    expect(progress.steps[2]).toMatchObject({ status: 'locked', deadline: null });
  });
  it('keeps legacy date bindings valid but renders no global deadlines and rejects date edits in rolling mode', async () => {
    const enabled = await enable();
    await expect(validateCohortDeadlineStages(db.manager, enabled)).resolves.toBeUndefined();
    expect(await cohorts.withTeamDeadlineView(enabled)).toMatchObject({ deadlines: {}, teamRuleDeadlines: { joining: null, certification: null } });
    await expect(submissions.updateStage(stages[1].id, { deadline: '2040-01-01T23:59:00Z' })).rejects.toThrow('day allowances');
    await expect(submissions.updateStage(stages[1].id, { instructions: 'Updated rolling instructions' })).resolves.toMatchObject({ instructions: 'Updated rolling instructions', deadline: new Date('2000-01-01Z') });
    const foreign = await db.getRepository(Cohort).save({ name: randomUUID() });
    await expect(validateCohortDeadlineStages(db.manager, Object.assign(new Cohort(), enabled, { id: foreign.id }))).rejects.toThrow('belonging');
  });
  it('uses open/closed formation instead of stale global deadlines without blocking registered teams', async () => {
    const open = await enable();
    expect(() => assertJoiningWindow(open)).not.toThrow();
    const closed = await enable(false);
    expect(() => assertJoiningWindow(closed)).toThrow('closed');
    expect((await teamRuleContext(db.manager, team.id)).report.registrationIssues.some(i => ['formation_closed', 'joining_stage', 'deadline'].includes(i.code))).toBe(false);
  });
  it('keeps an untouched team clock on its original allowance after a configuration edit and a new service instance', async () => {
    const first = await enable(true, 7);
    await new Promise(resolve => setTimeout(resolve, 10));
    await enable(true, 21);
    const clock = (await resolveTeamStageTiming(db.manager, team)).get(stages[1].id)!;
    expect(clock.allowedDays).toBe(7);
    expect(clock.dueAt).toBe(new Date(first.rollingStartedAt.getTime() + 7 * days).toISOString());
    expect((await enable()).rollingStartedAt).toEqual(first.rollingStartedAt);
  });
  it('unlocks proposal editing after assignment, uses personal windows and preserves the saved draft', async () => {
    await enable(); await assign();
    await expect(submissions.saveDraft(lead.id, { stageId: stages[2].id, content: { projectName: 'Preserved rolling proposal' } })).resolves.toMatchObject({ content: { projectName: 'Preserved rolling proposal', briefId: team.briefId } });
    const personalized = await applyTeamStageTiming(db.manager, await db.getRepository(Stage).findOneByOrFail({ id: stages[2].id }), team);
    expect(personalized.isOpen()).toBe(true);
    await db.getRepository(TeamStageTiming).update({ teamId: team.id, stageId: stages[2].id }, { dueAt: new Date(Date.now() - days) });
    await expect(submissions.saveDraft(lead.id, { stageId: stages[2].id, content: { projectName: 'Too late' } })).rejects.toThrow('not open');
    expect((await db.getRepository(Submission).findOneByOrFail({ teamId: team.id, stageId: stages[2].id })).content.projectName).toBe('Preserved rolling proposal');
  });
  it('applies the personal problem-selection window to ranking changes, including clearing rankings', async () => {
    await enable(); const brief = await assign();
    await resolveTeamStageTiming(db.manager, team);
    const participants = Object.assign(Object.create(ParticipantsService.prototype), { participantRepository: db.getRepository(Participant), preferenceRepository: db.getRepository(ParticipantPreference), cohortRepository: db.getRepository(Cohort) });
    await expect(participants.updateBriefRankings(lead.id, [brief.id])).resolves.toMatchObject({ briefRankings: [brief.id] });
    await db.getRepository(TeamStageTiming).update({ teamId: team.id, stageId: stages[1].id }, { dueAt: new Date(Date.now() - days) });
    await expect(participants.updateBriefRankings(lead.id, [brief.id])).rejects.toThrow('problem-selection window is closed');
    await expect(participants.updateBriefRankings(lead.id, [])).rejects.toThrow('problem-selection window is closed');
    expect((await db.getRepository(ParticipantPreference).findOneByOrFail({ participantId: lead.id })).briefRankings).toEqual([brief.id]);
  });
  it('starts the build allowance when a passed warmup and approval of the current proposal are both recorded', async () => {
    await enable(); await assign();
    const submitted = new Date();
    const proposal = await db.getRepository(Submission).save({ teamId: team.id, stageId: stages[2].id, status: SubmissionStatus.SUBMITTED, submittedAt: submitted, content: { briefId: team.briefId } });
    let clocks = await resolveTeamStageTiming(db.manager, team);
    expect(clocks.get(stages[3].id)).toMatchObject({ unlocked: true, startedAt: submitted.toISOString() });
    expect(clocks.get(stages[5].id)).toMatchObject({ unlocked: false, dueAt: null });
    expect(clocks.get(stages[4].id)).toMatchObject({ unlocked: true, completedAt: null });
    const evaluated = new Date();
    await db.getRepository(Submission).save({ teamId: team.id, stageId: stages[3].id, status: SubmissionStatus.EVALUATED, submittedAt: submitted, evaluatedAt: evaluated, version: 1, content: { briefId: team.briefId, deploymentUrl: 'https://example.test' }, githubUrl: 'https://github.com/example/test', feedback: { warmup: { passed: true, summary: 'Passed', deploymentUrl: 'https://example.test', repositoryUrl: 'https://github.com/example/test', submissionVersion: 1, briefId: team.briefId!, checkedAt: evaluated.toISOString(), configHash: warmupConfigHash(stages[3]) } } });
    clocks = await resolveTeamStageTiming(db.manager, team);
    expect(clocks.get(stages[4].id)?.completedAt).toBe(evaluated.toISOString());
    expect(clocks.get(stages[5].id)).toMatchObject({ unlocked: false, dueAt: null });
    const approvedAt = new Date(evaluated.getTime() + 1000);
    await db.getRepository(Submission).update(proposal.id, { status: SubmissionStatus.APPROVED, approvedAt });
    clocks = await resolveTeamStageTiming(db.manager, team);
    expect(clocks.get(stages[5].id)).toMatchObject({ unlocked: true, startedAt: approvedAt.toISOString(), dueAt: new Date(approvedAt.getTime() + 7 * days).toISOString() });
  });
  it('opens warmup when certificate evidence fails the personal proposal deadline and keeps build locked', async () => {
    await enable(); await assign();
    await resolveTeamStageTiming(db.manager, team);
    const submittedAt = new Date();
    await db.getRepository(Submission).save({ teamId: team.id, stageId: stages[2].id, status: SubmissionStatus.SUBMITTED, submittedAt, content: { briefId: team.briefId } });
    await db.getRepository(TeamStageTiming).update({ teamId: team.id, stageId: stages[2].id }, { dueAt: new Date('2026-10-01Z') });
    const clocks = await resolveTeamStageTiming(db.manager, team);
    expect(clocks.get(stages[2].id)?.completedAt).toBeNull();
    expect(clocks.get(stages[3].id)).toMatchObject({
      unlocked: true, startedAt: submittedAt.toISOString(), dueAt: new Date(submittedAt.getTime() + 7 * days).toISOString(),
    });
    expect(clocks.get(stages[5].id)).toMatchObject({ unlocked: false, dueAt: null });
    const progress = await workflow.progress(team.id);
    expect(progress.learningComplete).toBe(false);
    expect(progress.steps[3].status).toBe('available');
  });
  it('sends reminders with the individual deadline and never the obsolete cohort deadline', async () => {
    await enable(); await resolveTeamStageTiming(db.manager, team);
    const due = new Date(Date.now() + 23.5 * 3600000);
    await db.getRepository(TeamStageTiming).update({ teamId: team.id, stageId: stages[1].id }, { dueAt: due });
    const push = { sendToExternalUserIds: jest.fn().mockResolvedValue({ success: true }) };
    const reminders = new DeadlineReminderService(db.getRepository(Stage), db.getRepository(Submission), db.getRepository(Team), db.getRepository(TeamMember), push as any);
    await reminders.sendDeadlineReminders(24);
    expect(push.sendToExternalUserIds).toHaveBeenCalledWith(expect.arrayContaining([`participant:${lead.id}`]), expect.objectContaining({ data: expect.objectContaining({ stageId: stages[1].id, deadline: due.toISOString() }) }));
  });
  it('serializes ordinary cohort edits with timing changes without losing either change', async () => {
    for (const allowance of [7, 8, 9]) {
      const name = `Concurrent cohort edit ${randomUUID()}`;
      await Promise.all([enable(true, allowance), cohorts.update(cohort.id, { name })]);
      expect(await db.getRepository(Cohort).findOneByOrFail({ id: cohort.id })).toMatchObject({ name, stageTimingMode: 'rolling', formationOpen: true });
      expect((await db.getRepository(Stage).findOneByOrFail({ id: stages[1].id })).allowedDays).toBe(allowance);
    }
  });
  it('records learning eligibility once and only restarts that event after a real loss of eligibility', async () => {
    const initial = await db.getRepository(Participant).findOneByOrFail({ id: lead.id });
    await db.getRepository(Participant).update(lead.id, { learningCertificateId: randomUUID(), learningImportedAt: new Date(), city: 'Accra' });
    const corrected = await db.getRepository(Participant).findOneByOrFail({ id: lead.id });
    expect(corrected.learningCompletedAt).toEqual(initial.learningCompletedAt);
    await db.getRepository(Participant).update(lead.id, { learningFinishedAllLessons: false });
    expect((await db.getRepository(Participant).findOneByOrFail({ id: lead.id })).learningCompletedAt).toBeNull();
    await new Promise(resolve => setTimeout(resolve, 10));
    await db.getRepository(Participant).update(lead.id, { learningFinishedAllLessons: true });
    expect((await db.getRepository(Participant).findOneByOrFail({ id: lead.id })).learningCompletedAt!.getTime()).toBeGreaterThan(initial.learningCompletedAt!.getTime());
  });
  it('retains both brief histories and restores the original deadline when staff reassign an earlier brief', async () => {
    await enable(); const first = await assign();
    await resolveTeamStageTiming(db.manager, team);
    const expired = new Date(Date.now() - days);
    await db.getRepository(TeamStageTiming).update({ teamId: team.id, stageId: stages[2].id }, { dueAt: expired });
    const second = await assign();
    const replacement = (await resolveTeamStageTiming(db.manager, team)).get(stages[2].id)!;
    expect(Date.parse(replacement.dueAt!)).toBeGreaterThan(Date.now());
    await db.getRepository(Team).update(team.id, { briefId: first.id, problemChosenAt: new Date() });
    team = await db.getRepository(Team).findOneByOrFail({ id: team.id });
    expect((await resolveTeamStageTiming(db.manager, team)).get(stages[2].id)?.dueAt).toBe(expired.toISOString());
    expect((await db.getRepository(TeamStageTiming).findBy({ teamId: team.id, stageId: stages[2].id })).map(row => row.contextBriefId).sort()).toEqual([first.id, second.id].sort());
  });
  it('locks downstream stages after registration is cleared without resetting recorded deadlines', async () => {
    await enable(); await assign();
    await db.getRepository(Submission).save({ teamId: team.id, stageId: stages[2].id, status: SubmissionStatus.SUBMITTED, submittedAt: new Date(), content: { briefId: team.briefId } });
    const before = await resolveTeamStageTiming(db.manager, team);
    await db.getRepository(Team).update(team.id, { registeredAt: null });
    const progress = await workflow.progress(team.id);
    expect(progress.steps[2]).toMatchObject({ completed: false, status: 'locked' });
    expect(progress.steps[3]).toMatchObject({ completed: false, status: 'locked', deadline: before.get(stages[3].id)!.dueAt });
  });
  it('does not rewrite recorded timings when progress has not changed', async () => {
    await enable(); await assign(); await resolveTeamStageTiming(db.manager, team);
    const before = await db.getRepository(TeamStageTiming).findBy({ teamId: team.id });
    await new Promise(resolve => setTimeout(resolve, 15));
    await resolveTeamStageTiming(db.manager, team);
    expect(await db.getRepository(TeamStageTiming).findBy({ teamId: team.id })).toEqual(before);
  });
  it('handles a removed participant record as ineligible instead of crashing the programme pages', async () => {
    await enable(); await assign(); await db.getRepository(Participant).softDelete(lead.id);
    await expect(workflow.progress(team.id)).resolves.toMatchObject({ learningComplete: false });
  });
  it('starts warmup from proposal submission and preserves the deadline after learning is completed', async () => {
    await db.getRepository(Participant).update(lead.id, { learningFinishedAllLessons: false });
    await enable(); await assign();
    const baseline = new Date(Date.now() - days);
    await db.getRepository(Cohort).update(cohort.id, { rollingStartedAt: baseline });
    await db.getRepository(Team).update(team.id, { problemChosenAt: new Date(Date.now() - 3 * days) });
    await db.getRepository(Submission).save({ teamId: team.id, stageId: stages[2].id, status: SubmissionStatus.SUBMITTED, submittedAt: new Date(Date.now() - 2 * days), content: { briefId: team.briefId } });
    const before = (await resolveTeamStageTiming(db.manager, team)).get(stages[3].id)!;
    expect(before).toMatchObject({ unlocked: true, startedAt: baseline.toISOString(), dueAt: new Date(baseline.getTime() + 7 * days).toISOString() });
    const completionRecorded = new Date();
    await db.getRepository(Participant).update(lead.id, { learningFinishedAllLessons: true, learningImportedAt: completionRecorded });
    const clock = (await resolveTeamStageTiming(db.manager, team)).get(stages[3].id)!;
    expect(clock).toEqual(before);
  });
  it('keeps the entity schema aligned with migrations', async () => { expect((await db.driver.createSchemaBuilder().log()).upQueries.map(q => q.query)).toEqual([]); });
});
