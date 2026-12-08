import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  ParseUUIDPipe,
  Header,
  HttpCode,
  HttpStatus,
  Request,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  GoneException,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
  ApiConsumes,
  ApiBody,
} from "@nestjs/swagger";
import { ConfirmBuilderProfileDto } from "./dto/builder-profile.dto";
import { ParticipantsService } from "./participants.service";
import { AssignParticipantGroupDto } from './dto/participant.dto';
import { Roles } from '@/common/decorators/roles.decorator';
import { Role } from '@/database/entities/user.entity';
import {
  CreateParticipantDto,
  UpdateParticipantDto,
  ParticipantQueryDto,
  PaginatedParticipantsDto,
  BulkImportParticipantsDto,
  BulkImportResultDto,
  CompleteOnboardingDto,
  UpdateMatchingConsentDto,
  UpdateCrossCountryPreferenceDto,
  UpdateParticipantProgrammeDto,
  OnboardingPreferencesDto,
  ParticipantStatisticsDto,
} from "./dto/participant.dto";
import { ParticipantStatus } from "@/database/entities/participant.entity";
import { JwtAuthGuard } from "@/auth/guards/jwt-auth.guard";
import { CurrentUser } from "@/common/decorators/current-user.decorator";
import { UploadService } from "@/common/services/upload.service";
import { UploadThrottle, BulkThrottle } from "@/common/decorators/throttle.decorator";
import { ParticipantInvitesService } from "./participant-invites.service";
import { ResendParticipantInvitesDto, ResendPendingParticipantInvitesDto } from "./dto/participant-invites.dto";
import { Audit } from "@/common/decorators/audit.decorator";
import { AuditInterceptor } from "@/common/interceptors/audit.interceptor";
import { AuditAction } from "@/database/entities/audit-log.entity";
import { ParticipantImportService } from "./participant-import.service";
import { ParticipantImportDto, ApplyParticipantImportDto } from "./dto/participant-import.dto";
import { StaffParticipantProfileDto } from "./dto/staff-participant-profile.dto";
import { UpdateParticipantMatchingProfileDto } from "./dto/participant-matching-profile.dto";
import { BuildersService } from "./builders.service";
import { BuilderBroadcastDto, BuilderFiltersDto, BuilderQueryDto } from "./dto/builders.dto";

@ApiTags("participants")
@Controller("participants")
@UseInterceptors(AuditInterceptor)
export class ParticipantsController {
  constructor(
    private readonly participantsService: ParticipantsService,
    private readonly uploadService: UploadService,
    private readonly invites: ParticipantInvitesService,
    private readonly imports: ParticipantImportService,
    private readonly builders: BuildersService,
  ) {}

  @Post("import/preview")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
  @HttpCode(HttpStatus.OK)
  previewImport(@Body() dto: ParticipantImportDto, @CurrentUser() actor: { id: string; role: string; email?: string }) { return this.imports.preview(dto, actor); }

  @Post("import/apply")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
  @BulkThrottle()
  @HttpCode(HttpStatus.ACCEPTED)
  applyImport(@Body() dto: ApplyParticipantImportDto, @CurrentUser() actor: { id: string; role: string; email?: string }) { return this.imports.enqueue(dto, actor); }

  @Get("import/batches/:id")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
  importStatus(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() actor: { id: string; role: string; email?: string }) { return this.imports.status(id, actor); }

  // ============ Current Participant Endpoint ============
  
  @Patch("me/builder-profile")
  @UseGuards(JwtAuthGuard)
  @Roles(Role.PARTICIPANT)
  confirmBuilderProfile(@CurrentUser() user: { id: string }, @Body() dto: ConfirmBuilderProfileDto) {
    return this.participantsService.confirmBuilderProfile(user.id, dto);
  }

  @Get("me")
  @Header("Cache-Control", "private, no-store")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Get current participant profile" })
  @ApiResponse({ status: 200, description: "Current participant details" })
  @ApiResponse({ status: 401, description: "Unauthorized" })
  @ApiResponse({ status: 404, description: "Participant not found" })
  async getCurrentParticipant(@CurrentUser() user: any) {
    // The user object from JWT contains the participant ID for participant users
    if (user.role !== "participant") {
      return null;
    }
    return this.participantsService.findCurrentParticipant(user.id);
  }

  @Post("me/profile-picture")
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @UseInterceptors(FileInterceptor("file"))
  @UploadThrottle()
  @ApiOperation({ summary: "Upload profile picture for current participant" })
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      properties: {
        file: {
          type: "string",
          format: "binary",
          description: "Profile picture image (JPEG, PNG, WebP)",
        },
      },
    },
  })
  @ApiResponse({ status: 200, description: "Profile picture uploaded" })
  async uploadMyProfilePicture(
    @CurrentUser() user: any,
    @UploadedFile() file: Express.Multer.File
  ) {
    if (user.role !== "participant") {
      throw new BadRequestException("Only participants can upload profile pictures");
    }

    if (!file) {
      throw new BadRequestException("No file uploaded");
    }

    const participant = await this.participantsService.findOne(user.id);

    // Delete old profile picture if exists
    if (participant.profileImageUrl) {
      const oldKey = this.uploadService.extractKeyFromUrl(participant.profileImageUrl);
      if (oldKey) {
        await this.uploadService.deleteFile(oldKey);
      }
    }

    // Upload new image
    const result = await this.uploadService.uploadProfilePicture(file, "participants", participant.id);

    // Update participant with new URL
    return this.participantsService.updateProfilePicture(participant.id, result.url);
  }

  // ============ Admin/Staff Endpoints ============

  @Get("builders")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  listBuilders(@Query() query: BuilderQueryDto) { return this.builders.list(query); }

  @Get("builders/export")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  exportBuilders(@Query() query: BuilderFiltersDto) { return this.builders.export(query); }

  @Get("builders/audience")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
  async builderAudience(@Query() query: BuilderFiltersDto) {
    const { total, audienceHash } = await this.builders.audience(query);
    return { total, audienceHash };
  }

  @Post("builders/broadcasts")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
  @BulkThrottle()
  @HttpCode(HttpStatus.ACCEPTED)
  @Audit({ action: AuditAction.CREATE, entityType: "BuilderBroadcast", getEntityId: result => result?.id, getDescription: result => `Queued builder broadcast for ${result?.total} recipients` })
  broadcastBuilders(@Body() dto: BuilderBroadcastDto, @CurrentUser("id") actor: string) { return this.builders.broadcast(dto, actor); }

  @Get("builders/broadcasts/:id")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
  builderBroadcastStatus(@Param("id", ParseUUIDPipe) id: string) { return this.builders.status(id); }

  @Post("resend-invites")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
  @BulkThrottle()
  @HttpCode(HttpStatus.ACCEPTED)
  @Audit({ action: AuditAction.UPDATE, entityType: "ParticipantInviteBatch", getEntityId: result => result?.id, getDescription: result => `Queued ${result?.total} participant invitations` })
  async resendInvites(@Body() dto: ResendParticipantInvitesDto, @CurrentUser("id") actor: string) {
    return this.invites.resendSelected(dto.participantIds, actor);
  }

  @Post("resend-pending-invites")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
  @BulkThrottle()
  @HttpCode(HttpStatus.ACCEPTED)
  @Audit({ action: AuditAction.UPDATE, entityType: "ParticipantInviteBatch", getEntityId: result => result?.id, getDescription: result => `Queued ${result?.total} pending participant invitations` })
  async resendPendingInvites(@Body() dto: ResendPendingParticipantInvitesDto, @CurrentUser("id") actor: string) {
    return this.invites.resendPending(dto, actor);
  }

  @Get("invite-resends/:jobId")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
  async inviteResendStatus(@Param("jobId", ParseUUIDPipe) id: string) { return this.invites.status(id); }

  @Post(":id/resend-invite")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
  @BulkThrottle()
  @HttpCode(HttpStatus.ACCEPTED)
  @Audit({ action: AuditAction.UPDATE, entityType: "ParticipantInviteBatch", getEntityId: result => result?.id, getDescription: () => "Queued a participant invitation" })
  async resendInvite(@Param("id", ParseUUIDPipe) id: string, @CurrentUser("id") actor: string) {
    return this.invites.resendSelected([id], actor);
  }

  @Post()
  @Audit({
    action: AuditAction.CREATE,
    entityType: "Participant",
    getEntityId: (result) => result?.id,
    getEntityName: (result) => `${result?.firstName} ${result?.lastName}`,
    getDescription: (result) => `Created participant: ${result?.firstName} ${result?.lastName}`,
  })
  @ApiOperation({ summary: "Create a new participant" })
  @ApiResponse({ status: 201, description: "Participant created successfully" })
  @ApiResponse({ status: 409, description: "Participant already exists" })
  async create(@Body() dto: CreateParticipantDto) {
    return this.participantsService.create(dto);
  }

  @Get()
  @ApiOperation({ summary: "List participants with filters" })
  @ApiResponse({ status: 200, type: PaginatedParticipantsDto })
  async findAll(@Query() query: ParticipantQueryDto) {
    return this.participantsService.findAll(query);
  }

  @Get("statistics")
  @ApiOperation({ summary: "Get participant statistics" })
  @ApiQuery({ name: "cohortId", required: false })
  @ApiResponse({ status: 200, type: ParticipantStatisticsDto })
  async getStatistics(@Query("cohortId") cohortId?: string) {
    return this.participantsService.getStatistics(cohortId);
  }

  @Get(":id")
  @ApiOperation({ summary: "Get participant by ID" })
  @ApiParam({ name: "id", type: "string" })
  @ApiResponse({ status: 200, description: "Participant details" })
  @ApiResponse({ status: 404, description: "Participant not found" })
  async findOne(@Param("id", ParseUUIDPipe) id: string) {
    return this.participantsService.findOne(id);
  }

  @Get("by-participant-id/:participantId")
  @ApiOperation({ summary: "Get participant by participant ID" })
  async findByParticipantId(@Param("participantId") participantId: string) {
    return this.participantsService.findByParticipantId(participantId);
  }

  @Patch(":id")
  @Roles(Role.PARTICIPANT)
  @ApiOperation({ summary: "Edit your participant profile" })
  @ApiParam({ name: "id", type: "string" })
  @ApiResponse({ status: 200, description: "Participant updated" })
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateParticipantDto
  ) {
    return this.participantsService.update(id, dto);
  }

  @Patch(":id/profile")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
  @ApiOperation({ summary: "Edit participant profile and learning records as staff" })
  updateStaffProfile(@Param("id", ParseUUIDPipe) id: string, @Body() dto: StaffParticipantProfileDto, @CurrentUser() actor: { id: string; role: string; email?: string }) {
    return this.participantsService.updateStaffProfile(id, dto, actor);
  }

  @Patch(':id/group')
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
  @Audit({ action: AuditAction.UPDATE, entityType: 'Participant', getEntityId: result => result?.id, getDescription: () => 'Assigned participant group' })
  async assignGroup(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignParticipantGroupDto) {
    return this.participantsService.assignGroup(id, dto.group);
  }

  @Patch(":id/status")
  @Audit({
    action: AuditAction.STATUS_CHANGE,
    entityType: "Participant",
    getEntityId: (result) => result?.id,
    getEntityName: (result) => `${result?.firstName} ${result?.lastName}`,
    getDescription: (result) => `Changed participant status: ${result?.firstName} ${result?.lastName} to ${result?.status}`,
  })
  @ApiOperation({ summary: "Update participant status" })
  @ApiParam({ name: "id", type: "string" })
  async updateStatus(
    @Param("id", ParseUUIDPipe) id: string,
    @Body("status") status: ParticipantStatus
  ) {
    return this.participantsService.updateStatus(id, status);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Audit({
    action: AuditAction.DELETE,
    entityType: "Participant",
    getEntityId: (_, args) => args[0]?.id,
    getDescription: (_, args) => `Deleted participant: ${args[0]?.id}`,
  })
  @ApiOperation({ summary: "Delete participant" })
  @ApiParam({ name: "id", type: "string" })
  @ApiResponse({ status: 204, description: "Participant deleted" })
  async remove(@Param("id", ParseUUIDPipe) id: string) {
    return this.participantsService.remove(id);
  }

  // ============ Bulk Import Endpoints ============

  @Post("bulk-import")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
  @Audit({
    action: AuditAction.BULK_IMPORT,
    entityType: "Participant",
    getDescription: (result) => `Bulk imported ${result?.created || 0} participants`,
  })
  @ApiOperation({ summary: "Legacy participant import; use preview/apply", deprecated: true })
  @ApiResponse({ status: 201, type: BulkImportResultDto })
  async bulkImport(@Body() _dto: BulkImportParticipantsDto) {
    throw new GoneException("Use the participant CSV import preview and apply flow. The legacy import cannot safely update learning status.");
  }

  // ============ Onboarding Endpoints ============

  @Post(":id/onboarding")
  @Roles(Role.PARTICIPANT)
  @ApiOperation({ summary: "Complete participant onboarding" })
  @ApiParam({ name: "id", type: "string" })
  @ApiResponse({ status: 200, description: "Onboarding completed" })
  async completeOnboarding(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CompleteOnboardingDto
  ) {
    return this.participantsService.completeOnboarding(id, dto);
  }

  @Patch(":id/programme-status")
  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
  updateProgrammeStatus(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateParticipantProgrammeDto, @CurrentUser() actor: { id: string }) {
    return this.participantsService.updateProgrammeStatus(id, dto, actor.id);
  }

  @Patch(":id/matching-consent")
  @Roles(Role.PARTICIPANT)
  @ApiOperation({ summary: "Retired profile visibility preference", deprecated: true })
  @ApiResponse({ status: 410, description: "Participant profile visibility is required within the cohort" })
  updateMatchingConsent(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateMatchingConsentDto) {
    return this.participantsService.updateMatchingConsent(id, dto.consent);
  }

  @Patch(":id/matching-profile")
  @Roles(Role.PARTICIPANT)
  @ApiOperation({ summary: "Edit your matching profile" })
  updateMatchingProfile(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateParticipantMatchingProfileDto) {
    return this.participantsService.updateMatchingProfile(id, dto);
  }

  @Patch(":id/cross-country-preference")
  @Roles(Role.PARTICIPANT)
  @ApiOperation({ summary: "Update your cross-country team preference" })
  updateCrossCountryPreference(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateCrossCountryPreferenceDto) {
    return this.participantsService.updateCrossCountryPreference(id, dto.crossCountryWilling);
  }

  @Get(":id/preferences")
  @ApiOperation({ summary: "Get participant preferences" })
  @ApiParam({ name: "id", type: "string" })
  async getPreferences(@Param("id", ParseUUIDPipe) id: string) {
    return this.participantsService.getPreferences(id);
  }

  @Put(":id/preferences")
  @ApiOperation({ summary: "Save participant preferences" })
  @ApiParam({ name: "id", type: "string" })
  async savePreferences(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: OnboardingPreferencesDto
  ) {
    return this.participantsService.savePreferences(id, dto);
  }

  @Put(":id/brief-rankings")
  @ApiOperation({ summary: "Update brief rankings" })
  @ApiParam({ name: "id", type: "string" })
  async updateBriefRankings(
    @Param("id", ParseUUIDPipe) id: string,
    @Body("briefRankings") briefRankings: string[]
  ) {
    return this.participantsService.updateBriefRankings(id, briefRankings);
  }

  // ============ Password Endpoints ============

  @Post(":id/password-changed")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Mark password as changed" })
  @ApiParam({ name: "id", type: "string" })
  async markPasswordChanged(@Param("id", ParseUUIDPipe) id: string) {
    return this.participantsService.markPasswordChanged(id);
  }

  // ============ Team Formation Endpoints ============

  @Get("cohort/:cohortId/ready")
  @ApiOperation({ summary: "Get participants ready for team formation" })
  @ApiParam({ name: "cohortId", type: "string" })
  async findReadyForTeamFormation(
    @Param("cohortId", ParseUUIDPipe) cohortId: string
  ) {
    return this.participantsService.findReadyForTeamFormation(cohortId);
  }

  @Get("cohort/:cohortId/country/:country")
  @ApiOperation({ summary: "Get participants by country" })
  @ApiParam({ name: "cohortId", type: "string" })
  @ApiParam({ name: "country", type: "string" })
  async findByCountry(
    @Param("cohortId", ParseUUIDPipe) cohortId: string,
    @Param("country") country: string
  ) {
    return this.participantsService.findByCountry(cohortId, country);
  }
}
