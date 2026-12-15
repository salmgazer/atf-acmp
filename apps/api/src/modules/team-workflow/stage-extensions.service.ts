import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { DataSource, EntityManager, IsNull } from "typeorm";
import { StageExtensionRequest, StageExtensionStatus } from "@/database/entities/stage-extension-request.entity";
import { Stage, TeamStageTiming } from "@/database/entities/stage.entity";
import { Team, TeamMember, TeamMemberStatus, TeamRole, TeamStatus } from "@/database/entities/team.entity";
import { Role, User } from "@/database/entities/user.entity";
import { AuditAction, AuditLog } from "@/database/entities/audit-log.entity";
import { NotificationRecipientType, NotificationType } from "@/database/entities/notification.entity";
import { resolveTeamStageTiming } from "@/common/services/team-stage-timing";
import { NotificationsService } from "../notifications/notifications.service";
import { RequestStageExtensionDto, ReviewStageExtensionDto, StageExtensionQueryDto } from "./stage-extensions.dto";

const DAY = 86400000;
const ACTION_STAGES = ["problem", "proposal", "warmup", "build"];

@Injectable()
export class StageExtensionsService {
  private readonly logger = new Logger(StageExtensionsService.name);
  constructor(private readonly db: DataSource, private readonly notifications: NotificationsService) {}

  private async membership(manager: EntityManager, participantId: string, lead = false) {
    const member = await manager.findOneBy(TeamMember, { participantId, status: TeamMemberStatus.CONFIRMED });
    if (!member || (lead && member.role !== TeamRole.LEAD)) throw new ForbiddenException(lead ? "Only the confirmed team lead can request an extension" : "Join a confirmed team first");
    return member;
  }
  private async context(manager: EntityManager, teamId: string, stageId: string) {
    const team = await manager.findOne(Team, { where: { id: teamId }, relations: ["cohort"] });
    const stage = await manager.findOneBy(Stage, { id: stageId });
    if (!team || !stage || stage.cohortId !== team.cohortId) throw new NotFoundException("Team stage not found");
    if (!team.cohort || !["active", "evaluation"].includes(team.cohort.status) || team.status === TeamStatus.DISQUALIFIED) throw new BadRequestException("The team must belong to an ongoing cohort and be eligible to participate");
    if (team.cohort.stageTimingMode !== "rolling") throw new BadRequestException("Extensions use the team's rolling stage deadline");
    if (!stage.isActive || !ACTION_STAGES.includes(stage.workflowKey || "")) throw new BadRequestException("Only stages with a participant action and a running deadline can be extended");
    const clock = (await resolveTeamStageTiming(manager, team)).get(stage.id);
    if (!clock?.unlocked || !clock.startedAt || !clock.dueAt || clock.completedAt) throw new BadRequestException("Only an unlocked, unfinished stage with a running deadline can be extended");
    const timing = await manager.findOneBy(TeamStageTiming, { teamId, stageId, contextBriefId: ["proposal", "warmup", "build"].includes(stage.workflowKey!) ? team.briefId || IsNull() : IsNull() });
    if (!timing?.dueAt) throw new ConflictException("The stage clock changed. Reload and try again");
    return { team, stage, clock, timing };
  }

  async request(participantId: string, dto: RequestStageExtensionDto) {
    // Capture server time after acquiring the team lock, rather than trusting browser countdowns.
    const saved = await this.db.transaction(async manager => {
      const member = await this.membership(manager, participantId, true);
      await manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [member.teamId]);
      const currentMember = await this.membership(manager, participantId, true);
      if (currentMember.teamId !== member.teamId) throw new ConflictException("Your team membership changed. Reload and try again");
      const { timing, stage } = await this.context(manager, member.teamId, dto.stageId);
      if (timing.dueAt!.getTime() - Date.now() > 2 * DAY) throw new BadRequestException("Request an extension during the final 48 hours or after the deadline");
      if (await manager.existsBy(StageExtensionRequest, { timingId: timing.id, status: StageExtensionStatus.PENDING })) throw new ConflictException("An extension request for this stage is already pending");
      const request = await manager.save(StageExtensionRequest, manager.create(StageExtensionRequest, { teamId: member.teamId, stageId: stage.id, timingId: timing.id,
        requestedBy: participantId, requestedDays: dto.requestedDays, reason: dto.reason.trim(), deadlineBefore: timing.dueAt! }));
      await manager.save(AuditLog, manager.create(AuditLog, { action: AuditAction.CREATE, entityType: "StageExtensionRequest", entityId: request.id,
        description: "Requested a team stage deadline extension", metadata: { participantId, teamId: member.teamId, stageId: stage.id, requestedDays: request.requestedDays } }));
      return request;
    });
    await this.notify(saved, true);
    return saved;
  }

  async review(id: string, actorId: string, dto: ReviewStageExtensionDto) {
    const saved = await this.db.transaction(async manager => {
      const actor = await manager.findOneBy(User, { id: actorId, isActive: true });
      if (!actor || ![Role.SUPER_ADMIN, Role.PROGRAM_MANAGER].includes(actor.role)) throw new ForbiddenException("Only super admins and programme managers can review extensions");
      const initial = await manager.findOneBy(StageExtensionRequest, { id });
      if (!initial) throw new NotFoundException("Extension request not found");
      // The same team lock is used by submissions, clock resolution and brief replacement.
      await manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [initial.teamId]);
      const request = await manager.findOne(StageExtensionRequest, { where: { id }, lock: { mode: "pessimistic_write" } });
      if (!request || request.status !== StageExtensionStatus.PENDING) throw new ConflictException("This request has already been reviewed");
      if (dto.decision === StageExtensionStatus.APPROVED) {
        const { timing } = await this.context(manager, request.teamId, request.stageId);
        if (timing.id !== request.timingId) throw new ConflictException("The team's assigned problem has changed. Decline this outdated request");
        const days = dto.approvedDays ?? request.requestedDays;
        if (!Number.isInteger(days) || days < 1 || days > 3650) throw new BadRequestException("Approve between 1 and 3650 whole days");
        request.deadlineBefore = timing.dueAt!;
        request.deadlineAfter = new Date(Math.max(timing.dueAt!.getTime(), Date.now()) + days * DAY);
        request.approvedDays = days;
        // rollingSchedule freezes a started clock's dueAt; subsequent reads preserve this extension.
        await manager.update(TeamStageTiming, timing.id, { dueAt: request.deadlineAfter });
      } else if (dto.decision !== StageExtensionStatus.DECLINED || dto.approvedDays != null) {
        throw new BadRequestException("Declined requests cannot grant extension days");
      }
      Object.assign(request, { status: dto.decision, resolvedBy: actorId, resolvedAt: new Date(), notes: dto.notes?.trim() || null });
      await manager.save(request);
      await manager.save(AuditLog, manager.create(AuditLog, { actorId, actorEmail: actor.email, action: dto.decision === StageExtensionStatus.APPROVED ? AuditAction.APPROVAL : AuditAction.REJECTION,
        entityType: "StageExtensionRequest", entityId: id, description: `Deadline extension ${dto.decision}`, metadata: { teamId: request.teamId, stageId: request.stageId,
          requestedDays: request.requestedDays, approvedDays: request.approvedDays, deadlineBefore: request.deadlineBefore.toISOString(), deadlineAfter: request.deadlineAfter?.toISOString() || null } }));
      return request;
    });
    await this.notify(saved, false);
    return saved;
  }

  private query() {
    return this.db.getRepository(StageExtensionRequest).createQueryBuilder("r")
      .leftJoinAndSelect("r.team", "team").leftJoinAndSelect("r.stage", "stage")
      .leftJoinAndSelect("r.requester", "requester").leftJoinAndSelect("r.reviewer", "reviewer")
      .leftJoinAndSelect("r.timing", "timing")
      .addSelect(sub => sub.select("count(*)").from(StageExtensionRequest, "past").where("past.team_id=r.team_id AND past.stage_id=r.stage_id AND past.status='approved' AND past.deleted_at IS NULL AND past.id<>r.id"), "priorApprovals")
      .addSelect(sub => sub.select("COALESCE(sum(past.approved_days),0)").from(StageExtensionRequest, "past").where("past.team_id=r.team_id AND past.stage_id=r.stage_id AND past.status='approved' AND past.deleted_at IS NULL AND past.id<>r.id"), "priorDays")
      .orderBy("r.createdAt", "DESC").addOrderBy("r.id", "DESC");
  }
  private async rows(query: ReturnType<StageExtensionsService["query"]>) {
    const { entities, raw } = await query.getRawAndEntities();
    // Serialize only contact/profile identifiers needed by the review queue, never whole account records.
    return entities.map(row => {
      const extra = raw.find(item => item.r_id === row.id);
      const person = (p: { id: string; firstName?: string; lastName?: string; email?: string } | null | undefined) => p ? { id: p.id, firstName: p.firstName, lastName: p.lastName, email: p.email } : null;
      return { id: row.id, teamId: row.teamId, stageId: row.stageId, timingId: row.timingId, requestedBy: row.requestedBy, reason: row.reason, requestedDays: row.requestedDays,
        status: row.status, deadlineBefore: row.deadlineBefore, deadlineAfter: row.deadlineAfter, approvedDays: row.approvedDays, notes: row.notes,
        createdAt: row.createdAt, resolvedAt: row.resolvedAt, team: row.team ? { id: row.team.id, name: row.team.name, cohortId: row.team.cohortId } : null,
        stage: row.stage ? { id: row.stage.id, name: row.stage.name } : null, requester: person(row.requester), reviewer: person(row.reviewer),
        currentDeadline: row.timing?.dueAt || null, priorApprovals: Number(extra?.priorApprovals || 0), priorDays: Number(extra?.priorDays || 0) };
    });
  }
  async list(query: StageExtensionQueryDto) {
    const qb = this.query();
    if (query.cohortId) qb.andWhere("team.cohortId=:cohortId", { cohortId: query.cohortId });
    if (query.teamId) qb.andWhere("r.teamId=:teamId", { teamId: query.teamId });
    if (query.stageId) qb.andWhere("r.stageId=:stageId", { stageId: query.stageId });
    if (query.status) qb.andWhere("r.status=:status", { status: query.status });
    const total = await qb.getCount(), page = query.page || 1, limit = query.limit || 20;
    return { data: await this.rows(qb.skip((page - 1) * limit).take(limit)), total, page, totalPages: Math.ceil(total / limit) };
  }
  async forParticipant(participantId: string) {
    const member = await this.membership(this.db.manager, participantId);
    const team = await this.db.manager.findOneOrFail(Team, { where: { id: member.teamId }, relations: ["cohort"] });
    const eligible = !!team.cohort && ["active", "evaluation"].includes(team.cohort.status) && team.status !== TeamStatus.DISQUALIFIED && team.cohort.stageTimingMode === "rolling";
    const clocks = eligible ? await resolveTeamStageTiming(this.db.manager, team) : new Map();
    const timings = eligible ? await this.db.manager.findBy(TeamStageTiming, { teamId: team.id }) : [];
    const stages = await this.db.manager.find(Stage, { where: { cohortId: team.cohortId } });
    const requests = await this.rows(this.query().andWhere("r.teamId=:teamId", { teamId: team.id }));
    return { teamId: team.id, isLead: member.role === TeamRole.LEAD, serverNow: new Date().toISOString(), requests,
      stages: stages.filter(stage => ACTION_STAGES.includes(stage.workflowKey || "")).map(stage => {
        const clock = clocks.get(stage.id);
        const canRequest = !!eligible && stage.isActive && !!clock?.unlocked && !!clock.startedAt && !!clock.dueAt && !clock.completedAt && Date.parse(clock.dueAt) - Date.now() <= 2 * DAY;
        const contextBriefId = ["proposal", "warmup", "build"].includes(stage.workflowKey!) ? team.briefId || null : null;
        return { stageId: stage.id, timingId: timings.find(t => t.stageId === stage.id && t.contextBriefId === contextBriefId)?.id || null, canRequest, deadline: clock?.dueAt || null };
      }) };
  }
  private async notify(request: StageExtensionRequest, requested: boolean) {
    try {
      const team = await this.db.manager.findOneBy(Team, { id: request.teamId });
      const stage = await this.db.manager.findOneBy(Stage, { id: request.stageId });
      const recipientIds = requested
        ? (await this.db.manager.find(User, { where: [{ isActive: true, role: Role.SUPER_ADMIN }, { isActive: true, role: Role.PROGRAM_MANAGER }], select: ["id"] })).map(p => p.id)
        : (await this.db.manager.find(TeamMember, { where: { teamId: request.teamId, status: TeamMemberStatus.CONFIRMED }, select: ["participantId"] })).map(p => p.participantId);
      await this.notifications.createBulk({ recipientIds, recipientType: requested ? NotificationRecipientType.USER : NotificationRecipientType.PARTICIPANT,
        type: NotificationType.SUBMISSION_DEADLINE, title: requested ? "Deadline extension requested" : `Deadline extension ${request.status}`,
        body: requested ? `${team?.name || "A team"} requested ${request.requestedDays} more days for ${stage?.name || "a stage"}.`
          : `${stage?.name || "Stage"}: ${request.status === "approved" ? `${request.approvedDays} extra days approved. New deadline: ${request.deadlineAfter!.toISOString()}.` : "Your extension request was declined."}${request.notes ? ` ${request.notes}` : ""}`,
        data: { extensionRequestId: request.id, teamId: request.teamId, stageId: request.stageId, status: request.status }, actionUrl: requested ? "/staff/teams/deadline-requests" : "/participant/submissions" });
    } catch (error) { this.logger.warn(`Extension decision saved; notification delivery failed: ${error instanceof Error ? error.message : "unknown error"}`); }
  }
}
