import { IsInt as QueryIsInt, Min as QueryMin, Max as QueryMax } from "class-validator";
import { StrictBoolean } from "@/common/decorators/query-value.decorator";
import {
  IsString,
  IsUUID,
  IsOptional,
  IsNumber,
  IsBoolean,
  IsArray,
  IsEnum,
  IsIn,
  ArrayNotEmpty,
  ArrayMaxSize,
  ArrayUnique,
  IsDateString,
  ValidateNested,
  Min,
  Max,
  MaxLength,
} from "class-validator";
import { Type } from "class-transformer";
import { EvaluationJobStatus } from "@/database/entities/evaluation.entity";

// ============ Trigger DTOs ============

export class EvaluationStageScopeDto {
  @IsUUID()
  cohortId: string;

  @IsUUID()
  stageId: string;
}

export class TriggerEvaluationDto extends EvaluationStageScopeDto {
  @IsOptional() @IsBoolean() activate?: boolean;

  @IsOptional()
  @IsArray()
  @IsUUID("4", { each: true })
  teamIds?: string[]; // Optional: specific teams to evaluate
}

export class TriggerSingleEvaluationDto {
  @IsUUID()
  teamId: string;

  @IsUUID()
  stageId: string;
}

export class RequeueEvaluationJobsDto {
  @IsUUID() cohortId: string;
  @IsUUID() stageId: string;
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn([EvaluationJobStatus.FAILED, EvaluationJobStatus.CANCELLED], { each: true })
  statuses?: EvaluationJobStatus[];
}

// ============ Human Scoring DTOs ============

export class HumanScoreItemDto {
  @IsString()
  criterionId: string;

  @IsString()
  criterionName: string;

  @IsNumber()
  @Min(0)
  score: number;

  @IsNumber()
  maxScore: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}

export class SubmitHumanScoreDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HumanScoreItemDto)
  scores: HumanScoreItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  feedback?: string;
}

// ============ Query DTOs ============

export class EvaluationQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @IsUUID()
  cohortId?: string;

  @IsOptional()
  @IsUUID()
  stageId?: string;

  @IsOptional()
  @IsUUID()
  teamId?: string;

  @IsOptional()
  @IsBoolean()
  @StrictBoolean()
  needsHumanReview?: boolean;

  @IsOptional()
  @IsBoolean()
  @StrictBoolean()
  isPublished?: boolean;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @QueryIsInt()
  @QueryMin(1)
  @QueryMax(1000000)
  page?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @QueryIsInt()
  @QueryMin(1)
  @QueryMax(500)
  limit?: number;
}

export class JobQueryDto {
  @IsOptional()
  @IsBoolean()
  @StrictBoolean()
  latestOnly?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @IsUUID()
  cohortId?: string;

  @IsOptional()
  @IsUUID()
  stageId?: string;

  @IsOptional()
  @IsEnum(EvaluationJobStatus)
  status?: EvaluationJobStatus;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @QueryIsInt()
  @QueryMin(1)
  @QueryMax(1000000)
  page?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  @QueryIsInt()
  @QueryMin(1)
  @QueryMax(500)
  limit?: number;
}

// ============ Configuration DTOs ============

export class UpdateAIWeightDto {
  @IsNumber()
  @Min(0)
  @Max(1)
  aiWeight: number;
}

export class PublishEvaluationsDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @ArrayMaxSize(500)
  @IsUUID("4", { each: true })
  evaluationIds: string[];
}

// ============ Response Types ============

export interface QueueStatusResponse {
  scopes: Array<{ cohortId: string; stageId: string; stageName: string; stageNumber: number; paused: boolean; waiting: number; active: number; completed: number; failed: number }>;
  activeScope: { cohortId: string; stageId: string; stageName: string; stageNumber: number } | null;
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  paused: boolean;
}

export interface EvaluationStatsResponse {
  totalTeams: number;
  evaluated: number;
  pending: number;
  failed: number;
  averageScore: number;
  averageProcessingTime: number;
}

export class EvaluationSpendQueryDto {
  @IsOptional() @IsUUID() cohortId?: string;
  @IsOptional() @IsUUID() stageId?: string;
}

export class EvaluationSpendBreakdownDto {
  @IsUUID() cohortId: string;
  @IsOptional() @IsUUID() stageId?: string;
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @IsOptional() @IsIn(["started", "received", "failed"]) status?: string;
  @IsOptional() @Type(() => Number) @QueryIsInt() @QueryMin(1) @QueryMax(1000000) page?: number;
  @IsOptional() @Type(() => Number) @QueryIsInt() @QueryMin(1) @QueryMax(100) limit?: number;
}
