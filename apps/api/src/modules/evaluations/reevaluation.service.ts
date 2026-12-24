import { publicReviewText } from "@/common/services/public-review-text";
import { warmupSubmissionMatchesTeam } from "@/common/services/warmup-carryover";
import { assertProposalReadyForWarmup } from "@/common/services/team-workflow";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { ConfigService } from "@nestjs/config";
import { DataSource, EntityManager, In } from "typeorm";
import { randomUUID } from "crypto";
import { ReevaluationRequest } from "@/database/entities/reevaluation-request.entity";
import { Team, TeamMember, TeamMemberStatus, TeamRole } from "@/database/entities/team.entity";
import { Stage, Submission, SubmissionStatus } from "@/database/entities/stage.entity";
import { Evaluation, EvaluationJob, EvaluationJobStatus } from "@/database/entities/evaluation.entity";
import { Role, User } from "@/database/entities/user.entity";
import { Notification, NotificationRecipientType, NotificationType } from "@/database/entities/notification.entity";
import { AuditAction, AuditLog } from "@/database/entities/audit-log.entity";
import { EmailService } from "@/email/email.service";
import { EvaluationsService } from "./evaluations.service";
import { RequestReevaluationDto, ReviewReevaluationDto, ReevaluationQueryDto } from "./reevaluation.dto";
import { proposalEvaluationContext, sameProposalEvaluation, PROPOSAL_EVALUATION_RUBRIC } from "./proposal-evaluation";
import { warmupEvaluationContext, sameWarmupEvaluation } from "@/common/services/warmup-evaluation";
import { WARMUP_RUBRIC } from "./warmup-rubric";
import { DEFAULT_EVALUATION_CRITERIA } from "@/common/services/rubric-scoring";

const OPEN = ["pending", "human_review"];
const esc = (v: string) => v.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
@Injectable()
export class ReevaluationService {
  private readonly logger = new Logger(ReevaluationService.name);
  private delivering = false;
  constructor(private readonly db: DataSource, private readonly evaluations: EvaluationsService, private readonly email: EmailService, private readonly config: ConfigService) {}

  private async member(m: EntityManager, participantId: string, leadOnly = false) {
    const member = await m.findOneBy(TeamMember, { participantId, status: TeamMemberStatus.CONFIRMED });
    if (!member || (leadOnly && ![TeamRole.LEAD, TeamRole.CO_LEAD].includes(member.role))) throw new ForbiddenException("Only a confirmed team lead or co-lead can request re-evaluation");
    return member;
  }
  private async context(m: EntityManager, teamId: string, stageId: string) {
    const team = await m.findOne(Team, { where: { id: teamId }, relations: ["cohort"] });
    const stage = team && await m.findOneBy(Stage, { id: stageId, cohortId: team.cohortId });
    const submission = stage && await m.findOneBy(Submission, { teamId, stageId });
    if (!team || !stage || !submission || !submission.submittedAt || submission.status === SubmissionStatus.DRAFT) throw new BadRequestException("Submit this stage before requesting re-evaluation");
    if (!stage.isActive || !stage.requiresAiEvaluation || !["active", "evaluation"].includes(team.cohort.status) || team.status === "disqualified") throw new BadRequestException("This stage is not available for re-evaluation");
    if (submission.content?.briefId && (stage.workflowKey === "warmup" ? !warmupSubmissionMatchesTeam(submission, team) : submission.content.briefId !== team.briefId)) throw new ConflictException("Your assigned brief has changed. Submit the current work first");
    return { team, stage, submission };
  }
  async request(participantId: string, dto: RequestReevaluationDto) {
    const reason = dto.reason?.trim();
    if (!reason || reason.length < 10 || reason.length > 2000) throw new BadRequestException("Provide a reason between 10 and 2000 characters");
    const saved = await this.db.transaction(async m => {
      const initial = await this.member(m, participantId, true);
      await m.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [initial.teamId]);
      const member = await this.member(m, participantId, true);
      if (member.teamId !== initial.teamId) throw new ConflictException("Your team membership changed");
      const { team, stage, submission } = await this.context(m, member.teamId, dto.stageId);
      if (await m.existsBy(ReevaluationRequest, { teamId: team.id, stageId: stage.id, status: In(OPEN) })) throw new ConflictException("A request for this stage is already awaiting staff review");
      if (await m.existsBy(EvaluationJob, { teamId: team.id, stageId: stage.id, status: In([EvaluationJobStatus.PENDING, EvaluationJobStatus.PROCESSING]) })) throw new ConflictException("This stage already has an evaluation queued or in progress");
      const request = await m.save(ReevaluationRequest, m.create(ReevaluationRequest, { teamId: team.id, stageId: stage.id, requestedBy: participantId,
        reason, submissionId: submission.id, submissionVersion: submission.version, briefAssignmentId: team.briefAssignmentId || null }));
      const recipients = await m.find(User, { where: [{ isActive: true, role: Role.SUPER_ADMIN }, { isActive: true, role: Role.PROGRAM_MANAGER }] });
      for (const user of recipients) await m.save(Notification, m.create(Notification, { recipientId: user.id, recipientType: NotificationRecipientType.USER,
        type: NotificationType.SUBMISSION_NEEDS_APPROVAL, title: "Re-evaluation requested", body: `${team.name} requested a review of ${stage.name}.`,
        actionUrl: "/staff/evaluations/requests", data: { reevaluationRequestId: request.id, teamId: team.id, stageId: stage.id } }));
      await this.audit(m, request, undefined, "Requested stage re-evaluation");
      return { id: request.id, status: request.status };
    });
    void this.deliverEmails();
    return saved;
  }
  private audit(m: EntityManager, r: ReevaluationRequest, actorId: string | undefined, description: string) {
    return m.save(AuditLog, m.create(AuditLog, { actorId, action: AuditAction.UPDATE, entityType: "ReevaluationRequest", entityId: r.id, description,
      metadata: { teamId: r.teamId, stageId: r.stageId, requestedBy: r.requestedBy, submissionId: r.submissionId, submissionVersion: r.submissionVersion, status: r.status } }));
  }
  async review(id: string, actorId: string, dto: ReviewReevaluationDto) {
    const result = await this.db.transaction(async m => {
      const actor = await m.findOneBy(User, { id: actorId, isActive: true });
      if (!actor || ![Role.SUPER_ADMIN, Role.PROGRAM_MANAGER].includes(actor.role)) throw new ForbiddenException("Only programme managers and super admins can review requests");
      const initial = await m.findOneBy(ReevaluationRequest, { id });
      if (!initial) throw new NotFoundException("Request not found");
      await m.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [initial.teamId]);
      const request = await m.findOneOrFail(ReevaluationRequest, { where: { id }, lock: { mode: "pessimistic_write" } });
      if (!OPEN.includes(request.status)) throw new ConflictException("This request has already been handled");
      let evaluationId: string | undefined, jobId: string | undefined;
      if (dto.action === "decline") {
        if (!dto.notes?.trim()) throw new BadRequestException("Provide a reason for declining this request");
        request.status = "declined";
      } else {
        const { team, stage, submission } = await this.context(m, request.teamId, request.stageId);
        if (request.submissionId !== submission.id || request.submissionVersion !== submission.version || request.briefAssignmentId !== (team.briefAssignmentId || null)) throw new ConflictException("The submission or brief has changed. Decline this outdated request");
        if (dto.action === "complete") {
          if (request.status !== "human_review") throw new BadRequestException("Start human scoring first");
          const scored = request.evaluationId && await m.findOneBy(Evaluation, { id: request.evaluationId });
          if (!scored || !scored.humanEvaluatedAt || scored.humanEvaluatedAt < request.reviewedAt!) throw new BadRequestException("Save human scores before completing this review");
          request.status = "completed";
        } else {
          if (request.status !== "pending") throw new ConflictException("This request is already under review");
          if (await m.existsBy(EvaluationJob, { teamId: team.id, stageId: stage.id, status: In([EvaluationJobStatus.PENDING, EvaluationJobStatus.PROCESSING]) })) throw new ConflictException("An evaluation is already queued or processing");
          if (stage.workflowKey === "warmup") await assertProposalReadyForWarmup(m, team);
          const proposal = stage.workflowKey === "proposal" ? proposalEvaluationContext(stage, team, submission) : undefined;
          if (stage.workflowKey === "proposal" && !proposal) throw new BadRequestException("The current proposal is not eligible for review");
          if (dto.action === "re_enqueue") {
            const job = await m.save(EvaluationJob, m.create(EvaluationJob, { id: randomUUID(), teamId: team.id, stageId: stage.id, cohortId: team.cohortId, reevaluationRequestId: request.id,
              status: EvaluationJobStatus.PENDING, maxAttempts: 3, proposalContext: proposal, submissionContext: { submissionId: submission.id, submissionVersion: submission.version } }));
            request.status = "re_enqueued"; request.jobId = jobId = job.id;
          } else if (dto.action === "human_review") {
            let evaluation = await m.findOneBy(Evaluation, { teamId: team.id, stageId: stage.id });
            evaluation ||= m.create(Evaluation, { teamId: team.id, stageId: stage.id, cohortId: team.cohortId });
            const matches = stage.workflowKey === "proposal" ? sameProposalEvaluation(evaluation.proposalContext, proposal)
              : stage.workflowKey === "warmup" ? sameWarmupEvaluation(evaluation.warmupContext, stage, team, submission)
              : !!submission.submittedAt && Math.max(evaluation.aiEvaluatedAt?.getTime() || 0, evaluation.humanEvaluatedAt?.getTime() || 0) >= submission.submittedAt.getTime();
            if (evaluation.id && !matches) {
              await m.save(AuditLog, m.create(AuditLog, { actorId, action: AuditAction.UPDATE, entityType: "Evaluation", entityId: evaluation.id,
                description: "Archived obsolete assessment before requested human review", before: { aiScores: evaluation.aiScores, humanScores: evaluation.humanScores, scoringRubric: evaluation.scoringRubric, proposalContext: evaluation.proposalContext, warmupContext: evaluation.warmupContext }, metadata: { reevaluationRequestId: request.id } }));
              Object.assign(evaluation, { aiScores: null, aiOverallScore: null, aiFeedback: null, aiStrengths: null, aiImprovements: null, aiEvaluatedAt: null,
                humanScores: null, humanOverallScore: null, humanFeedback: null, humanEvaluatedAt: null, humanEvaluatorId: null, finalScore: null, isPublished: false });
            }
            Object.assign(evaluation, { ...(proposal ? { proposalContext: proposal } : {}), ...(stage.workflowKey === "warmup" ? { warmupContext: warmupEvaluationContext(stage, team, submission) } : {}),
              scoringRubric: matches && evaluation.scoringRubric ? evaluation.scoringRubric : proposal ? PROPOSAL_EVALUATION_RUBRIC.criteria : stage.workflowKey === "warmup" ? WARMUP_RUBRIC.criteria : stage.evaluationCriteria?.length ? stage.evaluationCriteria : DEFAULT_EVALUATION_CRITERIA });
            await m.save(evaluation);
            request.status = "human_review"; request.evaluationId = evaluationId = evaluation.id;
          } else throw new BadRequestException("Unknown review action");
        }
      }
      request.reviewedBy = actorId; request.reviewedAt = new Date(); request.notes = dto.notes?.trim() || null;
      await m.save(request); await this.audit(m, request, actorId, `Re-evaluation request: ${dto.action}`);
      return { id: request.id, status: request.status, evaluationId: evaluationId || request.evaluationId, jobId };
    });
    if (result.jobId) await this.evaluations.dispatchPendingJob(result.jobId).catch(() => this.logger.warn("Re-evaluation saved; queue recovery will dispatch it"));
    return result;
  }
  async list(query: ReevaluationQueryDto, participantId?: string) {
    const qb = this.db.getRepository(ReevaluationRequest).createQueryBuilder("r").leftJoinAndSelect("r.team", "team").leftJoinAndSelect("r.stage", "stage").leftJoinAndSelect("r.requester", "requester").leftJoinAndSelect("r.reviewer", "reviewer");
    if (participantId) qb.andWhere("r.teamId=:ownTeam", { ownTeam: (await this.member(this.db.manager, participantId)).teamId });
    if (query.cohortId) qb.andWhere("team.cohortId=:cohortId", { cohortId: query.cohortId });
    for (const key of ["stageId", "teamId", "status"] as const) if (query[key]) qb.andWhere(`r.${key}=:${key}`, { [key]: query[key] });
    const total = await qb.getCount();
    const rows = await qb.orderBy("r.createdAt", "DESC").addOrderBy("r.id", "DESC").skip(((query.page || 1) - 1) * (query.limit || 20)).take(query.limit || 20).getMany();
    return { data: rows.map(r => ({ id: r.id, teamId: r.teamId, stageId: r.stageId, reason: r.reason, status: r.status, createdAt: r.createdAt, reviewedAt: r.reviewedAt, notes: participantId ? publicReviewText(r.notes) : r.notes,
      submissionVersion: r.submissionVersion, team: { id: r.team.id, name: r.team.name }, stage: { id: r.stage.id, name: r.stage.name, number: r.stage.number },
      requester: { id: r.requestedBy, name: [r.requester.firstName, r.requester.lastName].filter(Boolean).join(" ") },
      ...(!participantId ? { reviewer: r.reviewer ? { name: [r.reviewer.firstName, r.reviewer.lastName].filter(Boolean).join(" ") } : null } : {}),
      ...(!participantId ? { jobId: r.jobId, evaluationId: r.evaluationId } : {}) })), total, page: query.page || 1, totalPages: Math.ceil(total / (query.limit || 20)) };
  }
  @Interval(30000)
  async deliverEmails() {
    if (this.delivering) return; this.delivering = true;
    try { await this.db.transaction(async m => {
      const jobs = await m.query(`SELECT n.id,n.recipient_id,n.data,u.email FROM notifications n JOIN users u ON u.id::text=n.recipient_id
        WHERE n.email_sent=false AND n.deleted_at IS NULL AND n.data->>'reevaluationRequestId' IS NOT NULL
        AND n.recipient_type='user' AND u.is_active=true AND u.role IN ('super_admin','program_manager') ORDER BY n.created_at LIMIT 20 FOR UPDATE OF n SKIP LOCKED`);
      for (const job of jobs) {
        const request = await m.findOne(ReevaluationRequest, { where: { id: job.data.reevaluationRequestId }, relations: ["team", "stage"] });
        if (!request) continue;
        const link = `${this.config.get<string>("FRONTEND_URL", "https://build.atfchallenge.org").replace(/\/$/, "")}/staff/evaluations/requests`;
        const text = `${request.team.name} requested re-evaluation of ${request.stage.name}.\n\nReason: ${request.reason}\n\nReview the request: ${link}`;
        try {
          await this.email.sendReevaluationRequestEmail(job.email, "Build platform: re-evaluation requested", `<h2>Re-evaluation requested</h2><p>${esc(request.team.name)} · ${esc(request.stage.name)}</p><p style="white-space:pre-wrap">${esc(request.reason)}</p><p><a href="${esc(link)}">Review request</a></p>`, text, job.id);
          await m.update(Notification, job.id, { emailSent: true, emailSentAt: new Date() });
        } catch { this.logger.warn("Re-evaluation email deferred; durable notification will retry"); }
      }
    }); } catch { this.logger.warn("Re-evaluation notification delivery deferred"); } finally { this.delivering = false; }
  }
}
