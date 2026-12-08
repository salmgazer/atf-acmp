import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { StrictBoolean } from "@/common/decorators/query-value.decorator";
import { Equals, IsBoolean, IsString, IsUUID } from "class-validator";
import { PARTICIPANT_UNDERTAKING_VERSION, PARTICIPANT_UNDERTAKING_SHA256 } from "@acmp/shared";
import { participantBriefUndertaking } from "@/common/services/brief-undertaking";
import { BriefUndertakingAcceptance } from "@/database/entities/brief-undertaking-acceptance.entity";
import { Participant } from "@/database/entities/participant.entity";
import { Team, TeamMember } from "@/database/entities/team.entity";
import { AuditAction, AuditLog } from "@/database/entities/audit-log.entity";
import { AuthenticatedUser } from "@/auth/strategies/jwt.strategy";

export class AcceptBriefUndertakingDto {
  @IsUUID() assignmentId: string;
  @IsUUID() briefId: string;
  @IsString() @Equals(PARTICIPANT_UNDERTAKING_VERSION) documentVersion: string;
  @IsString() @Equals(PARTICIPANT_UNDERTAKING_SHA256) documentSha256: string;
  @StrictBoolean() @IsBoolean() @Equals(true) ageConfirmed: boolean;
  @StrictBoolean() @IsBoolean() @Equals(true) informationConfirmed: boolean;
  @StrictBoolean() @IsBoolean() @Equals(true) termsAccepted: boolean;
}

@Injectable()
export class BriefUndertakingService {
  constructor(private readonly db: DataSource) {}

  status(participantId: string) { return participantBriefUndertaking(this.db.manager, participantId); }

  async accept(actor: Pick<AuthenticatedUser, "id" | "role" | "impersonation">, dto: AcceptBriefUndertakingDto, meta: { ipAddress?: string; userAgent?: string } = {}) {
    if (actor.role !== "participant" || actor.impersonation) throw new ForbiddenException("Only the participant can accept their undertaking");
    if (![dto.ageConfirmed, dto.informationConfirmed, dto.termsAccepted].every(value => value === true)) throw new ForbiddenException("Confirm all three statements before accepting");
    if (dto.documentVersion !== PARTICIPANT_UNDERTAKING_VERSION || dto.documentSha256 !== PARTICIPANT_UNDERTAKING_SHA256) throw new ConflictException("The undertaking changed. Refresh and read the current document.");
    return this.db.transaction(async manager => {
      const membership = await manager.findOneBy(TeamMember, { participantId: actor.id, status: "confirmed" as any });
      if (!membership) throw new ForbiddenException("You must be a confirmed team member to accept an undertaking");
      await manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [membership.teamId]);
      const current = await participantBriefUndertaking(manager, actor.id);
      if (!current.assignment || current.assignment.teamId !== membership.teamId || current.assignment.id !== dto.assignmentId || current.assignment.briefId !== dto.briefId) throw new ConflictException("Your assigned brief changed. Refresh before accepting its undertaking.");
      if (!current.required) return current;
      const person = await manager.findOneByOrFail(Participant, { id: actor.id });
      const acceptance = await manager.save(BriefUndertakingAcceptance, manager.create(BriefUndertakingAcceptance, {
        participantId: person.id, participantName: `${person.firstName} ${person.lastName}`.trim(), participantCode: person.participantId,
        teamId: membership.teamId, teamName: current.assignment.teamName, briefId: dto.briefId, briefTitle: current.assignment.briefTitle, assignmentId: dto.assignmentId,
        documentVersion: PARTICIPANT_UNDERTAKING_VERSION, documentSha256: PARTICIPANT_UNDERTAKING_SHA256,
        ageConfirmed: true, informationConfirmed: true, termsAccepted: true, ipAddress: meta.ipAddress?.slice(0, 100) || null, userAgent: meta.userAgent?.slice(0, 2000) || null,
      }));
      await manager.save(AuditLog, manager.create(AuditLog, { actorEmail: person.email, action: AuditAction.APPROVAL, entityType: "BriefUndertakingAcceptance", entityId: acceptance.id,
        description: "Participant accepted the data use and confidentiality undertaking for their assigned brief",
        metadata: { principalId: actor.id, principalRole: "participant", teamId: membership.teamId, briefId: dto.briefId, assignmentId: dto.assignmentId, documentVersion: dto.documentVersion, documentSha256: dto.documentSha256, acceptedAt: acceptance.acceptedAt.toISOString() } }));
      return participantBriefUndertaking(manager, actor.id);
    });
  }

  async teamStatus(teamId: string) {
    const team = await this.db.manager.findOne(Team, { where: { id: teamId }, relations: ["brief", "members", "members.participant"] });
    if (!team) throw new NotFoundException("Team not found");
    const history = await this.db.getRepository(BriefUndertakingAcceptance).find({ where: { teamId }, order: { acceptedAt: "DESC", id: "DESC" } });
    return { assignmentId: team.briefAssignmentId, briefId: team.briefId || null, briefTitle: team.brief?.title || null, documentVersion: PARTICIPANT_UNDERTAKING_VERSION,
      members: team.members.filter(member => member.status === "confirmed").map(member => {
        const accepted = history.find(item => item.participantId === member.participantId && item.assignmentId === team.briefAssignmentId && item.documentVersion === PARTICIPANT_UNDERTAKING_VERSION && item.documentSha256 === PARTICIPANT_UNDERTAKING_SHA256);
        return { participantId: member.participantId, name: `${member.participant.firstName} ${member.participant.lastName}`.trim(), acceptedAt: accepted?.acceptedAt.toISOString() || null, acceptedName: accepted?.participantName || null };
      }),
      history: history.map(item => ({ id: item.id, participantId: item.participantId, participantName: item.participantName, briefId: item.briefId, briefTitle: item.briefTitle, assignmentId: item.assignmentId, acceptedAt: item.acceptedAt.toISOString(), documentVersion: item.documentVersion })) };
  }
}
