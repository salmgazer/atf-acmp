import "reflect-metadata";
import { DataSource } from "typeorm";
import { randomUUID, createHash } from "crypto";
import * as path from "path";
import { TEAM_WORKFLOW_STEPS } from "@acmp/shared";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Team, TeamMember } from "@/database/entities/team.entity";
import { Participant, ParticipantPreference } from "@/database/entities/participant.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Stage, StageType, Submission, SubmissionHistory, SubmissionStatus, TeamStageTiming } from "@/database/entities/stage.entity";
import { Evaluation, EvaluationJob, EvaluationJobStatus } from "@/database/entities/evaluation.entity";
import { User, Role } from "@/database/entities/user.entity";
import { Vertical } from "@/database/entities/vertical.entity";
import { correctCrossTeamBriefs } from "@/common/services/team-brief-correction";
import { verifyBriefCorrection, releaseBriefCorrectionNotices, releaseBriefCorrectionInApp } from "@/common/services/brief-correction-verification";
import { snapshotEvaluation, participantSubmissionView } from "@/common/services/evaluation-publication";
import { warmupConfigHash, warmupIsPassed } from "@/common/services/team-workflow";
import { warmupEvaluationContext } from "@/common/services/warmup-evaluation";
import { resolveTeamStageTiming } from "@/common/services/team-stage-timing";
import { WARMUP_RUBRIC } from "@/modules/evaluations/warmup-rubric";
import { TeamsService } from "@/modules/teams/teams.service";
import { EvaluationsService } from "@/modules/evaluations/evaluations.service";
import { BriefCorrectionNotificationsService } from "@/modules/brief-assignment-notifications/brief-correction-notifications.service";

const url = process.env.ACMP_TEST_DATABASE_URL;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
(url ? describe : describe.skip)("Private team brief correction and deferred communication", () => {
  let db: DataSource, cohort: Cohort, actor: User, stages: Stage[], vertical: Vertical;
  beforeAll(async () => {
    const target = new URL(url!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(target.pathname) || !["localhost", "127.0.0.1", "postgres"].includes(target.hostname)) throw Error("Disposable local test database required");
    db = await new DataSource({ type: "postgres", url, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await db.runMigrations();
    actor = await db.getRepository(User).save({ email: `${randomUUID()}@example.test`, role: Role.SUPER_ADMIN });
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  beforeEach(async () => {
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE, stageTimingMode: "rolling", formationOpen: true, rollingStartedAt: new Date() });
    vertical = await db.getRepository(Vertical).save({ name: "Health", cohortId: cohort.id });
    stages = []; let previous: string | null = null;
    for (const step of TEAM_WORKFLOW_STEPS) {
      const stage = await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: step.key, number: step.number, name: step.name,
        previousStageId: previous, allowedDays: ["team", "evaluation"].includes(step.key) ? null : 7,
        type: StageType.MIXED, requiresAiEvaluation: ["proposal", "warmup"].includes(step.key),
        requirements: step.key === "warmup" ? { exerciseUrl: "https://example.test/exercise" } : {}, deadline: new Date("2040-01-01") });
      stages.push(stage); previous = stage.id;
    }
  });
  afterEach(async () => { await db.getRepository(Cohort).softDelete(cohort.id); });
  const stage = (key: string) => stages.find(s => s.workflowKey === key)!;
  async function team(registered = true) {
    const t = await db.getRepository(Team).save({ cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID(), registeredAt: registered ? new Date() : null, competitionCountry: "Ghana" });
    for (let i = 0; i < 3; i++) {
      const p = await db.getRepository(Participant).save({ cohortId: cohort.id, participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Member", country: "Ghana", onboardingComplete: true, learningHalfwayReached: true });
      await db.getRepository(ParticipantPreference).save({ participantId: p.id, firstChoiceSector: "health", matchingProfileCompletedAt: new Date() });
      await db.getRepository(TeamMember).save({ teamId: t.id, participantId: p.id, status: "confirmed" as any, role: i ? "member" as any : "lead" as any });
    }
    return t;
  }
  async function brief(source: "team" | "partner" = "partner", creator?: Team, country = "Ghana", maxTeams = 25) {
    return db.getRepository(Brief).save({ cohortId: cohort.id, title: `${source} ${randomUUID()}`, description: "A sufficiently detailed synthetic test problem", problemStatement: "Test", expectedOutcomes: "Test", status: BriefStatus.APPROVED, source, submittedByTeamId: creator?.id, shareWithTeams: source === "team", verticalId: vertical.id, problemCountry: country, maxTeams });
  }
  async function setup(registered = true) {
    const creator = await team(), affected = await team(registered), own = await brief("team", creator), replacement = await brief();
    await db.getRepository(Team).update([creator.id, affected.id], { briefId: own.id, problemChosenAt: new Date() });
    const assigned = await db.getRepository(Team).findOneByOrFail({ id: affected.id });
    const proposal = await db.getRepository(Submission).save({ teamId: affected.id, stageId: stage("proposal").id, status: SubmissionStatus.APPROVED,
      content: { briefId: own.id, projectName: "Original proposal" }, fileUrls: [{ url: "https://example.test/original.pdf", name: "Original" } as any], submittedAt: new Date(), approvedAt: new Date() });
    return { creator, affected: assigned, own, replacement, proposal };
  }
  async function completedWarmup(t: Team) {
    const warmupStage = stage("warmup"), now = new Date();
    const sub = await db.getRepository(Submission).save({ teamId: t.id, stageId: warmupStage.id, status: SubmissionStatus.EVALUATED,
      content: { briefId: t.briefId, deploymentUrl: "https://example.test/todo" }, githubUrl: "https://github.com/example/todo", submittedAt: now,
      evaluatedAt: now, approvedAt: now, score: 100, feedback: { warmup: { passed: true, briefId: t.briefId!, submissionVersion: 1,
        deploymentUrl: "https://example.test/todo", repositoryUrl: "https://github.com/example/todo", configHash: warmupConfigHash(warmupStage), summary: "Passed", checkedAt: now.toISOString() } } });
    const e = db.getRepository(Evaluation).create({ teamId: t.id, cohortId: cohort.id, stageId: warmupStage.id, isPublished: true, publishedAt: now,
      aiEvaluatedAt: now, aiOverallScore: 100, finalScore: 100, scoringRubric: WARMUP_RUBRIC.criteria,
      aiScores: WARMUP_RUBRIC.criteria.map(c => ({ criterionId: c.id, criterionName: c.name, score: 3, maxScore: 3, confidence: 1, explanation: "Test evidence" })), warmupContext: warmupEvaluationContext(warmupStage, t, sub) });
    await db.getRepository(Evaluation).save(e); e.publishedResult = snapshotEvaluation(e, sub); await db.getRepository(Evaluation).save(e);
    return { sub: await db.getRepository(Submission).findOneByOrFail({ id: sub.id }), evaluation: await db.getRepository(Evaluation).findOneByOrFail({ id: e.id }) };
  }
  const preview = () => correctCrossTeamBriefs(db, { cohortId: cohort.id, actorId: actor.id });
  const apply = async () => correctCrossTeamBriefs(db, { cohortId: cohort.id, actorId: actor.id, apply: true, expectedSnapshot: (await preview()).snapshot });

  it("archives only affected proposals, grants exactly seven days, retains completed published warmups and releases notices separately", async () => {
    const fixture = await setup(), completed = await completedWarmup(fixture.affected);
    const before = digest(completed);
    const job = await db.getRepository(EvaluationJob).save({ teamId: fixture.affected.id, stageId: stage("proposal").id, cohortId: cohort.id, status: EvaluationJobStatus.PENDING });
    const plan = await preview(); expect(plan).toMatchObject({ affected: 1, matched: 1, notificationsEnabled: false });
    expect(await db.query("SELECT * FROM brief_correction_notices WHERE team_id=$1", [fixture.affected.id])).toHaveLength(0);
    const result = await apply(); expect(result).toMatchObject({ affected: 1, matched: 1, warmupsPreserved: 1 });
    const current = await db.getRepository(Team).findOneByOrFail({ id: fixture.affected.id });
    expect(current.briefId).toBe(fixture.replacement.id);
    expect((await db.getRepository(Team).findOneByOrFail({ id: fixture.creator.id })).briefId).toBe(fixture.own.id);
    const reset = await db.getRepository(Submission).findOneByOrFail({ id: fixture.proposal.id });
    expect(reset).toMatchObject({ content: { briefId: fixture.replacement.id }, fileUrls: [], status: "draft", submittedAt: null, approvedAt: null, version: 2 });
    expect((await db.getRepository(SubmissionHistory).findOneByOrFail({ submissionId: reset.id })).content.projectName).toBe("Original proposal");
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({ id: job.id })).status).toBe("cancelled");
    const after = { sub: await db.getRepository(Submission).findOneByOrFail({ id: completed.sub.id }), evaluation: await db.getRepository(Evaluation).findOneByOrFail({ id: completed.evaluation.id }) };
    expect(digest(after)).toBe(before);
    expect(warmupIsPassed(after.sub, stage("warmup"), current)).toBe(true);
    expect(await participantSubmissionView(db.manager, after.sub)).toMatchObject({ status: "evaluated", score: 100 });
    const clocks = await resolveTeamStageTiming(db.manager, current);
    expect(clocks.get(stage("warmup").id)?.completedAt).toBe(completed.sub.evaluatedAt!.toISOString());
    expect(clocks.get(stage("build").id)?.unlocked).toBe(false);
    const timing = clocks.get(stage("proposal").id)!;
    expect(Date.parse(timing.dueAt!) - Date.parse(timing.startedAt!)).toBe(7 * 86400000);
    const evaluations = new EvaluationsService(db.getRepository(Evaluation), db.getRepository(EvaluationJob), db.getRepository(Submission), db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(Stage), {} as any, {} as any);
    expect((await evaluations.getEvaluation(completed.evaluation.id)).id).toBe(completed.evaluation.id);
    const verification = await verifyBriefCorrection(db, result.batchId!, actor.id); expect(verification).toMatchObject({ verified: true, warmupRecordsUnchanged: true });
    expect(verification.counts).toEqual([{ phase: "assigned", status: "pending", enabled: false, count: 3 }]);
    expect((await releaseBriefCorrectionNotices(db, result.batchId!, actor.id)).newlyEnabled).toBe(3);
    expect((await releaseBriefCorrectionNotices(db, result.batchId!, actor.id)).newlyEnabled).toBe(0);
    expect((await apply()).affected).toBe(0);
    expect(await db.query("SELECT * FROM brief_assignment_notices WHERE team_id=$1", [current.id])).toHaveLength(0);
  });

  it("leaves ineligible teams for staff review and starts the seven-day clock only after a later suitable assignment", async () => {
    const f = await setup(false);
    const member = await db.getRepository(TeamMember).findOneByOrFail({ teamId: f.affected.id });
    await db.getRepository(Participant).update(member.participantId, { programmeOptedOut: true });
    const result = await apply(); expect(result).toMatchObject({ matched: 0, unmatched: 1 });
    expect((await db.getRepository(Team).findOneByOrFail({ id: f.affected.id })).briefId).toBeNull();
    expect(await db.getRepository(TeamStageTiming).countBy({ teamId: f.affected.id, stageId: stage("proposal").id })).toBe(0);
    await releaseBriefCorrectionNotices(db, result.batchId!, actor.id);
    await db.query("UPDATE brief_correction_notices SET email_sent_at=now() WHERE team_id=$1", [f.affected.id]);
    await releaseBriefCorrectionInApp(db, result.batchId!, actor.id);
    await db.query("UPDATE brief_correction_notices SET notification_sent_at=now(),status='sent' WHERE team_id=$1", [f.affected.id]);
    await db.getRepository(Participant).update(member.participantId, { programmeOptedOut: false });
    await db.getRepository(Team).update(f.affected.id, { registeredAt: new Date() });
    const manual = Object.assign(Object.create(TeamsService.prototype), { teamRepository: db.getRepository(Team), memberRepository: db.getRepository(TeamMember), briefRepository: db.getRepository(Brief) });
    await manual.assignBrief(f.affected.id, f.replacement.id);
    const clock = await db.getRepository(TeamStageTiming).findOneByOrFail({ teamId: f.affected.id, stageId: stage("proposal").id, contextBriefId: f.replacement.id });
    expect(clock.dueAt!.getTime() - clock.startedAt!.getTime()).toBe(7 * 86400000);
    expect(await db.query("SELECT * FROM brief_correction_notices WHERE team_id=$1 AND phase='assigned' AND enabled", [f.affected.id])).toHaveLength(3);
  });

  it("rejects changed snapshots and never substitutes an unrelated country or a zero-fit brief", async () => {
    const f = await setup(), plan = await preview();
    await db.getRepository(Brief).update(f.replacement.id, { problemCountry: "Nigeria" });
    await expect(correctCrossTeamBriefs(db, { cohortId: cohort.id, actorId: actor.id, apply: true, expectedSnapshot: plan.snapshot })).rejects.toThrow("inputs changed");
    expect((await db.getRepository(Team).findOneByOrFail({ id: f.affected.id })).briefId).toBe(f.own.id);
    expect((await preview()).matched).toBe(0);
    await db.getRepository(Brief).update(f.replacement.id, { problemCountry: "Ghana", verticalId: null as any });
    expect((await preview()).matched).toBe(0);
  });

  it("never delivers disabled notices and retries notifications without resending a checkpointed email", async () => {
    const f = await setup(), result = await apply();
    const emailTimes: number[] = [];
    const email = { sendBriefCorrectionEmail: jest.fn(async () => { emailTimes.push(Date.now()); }) };
    const notifications = { create: jest.fn(async () => { throw Error("Temporary notification failure"); }) };
    const delivery = new BriefCorrectionNotificationsService(db, email as any, notifications as any, { get: () => "https://example.test" } as any);
    await delivery.processDue(); expect(email.sendBriefCorrectionEmail).not.toHaveBeenCalled();
    await releaseBriefCorrectionNotices(db, result.batchId!, actor.id);
    await expect(releaseBriefCorrectionInApp(db, result.batchId!, actor.id)).rejects.toThrow("Complete email delivery");
    await delivery.processDue(); expect(email.sendBriefCorrectionEmail).toHaveBeenCalledTimes(3);
    expect(notifications.create).not.toHaveBeenCalled();
    for (let i = 1; i < emailTimes.length; i++) expect(emailTimes[i] - emailTimes[i - 1]).toBeGreaterThanOrEqual(500);
    await releaseBriefCorrectionInApp(db, result.batchId!, actor.id);
    await delivery.processDue(); expect(notifications.create).toHaveBeenCalledTimes(3);
    notifications.create.mockImplementation(async () => ({}) as never);
    await delivery.processDue(new Date(Date.now() + 10 * 60000));
    expect(email.sendBriefCorrectionEmail).toHaveBeenCalledTimes(3);
    expect(await db.query("SELECT * FROM brief_correction_notices WHERE team_id=$1 AND status='sent' AND email_sent_at IS NOT NULL AND notification_sent_at IS NOT NULL", [f.affected.id])).toHaveLength(3);
    expect(notifications.create.mock.calls[0][1]).toMatchObject({ sendPush: false, forceInApp: true });
  }, 30000);
});
