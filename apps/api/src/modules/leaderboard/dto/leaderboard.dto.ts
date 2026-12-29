import { StrictBoolean } from "@/common/decorators/query-value.decorator";
import { IsInt as QueryIsInt, Min as QueryMin, Max as QueryMax } from "class-validator";
import { IsUUID, IsOptional, IsBoolean, IsInt, Min, Max, IsString, MaxLength, IsArray } from "class-validator";
import { Type } from "class-transformer";

export class LeaderboardQueryDto {
  @IsUUID()
  cohortId: string;

  @IsOptional()
  @IsUUID()
  stageId?: string;

  @IsOptional()
  @IsUUID()
  verticalId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 50;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @QueryIsInt()
  @QueryMin(0)
  @QueryMax(1000000)
  offset?: number = 0;
}

export type { LeaderboardEntry, LeaderboardResponse } from "@acmp/shared";

export class UpdateLeaderboardConfigDto {
  @IsOptional()
  @IsBoolean()
  @StrictBoolean()
  isPublic?: boolean;

  @IsOptional()
  @IsBoolean()
  @StrictBoolean()
  showScores?: boolean;

  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  contributingStageIds?: string[];
}

export interface LeaderboardExportEntry {
  rank: string | number;
  teamName: string;
  vertical: string;
  country: string;
  memberCount: number;
  finalScore: string | number;
  [key: string]: string | number;
}
