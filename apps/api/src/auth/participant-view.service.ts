import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { DataSource, IsNull, MoreThan } from "typeorm";
import { ParticipantViewSession } from "@/database/entities/participant-view-session.entity";
import { Participant, ParticipantStatus } from "@/database/entities/participant.entity";
import { User, Role } from "@/database/entities/user.entity";
import { RefreshToken } from "@/database/entities/refresh-token.entity";
import { AuditLog, AuditAction } from "@/database/entities/audit-log.entity";
import type { AuthenticatedUser } from "./strategies/jwt.strategy";

export const PARTICIPANT_VIEW_SECONDS = 15 * 60;
export const PARTICIPANT_VIEW_ROLES = [Role.SUPER_ADMIN, Role.PROGRAM_MANAGER];

@Injectable()
export class ParticipantViewService {
  constructor(private readonly db: DataSource, private readonly jwt: JwtService) {}

  async start(actor: AuthenticatedUser, participantId: string, meta: { ipAddress?: string; userAgent?: string } = {}) {
    if (actor.impersonation || !PARTICIPANT_VIEW_ROLES.includes(actor.role)) throw new ForbiddenException("Only super admins and programme managers can view as a participant");
    return this.db.transaction(async manager => {
      const staff = await manager.findOneBy(User, { id: actor.id, isActive: true });
      const session = await manager.findOneBy(RefreshToken, { id: actor.sessionId, userId: actor.id, isRevoked: false, expiresAt: MoreThan(new Date()) });
      if (!staff || !session || !PARTICIPANT_VIEW_ROLES.includes(staff.role) || staff.mustChangePassword) throw new ForbiddenException("Your staff session is no longer authorized");
      const participant = await manager.findOne(Participant, { where: { id: participantId }, relations: ["cohort"] });
      if (!participant) throw new NotFoundException("Participant not found");
      if (participant.status === ParticipantStatus.INACTIVE || participant.programmeOptedOut || !participant.cohort || ["draft", "archived"].includes(participant.cohort.status)) throw new ForbiddenException("This participant cannot currently access the participant portal");
      const expiresAt = new Date(Math.min(Date.now() + PARTICIPANT_VIEW_SECONDS * 1000, session.expiresAt.getTime()));
      const view = await manager.save(ParticipantViewSession, manager.create(ParticipantViewSession, { staffId: staff.id, staffSessionId: session.id, participantId, expiresAt }));
      await manager.save(AuditLog, manager.create(AuditLog, { actorId: staff.id, actorEmail: staff.email, action: AuditAction.LOGIN, entityType: "ParticipantViewSession", entityId: view.id,
        description: "Started read-only participant view", metadata: { participantId, readOnly: true, expiresAt: expiresAt.toISOString() }, ...meta }));
      const impersonation = { viewId: view.id, staffId: staff.id, staffName: `${staff.firstName || ""} ${staff.lastName || ""}`.trim() || staff.email, expiresAt: expiresAt.toISOString() };
      const expiresIn = Math.max(1, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
      return { accessToken: this.jwt.sign({ sub: participant.id, sid: session.id, role: Role.PARTICIPANT, participantViewId: view.id }, { expiresIn }), expiresIn,
        user: { id: participant.id, email: participant.email, role: Role.PARTICIPANT, firstName: participant.firstName, lastName: participant.lastName,
          participantId: participant.id, participant: { id: participant.id, participantId: participant.participantId, cohortId: participant.cohortId },
          mustChangePassword: participant.mustChangePassword, onboardingComplete: participant.onboardingComplete, impersonation } };
    });
  }

  async end(actor: AuthenticatedUser) {
    const view = actor.impersonation;
    if (!view) throw new ForbiddenException("No participant view is active");
    return this.db.transaction(async manager => {
      const ended = await manager.update(ParticipantViewSession, { id: view.viewId, staffId: view.staffId, staffSessionId: actor.sessionId, endedAt: IsNull() }, { endedAt: new Date() });
      if (ended.affected) await manager.save(AuditLog, manager.create(AuditLog, { actorId: view.staffId, action: AuditAction.LOGOUT, entityType: "ParticipantViewSession", entityId: view.viewId,
        description: "Ended read-only participant view", metadata: { participantId: actor.id, readOnly: true } }));
      return { message: "Participant view ended" };
    });
  }
}
