import { TeamsService } from "@/modules/teams/teams.service";
import { EvaluationsService } from "@/modules/evaluations/evaluations.service";
import { DeadlineReminderService } from "@/modules/submissions/deadline-reminder.service";
import { applyProgrammeOptOut } from "@/common/services/team-rules";
import "reflect-metadata";
import * as path from "path";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Participant, ParticipantPreference, ParticipantStatus } from "@/database/entities/participant.entity";
import { Team, TeamMember, TeamRole, TeamMemberStatus, TeamStatus } from "@/database/entities/team.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Stage, StageType, Submission, SubmissionHistory, SubmissionStatus, TeamStageTiming } from "@/database/entities/stage.entity";
import { Role, User } from "@/database/entities/user.entity";
import { StageExtensionsService } from "@/modules/team-workflow/stage-extensions.service";
import { StageExtensionStatus } from "@/database/entities/stage-extension-request.entity";
import { Evaluation, EvaluationJob } from "@/database/entities/evaluation.entity";
import { SubmissionsService } from "@/modules/submissions/submissions.service";
import { TeamWorkflowService } from "@/modules/team-workflow/team-workflow.service";
import { EvaluationProcessor } from "@/modules/evaluations/evaluation.processor";
import { EvaluationQueueControl } from "@/database/entities/evaluation-queue-control.entity";
import { inspectWarmupDeployment } from "@/modules/evaluations/warmup-deployment";
import { WARMUP_RUBRIC } from "@/modules/evaluations/warmup-rubric";
import { scoreAgainstRubric } from "@/common/services/rubric-scoring";
import { assertProposalPassed } from "@/common/services/team-workflow";
import { teamRuleContext } from "@/common/services/team-rules";
import { PROPOSAL_FIELDS, ProgrammeField } from "@acmp/shared";
jest.mock("@/modules/evaluations/warmup-deployment", () => ({ ...jest.requireActual("@/modules/evaluations/warmup-deployment"), inspectWarmupDeployment: jest.fn() }));
const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("Stage workflow reliability with PostgreSQL", () => {
  let db: DataSource, cohort: Cohort, team: Team, lead: Participant, warmup: Stage, proposalStage: Stage, proposal: Submission;
  let submissions: SubmissionsService, workflow: TeamWorkflowService, processor: EvaluationProcessor, evaluations: EvaluationsService;
  const ai = { isAvailable: () => true, evaluateSubmission: jest.fn() };
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Disposable local database required");
    db = await new DataSource({ type: "postgres", url: databaseUrl, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize(); await db.runMigrations();
    submissions = new SubmissionsService(db.getRepository(Stage), db.getRepository(Submission), db.getRepository(SubmissionHistory), db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(User), { onSubmissionApproved: async () => {}, onSubmissionRejected: async () => {}, onSubmissionNeedsApproval: async () => {} } as any, { validateSubmissionDocuments: async (f: unknown) => f, validateSubmissionVideo: async () => {} } as any);
    workflow = new TeamWorkflowService(db.getRepository(Team), {} as any, {} as any);
    evaluations = new EvaluationsService(db.getRepository(Evaluation), db.getRepository(EvaluationJob), db.getRepository(Submission), db.getRepository(Team), db.getRepository(TeamMember), db.getRepository(Stage), {} as any, { sendToExternalUserIds: jest.fn() } as any);
    processor = new EvaluationProcessor(db.getRepository(Evaluation), db.getRepository(EvaluationJob), db.getRepository(Submission), db.getRepository(Team), db.getRepository(Stage), ai as any, {} as any, {} as any, {} as any);
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  beforeEach(async () => {
    jest.clearAllMocks();
    (inspectWarmupDeployment as jest.Mock).mockResolvedValue({ url: "https://warmup.example.test/", html: "<html><main>Todo app</main></html>" });
    const scores = WARMUP_RUBRIC.criteria.map(criterion => ({
      criterionId: criterion.id,
      criterionName: criterion.name,
      score: 2,
      maxScore: criterion.maxScore,
      explanation: "Source and deployment support this criterion",
      confidence: 0.9,
    }));
    ai.evaluateSubmission.mockResolvedValue({ scores, overallScore: scoreAgainstRubric(WARMUP_RUBRIC.criteria, scores), feedback: "Warmup evidence passed", strengths: [], improvements: [] });
    jest.spyOn(processor as any, "analyzeGitHub").mockResolvedValue({ repoUrl: "https://github.com/example/warmup", sampleCode: ["function TodoApp() { return <main>Tasks</main> }"], languages: ["TypeScript"], commits: [], fileCount: 3, totalLines: 0 });
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    const stages: Stage[] = [];
    for (const [i, key] of ["team", "problem", "proposal", "warmup", "evaluation", "build"].entries()) stages.push(await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: key as any, number: i + 1, name: key, type: StageType.MIXED, deadline: new Date("2040-12-01T23:59Z"), isActive: true, allowLateSubmissions: false, requiresManualApproval: false, requiresAiEvaluation: key === "warmup", requirements: key === "warmup" ? { exerciseUrl: "https://atf.example.test/warmup" } : {} }));
    warmup = stages[3]; proposalStage = stages[2];
    await db.manager.upsert(EvaluationQueueControl, { id: warmup.id, isActive: true, cohortId: cohort.id, stageId: warmup.id }, ["id"]);
    await db.getRepository(Cohort).update(cohort.id, { teamJoiningStageId: stages[0].id, learningCertificationStageId: stages[2].id });
    const brief = await db.getRepository(Brief).save({ title: "Synthetic challenge", description: "Test problem", problemStatement: "Synthetic problem statement", expectedOutcomes: "A working demonstration", dataDescription: "Synthetic data", cohortId: cohort.id, problemCountry: "Ghana", status: BriefStatus.APPROVED });
    team = await db.getRepository(Team).save({ name: randomUUID(), cohortId: cohort.id, inviteCode: randomUUID(), briefId: brief.id, competitionCountry: "Ghana", registeredAt: new Date() });
    team = await db.getRepository(Team).findOneByOrFail({ id: team.id });
    for (const i of [0, 1, 2]) {
      const p = await db.getRepository(Participant).save({ participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Learner", cohortId: cohort.id, country: "Ghana", fieldOfStudy: i === 1 ? "Medicine" : "Computer Science", status: ParticipantStatus.ASSIGNED, mustChangePassword: false, onboardingComplete: true, learningHalfwayReached: true, learningFinishedAllLessons: true, learningCertificateIssued: true, learningCertificateId: randomUUID(), learningCertificateDate: "2026-11-01", preferredLanguage: "TypeScript", languageProficiency: "Beginner", developmentExperience: i === 0, testingExperience: i === 0, deploymentExperience: i === 0, builderConfirm: false });
      if (!i) lead = p;
      await db.getRepository(ParticipantPreference).save({ participantId: p.id, matchingProfileCompletedAt: new Date(), preferredRole: i === 0 ? "builder" : "sector_specialist", crossCountryWilling: false });
      await db.getRepository(TeamMember).save({ teamId: team.id, participantId: p.id, role: i ? TeamRole.MEMBER : TeamRole.LEAD, status: TeamMemberStatus.CONFIRMED });
    }
    const submittedAt = new Date();
    proposal = await db.getRepository(Submission).save({ teamId: team.id, stageId: proposalStage.id, status: SubmissionStatus.APPROVED, submittedAt, approvedAt: submittedAt, content: { briefId: team.briefId } });
  });
  const payload = () => ({ stageId: warmup.id, content: { deploymentUrl: "https://warmup.example.test/", repositoryUrl: "https://github.com/example/warmup", testAccountShared: true } });
  async function evaluate(verify = true) {
    const job = await db.getRepository(EvaluationJob).findOneOrFail({ where: { teamId: team.id }, order: { createdAt: "DESC" } });
    await processor.process({ id: job.id, data: { teamId: team.id, stageId: warmup.id, cohortId: cohort.id, evaluationJobId: job.id }, attemptsMade: 0, opts: { attempts: 1 } } as any);
    const reviewed = await db.getRepository(Submission).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    if (verify && reviewed.status === SubmissionStatus.PENDING_APPROVAL) {
      const review = await db.getRepository(Evaluation).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
      await evaluations.publishEvaluations([review.id], await reviewerId());
      return db.getRepository(Submission).findOneByOrFail({ id: reviewed.id });
    }
    return reviewed;
  }
  async function requestWarmupChanges(reason: string) {
    const review = await db.getRepository(Evaluation).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    const reviewer = await reviewerId();
    await evaluations.submitHumanScore(review.id, { scores: [{ criterionId: "deployment", criterionName: "Deployment", score: 0, maxScore: 3, comment: reason }] }, reviewer);
    await evaluations.publishEvaluations([review.id], reviewer);
  }
  const activation = () => db.getRepository(Team).findOneByOrFail({ id: team.id });
  const revisedPayload = () => ({ ...payload(), content: { deploymentUrl: "https://corrected.example.test/", repositoryUrl: "https://github.com/example/corrected", testAccountShared: true } });
  async function reviewerId() { return (await db.getRepository(User).save({ email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Reviewer", passwordHash: "unused", role: Role.PROGRAM_MANAGER, isActive: true })).id; }
  const teamService = () => Object.assign(Object.create(TeamsService.prototype), { teamRepository: db.getRepository(Team) });
  it("manual proposal review remains pending until approval", async () => {
    await db.getRepository(Stage).update(proposalStage.id, { requiresManualApproval: true, requirements: { proposalAiAutoApproval: false } });
    await db.getRepository(Submission).update(proposal.id, { status: SubmissionStatus.PENDING_APPROVAL, approvedAt: null });
    const p = await workflow.progress(team.id);
    expect(p.proposal?.status).toBe("pending_approval");
    expect(p.steps[2]).toMatchObject({ completed: false, status: "awaiting_review" });
    expect(p.buildActivation.ready).toBe(false);
  });
  it.each(["fixed", "rolling"] as const)("keeps certification at Stage 6 after proposal approval in %s mode", async mode => {
    if (mode === "rolling") {
      const stages = await db.getRepository(Stage).find({ where: { cohortId: cohort.id }, order: { number: "ASC" } });
      await db.getRepository(Cohort).update(cohort.id, { stageTimingMode: mode, rollingStartedAt: team.createdAt });
      for (const [i, stage] of stages.entries()) await db.getRepository(Stage).update(stage.id, {
        previousStageId: stages[i - 1]?.id ?? null, allowedDays: ["team", "evaluation"].includes(stage.workflowKey!) ? null : 7,
      });
    }
    await db.getRepository(Participant).update(lead.id, { learningCertificateIssued: false });
    let progress = await workflow.progress(team.id);
    expect(progress.steps[2]).toMatchObject({ completed: true, status: "completed" });
    expect(progress.steps[3].status).not.toBe("locked");
    expect(progress.steps[4].status).not.toBe("locked");
    expect(progress.steps[5]).toMatchObject({ completed: false, status: "locked" });
    await submissions.submit(lead.id, payload()); await evaluate();
    progress = await workflow.progress(team.id);
    expect(progress.steps[3].completed).toBe(true);
    expect(progress.steps[4].completed).toBe(true);
    expect(progress.steps[5].status).toBe("locked");
    expect(progress.buildActivation.ready).toBe(false);
    if (mode === "rolling") {
      expect(progress.steps[2].timing?.completedAt).toBeTruthy();
      expect(progress.steps[5].timing?.startedAt).toBeNull();
    }
    await db.getRepository(Participant).update(lead.id, { learningCertificateIssued: true });
    progress = await workflow.progress(team.id);
    expect(progress.buildActivation.ready).toBe(true);
    expect(progress.steps[5].status).not.toBe("locked");
  });
  it("registered teams can continue warmup during the evaluation phase", async () => {
    await db.getRepository(Cohort).update(cohort.id, { status: CohortStatus.EVALUATION });
    const context = await teamRuleContext(db.manager, team.id);
    expect(context.report.challengeIssues.some(i => i.code === "cohort_inactive")).toBe(false);
    await expect(submissions.saveDraft(lead.id, payload())).resolves.toMatchObject({ status: SubmissionStatus.DRAFT });
  });
  it("registration retries preserve an advanced team and its start timestamp", async () => {
    await submissions.submit(lead.id, payload());await evaluate();
    const before=await activation();expect(before.challengeStartedAt).toBeTruthy();
    await db.getRepository(Team).update(team.id, { status: TeamStatus.SUBMITTED });
    const after=await teamService().registerTeam(team.id,"Ghana");
    expect(after.challengeStartedAt).toEqual(before.challengeStartedAt);expect(after.status).toBe(TeamStatus.SUBMITTED);
    expect(after.registeredAt).toEqual(before.registeredAt);
  });
  it("inactive warmup is unavailable in both progress and submission enforcement", async () => {
    await db.getRepository(Stage).update(warmup.id, { isActive: false });
    expect((await workflow.progress(team.id)).steps[3]).toMatchObject({ status: "unavailable" });
    await expect(submissions.saveDraft(lead.id,payload())).rejects.toThrow("not open");
  });
  it("rejects a stale co-lead draft without overwriting the newer proposal", async () => {
    await db.getRepository(Submission).update(proposal.id,{status:SubmissionStatus.DRAFT,approvedAt:null,content:{briefId:team.briefId,projectName:"Original"}});
    const before=await db.getRepository(Submission).findOneByOrFail({id:proposal.id});
    const other=await db.getRepository(TeamMember).findOneByOrFail({teamId:team.id,role:TeamRole.MEMBER});
    await db.getRepository(TeamMember).update(other.id,{role:TeamRole.CO_LEAD});
    await submissions.saveDraft(lead.id,{stageId:proposalStage.id,expectedVersion:before.version,content:{projectName:"Lead's new title"}});
    await expect(submissions.saveDraft(other.participantId,{stageId:proposalStage.id,expectedVersion:before.version,content:{projectName:"Original"}})).rejects.toThrow("newer version");
    expect((await db.getRepository(Submission).findOneByOrFail({id:proposal.id})).content.projectName).toBe("Lead's new title");
  });
  it("returned warmup receives a three-day personal correction window after its deadline", async () => {
    await submissions.submit(lead.id,payload());await evaluate(false);
    await db.getRepository(Stage).update(warmup.id,{deadline:new Date(Date.now()-1000)});
    await requestWarmupChanges("Correct the demo link");
    const stage=await submissions.personalizeStages([await submissions.getStage(warmup.id)],{id:lead.id,role:"participant",cohortId:cohort.id});
    expect(stage[0].deadline.getTime()-Date.now()).toBeGreaterThan(3*86400000-5000);
    expect(stage[0].deadline.getTime()-Date.now()).toBeLessThanOrEqual(3*86400000);
    expect(new Date((await workflow.progress(team.id)).steps[3].deadline!).getTime()).toBe(stage[0].deadline.getTime());
    await expect(submissions.saveDraft(lead.id,revisedPayload())).resolves.toMatchObject({status:SubmissionStatus.DRAFT});
  });
  it("a display wording change preserves an already verified warmup pass", async () => {
    await submissions.submit(lead.id,payload());await evaluate();
    await expect(assertProposalPassed(db.manager,team)).resolves.toBeUndefined();
    await submissions.updateStage(warmup.id,{instructions:"Please build the same to-do app. Wording clarified."});
    await expect(assertProposalPassed(db.manager,team)).resolves.toBeUndefined();
    expect((await workflow.progress(team.id)).steps[3].completed).toBe(true);
  });
  it("an opt-out preserves registration when the remaining roster is eligible", async () => {
    const stages=await db.getRepository(Stage).find({where:{cohortId:cohort.id},order:{number:"ASC"}});
    await db.getRepository(Cohort).update(cohort.id,{stageTimingMode:"rolling",rollingStartedAt:team.createdAt,formationOpen:false});
    for(const [i,s] of stages.entries())await db.getRepository(Stage).update(s.id,{previousStageId:stages[i-1]?.id??null,allowedDays:["team","evaluation"].includes(s.workflowKey!)?null:7});
    const extra=await db.getRepository(Participant).save({...lead,id:undefined,participantId:randomUUID(),email:`${randomUUID()}@example.test`,learningCertificateId:randomUUID()});
    await db.getRepository(TeamMember).save({teamId:team.id,participantId:extra.id,role:TeamRole.MEMBER,status:TeamMemberStatus.CONFIRMED});
    await applyProgrammeOptOut(db.manager,extra.id);
    const context=await teamRuleContext(db.manager,team.id);
    expect(context.members).toHaveLength(3);expect(context.team.registeredAt).toBeTruthy();
    expect(context.report.registrationIssues).toEqual([]);
    await expect(teamService().registerTeam(team.id,"Ghana")).resolves.toMatchObject({id:team.id});
  });
  it("queue recovery traverses pending jobs beyond the first hundred", async () => {
    const records=Array.from({length:150},(_,i)=>({id:`job-${String(i).padStart(4,"0")}`,bullJobId:`job-${String(i).padStart(4,"0")}`}));
    const add=jest.fn();const service=Object.assign(Object.create(EvaluationsService.prototype),{
      pendingCursors:new Map(),
      evaluationJobRepo:{manager:{find:jest.fn(async()=>[{id:warmup.id,isActive:true,cohortId:cohort.id,stageId:warmup.id}])},find:jest.fn(async (options:any)=>records.filter(r=>!options.where.id||r.id>options.where.id.value).slice(0,options.take))},
      evaluationQueue:{getJob:jest.fn(async (id:string)=>Number(id.split("-")[1])<100?{id}:undefined),add},logger:{error:jest.fn()}
    });
    await service.reconcilePendingJobs();await service.reconcilePendingJobs();
    expect(service.evaluationQueue.getJob).toHaveBeenCalledTimes(150);expect(add).toHaveBeenCalledTimes(50);
    expect(service.logger.error).not.toHaveBeenCalled();
  });

  it("an overdue extension grants fresh time from approval", async () => {
    const stages=await db.getRepository(Stage).find({where:{cohortId:cohort.id},order:{number:"ASC"}});
    await db.getRepository(Cohort).update(cohort.id,{stageTimingMode:"rolling",rollingStartedAt:team.createdAt});
    for(const [i,s] of stages.entries())await db.getRepository(Stage).update(s.id,{previousStageId:stages[i-1]?.id??null,allowedDays:["team","evaluation"].includes(s.workflowKey!)?null:7});
    await submissions.submit(lead.id,payload());
    const timing=await db.getRepository(TeamStageTiming).findOneByOrFail({teamId:team.id,stageId:warmup.id});
    await db.getRepository(TeamStageTiming).update(timing.id,{dueAt:new Date(Date.now()-10*86400000)});
    const extensions=new StageExtensionsService(db,{createBulk:async()=>{}} as any);
    const req=await extensions.request(lead.id,{stageId:warmup.id,requestedDays:3,reason:"Time to correct links"});
    const actor=await db.getRepository(User).save({email:`${randomUUID()}@example.test`,firstName:"Synthetic",lastName:"Reviewer",passwordHash:"unused",role:Role.PROGRAM_MANAGER,isActive:true});
    const approved=await extensions.review(req.id,actor.id,{decision:StageExtensionStatus.APPROVED,approvedDays:3});
    expect(approved.deadlineAfter!.getTime()).toBeGreaterThan(Date.now()+3*86400000-5000);
    await expect(submissions.saveDraft(lead.id,revisedPayload())).resolves.toMatchObject({status:SubmissionStatus.DRAFT});
  });
  it("rolling reminders skip a proposal already submitted for the current brief", async () => {
    await db.getRepository(Submission).update(proposal.id,{status:SubmissionStatus.SUBMITTED,approvedAt:null});
    const push={sendToExternalUserIds:jest.fn().mockResolvedValue({success:true})};
    const service=new DeadlineReminderService(db.getRepository(Stage),db.getRepository(Submission),db.getRepository(Team),db.getRepository(TeamMember),push as any);
    await (service as any).sendReminderForStage(proposalStage,24,team);
    expect(push.sendToExternalUserIds).not.toHaveBeenCalled();
  });

  it("backfills older proposals when AI review is enabled without resuming the queue",async()=>{
    await db.getRepository(Submission).update(proposal.id,{status:SubmissionStatus.SUBMITTED,approvedAt:null});
    const queue={getJob:jest.fn().mockResolvedValue(null),add:jest.fn().mockResolvedValue({id:"queued"}),resume:jest.fn()};
    const evaluations=new EvaluationsService(db.getRepository(Evaluation),db.getRepository(EvaluationJob),db.getRepository(Submission),db.getRepository(Team),db.getRepository(TeamMember),db.getRepository(Stage),queue as any,{} as any);
    const service=new SubmissionsService(db.getRepository(Stage),db.getRepository(Submission),db.getRepository(SubmissionHistory),db.getRepository(Team),db.getRepository(TeamMember),db.getRepository(User),{} as any,{} as any,evaluations);
    await service.updateStage(proposalStage.id,{requiresAiEvaluation:true,requirements:{proposalAiAutoApproval:true}});
    expect(await db.getRepository(EvaluationJob).countBy({teamId:team.id,stageId:proposalStage.id})).toBe(1);
    await evaluations.reconcileUnqueuedProposals();
    expect(await db.getRepository(EvaluationJob).countBy({teamId:team.id,stageId:proposalStage.id})).toBe(1);
    expect(queue.resume).not.toHaveBeenCalled();
  });
  it("saving a queued warmup revision prevents the previous worker from evaluating it",async()=>{
    await submissions.submit(lead.id,payload());
    const job=await db.getRepository(EvaluationJob).findOneByOrFail({teamId:team.id});
    await submissions.saveDraft(lead.id,revisedPayload());
    await processor.process({id:job.id,data:{teamId:team.id,stageId:warmup.id,cohortId:cohort.id,evaluationJobId:job.id},attemptsMade:0,opts:{attempts:1}} as any);
    expect(ai.evaluateSubmission).not.toHaveBeenCalled();
    expect((await db.getRepository(Submission).findOneByOrFail({teamId:team.id,stageId:warmup.id})).status).toBe(SubmissionStatus.DRAFT);
  });

  it("submitted proposals accept revisions before the deadline and invalidate the previous approval", async () => {
    const content = Object.fromEntries(PROPOSAL_FIELDS.filter(field => !field.optional && !field.when).map((field: ProgrammeField) => [field.name,
      field.type === "checkbox" ? true : field.type === "select" ? field.options![0] : field.type === "checks" ? [field.options![0]] : field.type === "number" ? 3
      : field.type === "milestones" ? [1, 2, 3].map(i => ({ milestone: `Milestone ${i}`, date: `2040-01-0${i}` }))
      : field.type === "indicators" ? [1, 2].map(i => ({ indicator: `Metric ${i}`, measurement: "Survey", target: "20" }))
      : field.type === "email" ? "external@example.test" : "Example answer"]));
    const revised = await submissions.submit(lead.id, { stageId: proposalStage.id, expectedVersion: proposal.version, content: { ...content, aiWriting: "No" } });
    expect(revised).toMatchObject({ status: SubmissionStatus.PENDING_APPROVAL, approvedAt: null, score: null, version: proposal.version + 1 });
    expect(await db.getRepository(SubmissionHistory).countBy({ submissionId: proposal.id })).toBe(1);
    await db.getRepository(Stage).update(proposalStage.id, { deadline: new Date(Date.now() - 1000) });
    await expect(submissions.submit(lead.id, { stageId: proposalStage.id, expectedVersion: revised.version, content: { ...content, aiWriting: "No" } })).rejects.toThrow("not open");
  });
  it("MVP revisions replace the submission and clear its previous review", async () => {
    await submissions.submit(lead.id, payload()); await evaluate();
    await db.getRepository(Team).update(team.id, { githubRepoUrl: "https://github.com/example/mvp" });
    const stage = await db.getRepository(Stage).findOneByOrFail({ cohortId: cohort.id, workflowKey: "build" });
    const input = { stageId: stage.id, videoUrl: "https://storage.example.test/demo.mp4", content: { acceptApacheLicense: true }, fileUrls: [{ name: "Slides.pptx", url: "https://storage.example.test/slides.pptx", type: "application/vnd.openxmlformats-officedocument.presentationml.presentation", size: 100 }] };
    const first = await submissions.submit(lead.id, input);
    await db.getRepository(Submission).update(first.id, { status: SubmissionStatus.EVALUATED, evaluatedAt: new Date(), score: 80, feedback: { previous: true } as any });
    const revised = await submissions.submit(lead.id, { ...input, expectedVersion: first.version, videoUrl: "https://storage.example.test/revised.mp4" });
    expect(revised).toMatchObject({ status: SubmissionStatus.SUBMITTED, videoUrl: "https://storage.example.test/revised.mp4", score: null, feedback: null, evaluatedAt: null });
    const id = randomUUID();
    await db.getRepository(EvaluationJob).save({ id, bullJobId: id, teamId: team.id, stageId: stage.id, cohortId: cohort.id, status: "processing" as any });
    await expect(submissions.submit(lead.id, { ...input, expectedVersion: revised.version })).rejects.toThrow("Evaluation is in progress");
    expect((await submissions.getTeamSubmissionForStage(lead.id, stage.id))?.evaluationStatus).toBe("processing");
  });
  it("an AI-requested warmup correction gets a future three-day window", async () => {
    await submissions.submit(lead.id, payload());
    await db.getRepository(Stage).update(warmup.id, { deadline: new Date(Date.now() - 1000) });
    const scores = WARMUP_RUBRIC.criteria.map(c => ({ criterionId: c.id, criterionName: c.name,
      score: c.id === "deployment" ? 0 : 2, maxScore: 3, explanation: "Deployment evidence is insufficient", confidence: 0.9 }));
    ai.evaluateSubmission.mockResolvedValueOnce({ scores, overallScore: scoreAgainstRubric(WARMUP_RUBRIC.criteria, scores),
      feedback: "Improve the deployment evidence", strengths: [], improvements: ["Document the deployment"] });
    const pending = await evaluate(false);
    expect(pending.status).toBe(SubmissionStatus.PENDING_APPROVAL);
    const review = await db.getRepository(Evaluation).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    await evaluations.publishEvaluations([review.id], await reviewerId());
    expect((await db.getRepository(Submission).findOneByOrFail({ id: pending.id })).status).toBe(SubmissionStatus.REJECTED);
    const timing = await db.getRepository(TeamStageTiming).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    expect(timing.correctionDueAt!.getTime()).toBeGreaterThan(Date.now() + 3 * 86400000 - 5000);
    await expect(submissions.submit(lead.id, revisedPayload())).resolves.toMatchObject({ status: SubmissionStatus.SUBMITTED });
  });

  it("requested corrections add three days to a deadline that is still in the future", async () => {
    await submissions.submit(lead.id, payload()); await evaluate(false);
    const before = new Date(Date.now() + 7 * 86400000);
    await db.getRepository(Stage).update(warmup.id, { deadline: before });
    await requestWarmupChanges("Correct the demo link");
    const timing = await db.getRepository(TeamStageTiming).findOneByOrFail({ teamId: team.id, stageId: warmup.id });
    expect(timing.correctionDueAt!.getTime()).toBe(before.getTime() + 3 * 86400000);
    expect((await submissions.getStage(warmup.id)).deadline).toEqual(before);
  });

});
