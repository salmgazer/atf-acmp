import { Transform, Type } from "class-transformer";
import { IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from "class-validator";
import { StageExtensionStatus } from "@/database/entities/stage-extension-request.entity";

export class RequestStageExtensionDto {
  @IsUUID() stageId: string;
  @IsInt() @Min(1) @Max(3650) requestedDays: number;
  @Transform(({ value }) => typeof value === "string" ? value.trim() : value)
  @IsString() @MinLength(1) @MaxLength(2000) reason: string;
}
export class ReviewStageExtensionDto {
  @IsIn([StageExtensionStatus.APPROVED, StageExtensionStatus.DECLINED]) decision: StageExtensionStatus.APPROVED | StageExtensionStatus.DECLINED;
  @IsOptional() @IsInt() @Min(1) @Max(3650) approvedDays?: number;
  @IsOptional() @Transform(({ value }) => typeof value === "string" ? value.trim() : value)
  @IsString() @MaxLength(2000) notes?: string;
}
export class StageExtensionQueryDto {
  @IsOptional() @IsUUID() cohortId?: string;
  @IsOptional() @IsUUID() teamId?: string;
  @IsOptional() @IsUUID() stageId?: string;
  @IsOptional() @IsEnum(StageExtensionStatus) status?: StageExtensionStatus;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
}
