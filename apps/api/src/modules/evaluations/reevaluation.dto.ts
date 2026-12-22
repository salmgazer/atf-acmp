import { Transform, Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min } from "class-validator";
export class RequestReevaluationDto {
  @IsUUID() stageId: string;
  @Transform(({ value }) => typeof value === "string" ? value.trim() : value) @IsString() @Length(10, 2000) reason: string;
}
export class ReviewReevaluationDto {
  @IsIn(["re_enqueue", "human_review", "decline", "complete"]) action: "re_enqueue" | "human_review" | "decline" | "complete";
  @IsOptional() @IsString() @Length(0, 2000) notes?: string;
}
export class ReevaluationQueryDto {
  @IsOptional() @IsUUID() cohortId?: string;
  @IsOptional() @IsUUID() teamId?: string;
  @IsOptional() @IsUUID() stageId?: string;
  @IsOptional() @IsIn(["pending", "re_enqueued", "human_review", "completed", "declined"]) status?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
}
