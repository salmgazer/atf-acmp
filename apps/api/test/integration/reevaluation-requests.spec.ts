import { EvaluationsService } from "@/modules/evaluations/evaluations.service";
import "reflect-metadata";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import * as path from "path";
import { ConfigService } from "@nestjs/config";
import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Participant } from "@/database/entities/participant.entity";
import { Team, TeamMember, TeamMemberStatus, TeamRole } from "@/database/entities/team.entity";
import { Stage, StageType, Submission, SubmissionStatus } from "@/database/entities/stage.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { User, Role } from "@/database/entities/user.entity";
import { Notification } from "@/database/entities/notification.entity";
import { Evaluation, EvaluationJob, EvaluationJobStatus } from "@/database/entities/evaluation.entity";
import { ReevaluationRequest } from "@/database/entities/reevaluation-request.entity";
import { ReevaluationService } from "@/modules/evaluations/reevaluation.service";
import { RequestReevaluationDto } from "@/modules/evaluations/reevaluation.dto";
import { ParticipantReevaluationController, AdminReevaluationController } from "@/modules/evaluations/reevaluation.controller";
import { ROLES_KEY } from "@/common/decorators/roles.decorator";
const url = process.env.ACMP_TEST_DATABASE_URL;
(url ? describe : describe.skip)("Re-evaluation requests", () => {
  let db: DataSource, service: ReevaluationService, team: Team, stage: Stage, lead: Participant, coLead: Participant, member: Participant, manager: User, evaluator: User, submission: Submission;
  const evaluations = { dispatchPendingJob: jest.fn().mockResolvedValue(undefined) }, email = { sendReevaluationRequestEmail: jest.fn().mockResolvedValue(undefined) };
  beforeAll(async () => {
    const target = new URL(url!); if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(target.pathname) || !['localhost','127.0.0.1'].includes(target.hostname)) throw new Error('Disposable local test database required');
    db = await new DataSource({ type: 'postgres', url, entities: [path.join(__dirname,'../../src/database/entities/*.entity.ts')], migrations: [path.join(__dirname,'../../src/database/migrations/*.ts')] }).initialize(); await db.runMigrations();
    service = new ReevaluationService(db, evaluations as any, email as any, new ConfigService());
    jest.spyOn(service, 'deliverEmails').mockResolvedValue(undefined);
  }, 120000);
  afterAll(async () => { await db?.destroy(); });
  beforeEach(async () => {
    evaluations.dispatchPendingJob.mockClear(); email.sendReevaluationRequestEmail.mockClear();
    const cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    const brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: 'Synthetic brief', description: 'Synthetic description', problemStatement: 'Synthetic problem', expectedOutcomes: 'Synthetic impact', status: BriefStatus.APPROVED });
    team = await db.getRepository(Team).save({ cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID().slice(0,8), briefId: brief.id, briefAssignmentId: randomUUID(), registeredAt: new Date() });
    team = await db.getRepository(Team).findOneByOrFail({id:team.id});
    stage = await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: 'proposal', number: 3, name: 'Submit a proposal', type: StageType.MIXED, requiresAiEvaluation: true, isActive: true, deadline: new Date('2040-01-01') });
    const person = () => db.getRepository(Participant).save({ cohortId: cohort.id, participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: 'Synthetic', lastName: 'Participant', country: 'Ghana' });
    lead = await person(); coLead = await person(); member = await person();
    for (const [p, role] of [[lead,TeamRole.LEAD],[coLead,TeamRole.CO_LEAD],[member,TeamRole.MEMBER]] as const) await db.getRepository(TeamMember).save({ teamId: team.id, participantId: p.id, role, status: TeamMemberStatus.CONFIRMED });
    manager = await db.getRepository(User).save({ email: `${randomUUID()}@example.test`, role: Role.PROGRAM_MANAGER, isActive: true });
    evaluator = await db.getRepository(User).save({ email: `${randomUUID()}@example.test`, role: Role.EVALUATOR, isActive: true });
    submission = await db.getRepository(Submission).save({ teamId: team.id, stageId: stage.id, content: { briefId: brief.id }, status: SubmissionStatus.APPROVED, submittedAt: new Date(), approvedAt: new Date() });
  });
  const request = async () => service.request(lead.id, { stageId: stage.id, reason: 'Please review the persistence evidence again.' });
  it('restricts HTTP endpoints to participants and senior staff respectively', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ParticipantReevaluationController)).toEqual([Role.PARTICIPANT]);
    expect(Reflect.getMetadata(ROLES_KEY, AdminReevaluationController)).toEqual([Role.SUPER_ADMIN,Role.PROGRAM_MANAGER]);
  });
  it('validates a trimmed meaningful reason', async () => {
    expect(await validate(plainToInstance(RequestReevaluationDto,{stageId:stage.id,reason:'       '}))).not.toHaveLength(0);
    await expect(service.request(lead.id,{stageId:stage.id,reason:' ' })).rejects.toThrow('reason');
  });
  it('allows lead and co-lead, rejects ordinary or removed members', async () => {
    await expect(service.request(member.id,{stageId:stage.id,reason:'Please review our submitted work.'})).rejects.toThrow('lead or co-lead');
    const r = await service.request(coLead.id,{stageId:stage.id,reason:'Please review our submitted work.'}); expect(r.status).toBe('pending');
    await db.getRepository(ReevaluationRequest).update(r.id,{status:'declined'});
    await db.getRepository(TeamMember).update({participantId:lead.id},{status:TeamMemberStatus.PENDING});
    await expect(request()).rejects.toThrow('lead or co-lead');
  });
  it('serializes duplicate requests and keeps reason, version and notifications durable', async () => {
    const results = await Promise.allSettled([request(),request()]); expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    const row = await db.getRepository(ReevaluationRequest).findOneByOrFail({teamId:team.id});
    expect(row.submissionVersion).toBe(submission.version); expect(row.briefAssignmentId).toBe(team.briefAssignmentId);
    const notices = await db.getRepository(Notification).createQueryBuilder('n').where("n.data->>'reevaluationRequestId'=:id",{id:row.id}).getMany();
    expect(notices.some(n=>n.recipientId===manager.id && !n.emailSent)).toBe(true); expect(notices.some(n=>n.recipientId===evaluator.id)).toBe(false);
    expect(evaluations.dispatchPendingJob).not.toHaveBeenCalled();
  });
  it('rejects draft, wrong-cohort, and live-job requests', async () => {
    await expect(service.request(lead.id,{stageId:randomUUID(),reason:'Please review our work again.'})).rejects.toThrow('Submit');
    await db.getRepository(Submission).update(submission.id,{status:SubmissionStatus.DRAFT}); await expect(request()).rejects.toThrow('Submit');
    await db.getRepository(Submission).update(submission.id,{status:SubmissionStatus.SUBMITTED});
    await db.getRepository(EvaluationJob).save({teamId:team.id,stageId:stage.id,cohortId:team.cohortId,status:EvaluationJobStatus.PROCESSING});
    await expect(request()).rejects.toThrow('already has an evaluation');
  });
  it('queues an approved proposal for this version without changing the published decision or activating queues', async () => {
    const r=await request(); await expect(service.review(r.id,evaluator.id,{action:'re_enqueue'})).rejects.toThrow('programme managers');
    const result=await service.review(r.id,manager.id,{action:'re_enqueue',notes:'Evidence review requested'});
    const job=await db.getRepository(EvaluationJob).findOneByOrFail({id:result.jobId});
    expect(job.reevaluationRequestId).toBe(r.id); expect(job.proposalContext?.submissionVersion).toBe(submission.version);
    expect((await db.getRepository(Submission).findOneByOrFail({id:submission.id})).status).toBe(SubmissionStatus.APPROVED);
    expect(evaluations.dispatchPendingJob).toHaveBeenCalledWith(job.id);
    await expect(service.review(r.id,manager.id,{action:'re_enqueue'})).rejects.toThrow('already been handled');
  });
  it('retains request authorization and history when a failed re-evaluation is retried', async () => {
    const r=await request(); const handled=await service.review(r.id,manager.id,{action:'re_enqueue'});
    await db.getRepository(EvaluationJob).update(handled.jobId!,{status:EvaluationJobStatus.FAILED});
    const actual=new EvaluationsService(db.getRepository(Evaluation),db.getRepository(EvaluationJob),db.getRepository(Submission),db.getRepository(Team),db.getRepository(TeamMember),db.getRepository(Stage),{} as any,{} as any);
    const next=await actual.retryFailedJob(handled.jobId!);
    expect(next.reevaluationRequestId).toBe(r.id);
    expect((await db.getRepository(ReevaluationRequest).findOneByOrFail({id:r.id})).jobId).toBe(next.id);
    expect((await db.getRepository(EvaluationJob).findOneByOrFail({id:handled.jobId!})).status).toBe(EvaluationJobStatus.FAILED);
  });
  it('creates a human-scoring assessment even after failure and retains stage history', async () => {
    const r=await request(); const result=await service.review(r.id,manager.id,{action:'human_review'});
    const evaluation=await db.getRepository(Evaluation).findOneByOrFail({id:result.evaluationId!});
    expect(evaluation.scoringRubric).toHaveLength(6); expect(evaluation.proposalContext?.submissionId).toBe(submission.id);
    await expect(service.review(r.id,manager.id,{action:'complete'})).rejects.toThrow('Save human scores');
    const actual=new EvaluationsService(db.getRepository(Evaluation),db.getRepository(EvaluationJob),db.getRepository(Submission),db.getRepository(Team),db.getRepository(TeamMember),db.getRepository(Stage),{} as any,{} as any);
    await actual.submitHumanScore(evaluation.id,{scores:evaluation.scoringRubric!.map(c=>({criterionId:c.id,criterionName:c.name,score:3,maxScore:c.maxScore})),feedback:'Evidence reviewed.'},manager.id);
    expect((await db.getRepository(ReevaluationRequest).findOneByOrFail({id:r.id})).status).toBe('completed');
    await request();
    const history=await service.list({teamId:team.id,stageId:stage.id,page:1,limit:20}); expect(history.total).toBe(2);
    const own=await service.list({stageId:stage.id,page:1,limit:20},member.id); expect(own.total).toBe(2);
    expect(JSON.stringify(own)).not.toMatch(/jobId|evaluationId|password|aiScores/);
  });
  it('requires a decline note and refuses to re-run obsolete work', async () => {
    const r=await request(); await db.getRepository(Submission).increment({id:submission.id},'version',1);
    await expect(service.review(r.id,manager.id,{action:'re_enqueue'})).rejects.toThrow('has changed');
    await expect(service.review(r.id,manager.id,{action:'decline'})).rejects.toThrow('reason for declining');
    await service.review(r.id,manager.id,{action:'decline',notes:'Please submit the updated evidence first.'});
    expect((await db.getRepository(ReevaluationRequest).findOneByOrFail({id:r.id})).status).toBe('declined');
  });
  it('prepares human scoring for current warmup work without requiring a successful automated assessment', async () => {
    const warmup=await db.getRepository(Stage).save({cohortId:team.cohortId,workflowKey:'warmup',number:4,name:'Team warmup',type:StageType.MIXED,requiresAiEvaluation:true,isActive:true,deadline:new Date('2040-01-01'),requirements:{exerciseUrl:'https://example.test/exercise'}});
    await db.getRepository(Submission).save({teamId:team.id,stageId:warmup.id,status:SubmissionStatus.SUBMITTED,submittedAt:new Date(),githubUrl:'https://github.com/example/test',content:{briefId:team.briefId,deploymentUrl:'https://example.test/demo'}});
    const r=await service.request(coLead.id,{stageId:warmup.id,reason:'The review failed before our evidence could be assessed.'});
    const handled=await service.review(r.id,manager.id,{action:'human_review'});
    const evaluation=await db.getRepository(Evaluation).findOneByOrFail({id:handled.evaluationId!});
    expect(evaluation.scoringRubric).toHaveLength(7);expect(evaluation.aiEvaluatedAt).toBeNull();expect(evaluation.warmupContext?.briefAssignmentId).toBe(team.briefAssignmentId);
  });
  it('archives stale assessment data before opening human scoring for a new submission version', async () => {
    const old=await db.getRepository(Evaluation).save({teamId:team.id,stageId:stage.id,cohortId:team.cohortId,aiOverallScore:20,aiScores:[],proposalContext:{submissionId:submission.id,submissionVersion:0,briefId:team.briefId!,briefAssignmentId:team.briefAssignmentId!,rubricVersion:'obsolete'}});
    const r=await request();const handled=await service.review(r.id,manager.id,{action:'human_review'});
    expect(handled.evaluationId).toBe(old.id);
    const current=await db.getRepository(Evaluation).findOneByOrFail({id:old.id});expect(current.aiOverallScore).toBeNull();expect(current.proposalContext?.submissionVersion).toBe(submission.version);expect(current.scoringRubric).toHaveLength(6);
  });
  it('retries staff email delivery durably and uses stable idempotency identifiers', async () => {
    await db.getRepository(Notification).createQueryBuilder().delete().where("data->>'reevaluationRequestId' IS NOT NULL").execute();
    const r = await request();
    const own = await db.getRepository(Notification).createQueryBuilder('n').where("n.data->>'reevaluationRequestId'=:id AND n.recipientId=:recipient", {id:r.id,recipient:manager.id}).getOneOrFail();
    // Restrict the test to this recipient; historical staff accounts are separate fixtures.
    await db.getRepository(Notification).createQueryBuilder().update().set({emailSent:true}).where('id<>:id', {id:own.id}).execute();
    (service.deliverEmails as jest.Mock).mockRestore();
    email.sendReevaluationRequestEmail.mockRejectedValueOnce(new Error('Provider unavailable'));
    await service.deliverEmails();
    expect((await db.getRepository(Notification).findOneByOrFail({id:own.id})).emailSent).toBe(false);
    await service.deliverEmails();
    expect((await db.getRepository(Notification).findOneByOrFail({id:own.id})).emailSent).toBe(true);
    expect(email.sendReevaluationRequestEmail.mock.calls[0][4]).toBe(own.id);
    expect(email.sendReevaluationRequestEmail.mock.calls[1][4]).toBe(own.id);
    await service.deliverEmails(); expect(email.sendReevaluationRequestEmail).toHaveBeenCalledTimes(2);
    jest.spyOn(service,'deliverEmails').mockResolvedValue(undefined);
  });

});
