import { IsInt as QueryIsInt, Min as QueryMin, Max as QueryMax } from "class-validator";
import { StrictBoolean } from "@/common/decorators/query-value.decorator";
import { TEAM_PROGRAMME_STAGES, TEAM_STAGE_STATES, type TeamProgrammeStage, type TeamProgrammeProgress, TeamBriefPreference } from "@acmp/shared";
import { cleanTeamName } from "@/common/services/team-names";
import {
  IsIn,
  IsString,
  IsOptional,
  IsUUID,
  IsEnum,
  IsArray,
  IsNumber,
  IsBoolean,
  MinLength,
  MaxLength,
  Length,
} from "class-validator";
import { Transform, Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  Team,
  TeamStatus,
  TeamRole,
  TeamMember,
  TeamInvitation,
  InvitationStatus,
  TeamMemberRemovalRequest,
  RemovalRequestStatus,
} from "@/database/entities/team.entity";

// ============ Query DTOs ============

export class RejectAssignedBriefDto {
  @IsUUID() briefId: string;
  @Transform(({ value }) => typeof value === "string" ? value.trim() : value)
  @IsString() @MinLength(10) @MaxLength(2000) reason: string;
}

export class UpdateTeamRecruitmentDto {
  @Transform(({ obj, key }) => obj[key])
  @IsBoolean() recruitmentOpen: boolean;
}

export class TeamQueryDto {
  @IsOptional() @IsBoolean() @StrictBoolean() includeProgramme?: boolean;
  @IsOptional() @IsIn(TEAM_PROGRAMME_STAGES.map(s => s.key)) programmeStage?: TeamProgrammeStage;
  @IsOptional() @IsIn(Object.keys(TEAM_STAGE_STATES)) stageState?: TeamProgrammeProgress['state'];
  @IsOptional() @IsIn(['published', 'unpublished']) publication?: 'published' | 'unpublished';
  @IsOptional() @IsString() group?: string;
  @IsOptional() @IsBoolean() @StrictBoolean() ungrouped?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @QueryIsInt()
  @QueryMin(1)
  @QueryMax(1000000)
  page?: number = 1;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @QueryIsInt()
  @QueryMin(1)
  @QueryMax(500)
  limit?: number = 20;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  cohortId?: string;

  @ApiPropertyOptional({ enum: TeamStatus })
  @IsOptional()
  @IsEnum(TeamStatus)
  status?: TeamStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  briefId?: string;

  @ApiPropertyOptional({ description: "Filter by organization (teams assigned to any of the org's briefs)" })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  @StrictBoolean()
  hasbrief?: boolean;
}

export class PaginatedTeamsDto {
  @ApiProperty({ type: [Object] })
  data: (Team & { programme?: TeamProgrammeProgress })[];

  stageCounts?: Partial<Record<TeamProgrammeStage, number>>;

  @ApiProperty()
  total: number;

  @ApiProperty()
  @QueryIsInt()
  @QueryMin(1)
  @QueryMax(1000000)
  page: number;

  @ApiProperty()
  @QueryIsInt()
  @QueryMin(1)
  @QueryMax(500)
  limit: number;

  @ApiProperty()
  totalPages: number;
}

// ============ Create/Update DTOs ============

export class CreateTeamDto {
  @ApiProperty()
  @Transform(({ value }) => cleanTeamName(value))
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty()
  @IsUUID()
  cohortId: string;

  @ApiProperty({ description: "Participant ID of the creator (becomes team lead)" })
  @IsUUID()
  creatorId: string;
}

export class UpdateTeamDto {
  @ApiPropertyOptional()
  @Transform(({ value }) => cleanTeamName(value))
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ description: "GitHub repository URL for the team" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  githubRepoUrl?: string;
}

export class RegisterTeamDto {
  @IsString() @MinLength(1) @MaxLength(255) competitionCountry: string;
}

export class UpdateTeamBriefPreferenceDto {
  @ApiProperty({ enum: TeamBriefPreference })
  @IsEnum(TeamBriefPreference)
  briefPreference: TeamBriefPreference;
}

export class AssignBriefDto {
  @ApiProperty()
  @IsUUID()
  briefId: string;
}

export class DisqualifyTeamDto {
  @ApiProperty()
  @IsString()
  reason: string;

  @ApiProperty({ description: "ID or identifier of who disqualified the team" })
  @IsString()
  disqualifiedBy: string;
}

// ============ Member DTOs ============

export class AddMemberDto {
  @ApiProperty()
  @IsUUID()
  participantId: string;

  @ApiPropertyOptional({ enum: TeamRole })
  @IsOptional()
  @IsEnum(TeamRole)
  role?: TeamRole = TeamRole.MEMBER;
}

export class UpdateMemberRoleDto {
  @ApiProperty({ enum: TeamRole })
  @IsEnum(TeamRole)
  role: TeamRole;
}

export class JoinByCodeDto {
  @ApiProperty({ description: "Team invite code" })
  @IsString()
  @Length(8, 8)
  inviteCode: string;

  @ApiProperty()
  @IsUUID()
  participantId: string;
}

// ============ Invitation DTOs ============

export class SendInvitationDto {
  @ApiProperty()
  @IsUUID()
  participantId: string;

  @ApiProperty({ description: "Participant ID of the inviter" })
  @IsUUID()
  invitedBy: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;
}

export class RespondInvitationDto {
  @ApiProperty({ enum: ["accept", "decline"] })
  @IsString()
  response: "accept" | "decline";
}

export class InvitationQueryDto {
  @ApiPropertyOptional({ enum: InvitationStatus })
  @IsOptional()
  @IsEnum(InvitationStatus)
  status?: InvitationStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  teamId?: string;
}

// ============ Search DTOs ============

export class SearchParticipantsDto {
  @IsOptional() @IsString() group?: string;
  @IsOptional() @IsBoolean() @StrictBoolean() ungrouped?: boolean;
  @ApiProperty()
  @IsString()
  query: string;

  @ApiProperty()
  @IsUUID()
  cohortId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @QueryIsInt()
  @QueryMin(1)
  @QueryMax(500)
  limit?: number = 10;
}

// ============ Statistics DTOs ============

export class TeamStatisticsDto {
  @ApiProperty()
  total: number;

  @ApiProperty()
  forming: number;

  @ApiProperty()
  active: number;

  @ApiProperty()
  submitted: number;

  @ApiProperty()
  evaluated: number;

  @ApiProperty()
  disqualified: number;

  @ApiProperty()
  withBrief: number;

  @ApiProperty()
  withoutBrief: number;

  @ApiProperty()
  averageMembers: number;
}

// ============ Response DTOs ============

export class TeamWithMembersDto extends Team {
  @ApiProperty({ type: [Object] })
  declare members: TeamMember[];

  // Note: memberCount is inherited as a getter from Team
}

export class InvitationWithDetailsDto extends TeamInvitation {
  @ApiProperty()
  declare team: Team;

  @ApiProperty()
  declare participant: any; // Participant

  @ApiProperty()
  declare inviter: any; // Participant
}

// ============ Member Removal DTOs ============

export class RequestMemberRemovalDto {
  @ApiProperty({ description: "Participant ID of the member to remove" })
  @IsUUID()
  participantId: string;

  @ApiProperty({ description: "Participant ID of the requester (team lead/co-lead)" })
  @IsUUID()
  requestedBy: string;

  @ApiProperty({ description: "Required reason for removal request", minLength: 1, maxLength: 500 })
  @Transform(({ value }) => typeof value === "string" ? value.trim() : value)
  @IsString()
  @MinLength(1, { message: "A reason for removing this member is required" })
  @MaxLength(500)
  reason: string;
}

export class ResolveRemovalRequestDto {
  @ApiProperty({ description: "ID of the staff user resolving the request" })
  @IsUUID()
  resolvedBy: string;

  @ApiPropertyOptional({ description: "Notes about the resolution" })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class RemovalRequestQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  cohortId?: string;

  @ApiPropertyOptional({ enum: RemovalRequestStatus })
  @IsOptional()
  @IsEnum(RemovalRequestStatus)
  status?: RemovalRequestStatus;
}
