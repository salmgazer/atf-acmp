import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards, UseInterceptors } from "@nestjs/common";
import { IsString, Matches } from "class-validator";
import { JwtAuthGuard } from "@/auth/guards/jwt-auth.guard";
import { RolesGuard } from "@/auth/guards/roles.guard";
import { Roles } from "@/common/decorators/roles.decorator";
import { Audit } from "@/common/decorators/audit.decorator";
import { AuditInterceptor } from "@/common/interceptors/audit.interceptor";
import { AuditAction } from "@/database/entities/audit-log.entity";
import { Role } from "@/database/entities/user.entity";
import { BriefAssignmentNotificationsService } from "./brief-assignment-notifications.service";

export class SendAssignmentNotificationsDto {
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  snapshot: string;
}

@Controller("admin/cohorts/:cohortId/matching/notifications")
@UseGuards(JwtAuthGuard, RolesGuard)
@UseInterceptors(AuditInterceptor)
@Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
export class BriefAssignmentNotificationsController {
  constructor(private readonly notices: BriefAssignmentNotificationsService) {}
  @Get("preview")
  preview(@Param("cohortId", ParseUUIDPipe) cohortId: string) { return this.notices.preview(cohortId); }

  @Post("send")
  @Audit({ action: AuditAction.CREATE, entityType: "BriefAssignmentNotifications", getEntityId: result => result?.cohortId,
    getDescription: result => `Queued ${result?.queued || 0} brief-assignment notices for ${result?.teams || 0} teams` })
  send(@Param("cohortId", ParseUUIDPipe) cohortId: string, @Body() dto: SendAssignmentNotificationsDto) { return this.notices.queueExisting(cohortId, dto.snapshot); }
}
