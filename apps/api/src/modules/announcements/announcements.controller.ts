import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  ParseUUIDPipe,
  UseInterceptors,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiBearerAuth } from "@nestjs/swagger";
import { JwtAuthGuard } from "@/auth/guards/jwt-auth.guard";
import { RolesGuard } from "@/auth/guards/roles.guard";
import { Roles } from "@/common/decorators/roles.decorator";
import { CurrentUser } from "@/common/decorators/current-user.decorator";
import { Role } from "@/database/entities/user.entity";
import { AnnouncementsService, AnnouncementRecipient } from "./announcements.service";
import {
  CreateAnnouncementDto,
  UpdateAnnouncementDto,
  AnnouncementQueryDto,
  ParticipantAnnouncementQueryDto,
} from "./dto/announcement.dto";
import { Audit } from "@/common/decorators/audit.decorator";
import { AuditInterceptor } from "@/common/interceptors/audit.interceptor";
import { AuditAction } from "@/database/entities/audit-log.entity";

/**
 * Admin announcement controller
 */
@ApiTags("Announcements")
@ApiBearerAuth()
@Controller("admin/announcements")
@UseGuards(JwtAuthGuard, RolesGuard)
@UseInterceptors(AuditInterceptor)
@Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
export class AdminAnnouncementsController {
  constructor(private readonly announcementsService: AnnouncementsService) {}

  @Post()
  @Audit({
    action: AuditAction.CREATE,
    entityType: "Announcement",
    getEntityId: (result) => result?.id,
    getEntityName: (result) => result?.title,
    getDescription: (result) => `Created announcement: ${result?.title}`,
  })
  @ApiOperation({ summary: "Create a new announcement" })
  async create(@Body() dto: CreateAnnouncementDto, @CurrentUser() user: any) {
    return this.announcementsService.create(dto, user.id);
  }

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get("audience-options")
  async audienceOptions(@Query() query: AnnouncementQueryDto) {
    return this.announcementsService.audienceOptions(query.cohortId);
  }

  @Post("preview")
  async preview(@Body() dto: CreateAnnouncementDto) {
    return this.announcementsService.preview(dto);
  }

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get()
  @ApiOperation({ summary: "List all announcements" })
  async findAll(@Query() query: AnnouncementQueryDto) {
    return this.announcementsService.findAll(query);
  }

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get(":id")
  @ApiOperation({ summary: "Get an announcement by ID" })
  async findOne(@Param("id", ParseUUIDPipe) id: string) {
    return this.announcementsService.findOne(id);
  }

  @Patch(":id")
  @Audit({
    action: AuditAction.UPDATE,
    entityType: "Announcement",
    getEntityId: (result) => result?.id,
    getEntityName: (result) => result?.title,
    getDescription: (result) => `Updated announcement: ${result?.title}`,
  })
  @ApiOperation({ summary: "Update an announcement" })
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateAnnouncementDto,
  ) {
    return this.announcementsService.update(id, dto);
  }

  @Post(":id/publish")
  @Audit({
    action: AuditAction.STATUS_CHANGE,
    entityType: "Announcement",
    getEntityId: (result) => result?.id,
    getEntityName: (result) => result?.title,
    getDescription: (result) => `Published announcement: ${result?.title}`,
  })
  @ApiOperation({ summary: "Publish an announcement immediately" })
  async publish(@Param("id", ParseUUIDPipe) id: string) {
    return this.announcementsService.publish(id);
  }

  @Post(":id/archive")
  @Audit({
    action: AuditAction.STATUS_CHANGE,
    entityType: "Announcement",
    getEntityId: (result) => result?.id,
    getEntityName: (result) => result?.title,
    getDescription: (result) => `Archived announcement: ${result?.title}`,
  })
  @ApiOperation({ summary: "Archive an announcement" })
  async archive(@Param("id", ParseUUIDPipe) id: string) {
    return this.announcementsService.archive(id);
  }

  @Delete(":id")
  @Audit({
    action: AuditAction.DELETE,
    entityType: "Announcement",
    getEntityId: (_, args) => args[0]?.id,
    getDescription: (_, args) => `Deleted announcement: ${args[0]?.id}`,
  })
  @ApiOperation({ summary: "Delete an announcement" })
  async delete(@Param("id", ParseUUIDPipe) id: string) {
    await this.announcementsService.delete(id);
    return { success: true };
  }
}

/** Official announcement feeds are scoped using the authenticated account. */
@ApiTags("Announcements")
@ApiBearerAuth()
@Controller("announcements")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.PARTICIPANT, Role.MENTOR, Role.ORGANIZATION)
export class AnnouncementsController {
  constructor(private readonly announcementsService: AnnouncementsService) {}

  private recipient(user: any): AnnouncementRecipient {
    return { id: user.role === Role.PARTICIPANT ? user.id : user.role === Role.MENTOR ? user.mentorId : user.organizationId, type: user.role };
  }

  @Get("participant")
  @Roles(Role.PARTICIPANT)
  async getParticipantAnnouncements(@Query() query: ParticipantAnnouncementQueryDto, @CurrentUser() user: any) {
    return this.announcementsService.feed(this.recipient(user), query.limit, query.offset);
  }

  @Get("organization")
  @Roles(Role.ORGANIZATION)
  async getOrganizationAnnouncements(@Query() query: ParticipantAnnouncementQueryDto, @CurrentUser() user: any) {
    return this.announcementsService.feed(this.recipient(user), query.limit, query.offset);
  }

  @Get("mentor")
  @Roles(Role.MENTOR)
  async getMentorAnnouncements(@Query() query: ParticipantAnnouncementQueryDto, @CurrentUser() user: any) {
    return this.announcementsService.feed(this.recipient(user), query.limit, query.offset);
  }

  @Get(":id")
  async detail(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    return this.announcementsService.visibleOne(id, this.recipient(user));
  }

  @Post(":id/read")
  async markAsRead(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    await this.announcementsService.markRead(id, this.recipient(user));
    return { success: true };
  }
}
