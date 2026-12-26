import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { TEAM_PROGRAMME_STAGES } from '@acmp/shared';

export class ReportsQueryDto {
  @IsUUID() cohortId: string;
  @IsOptional() @IsString() @MaxLength(100) country?: string;
  @IsOptional() @IsUUID() verticalId?: string;
  @IsOptional() @IsIn(TEAM_PROGRAMME_STAGES.map(s => s.key)) programmeStage?: string;
  @IsOptional() @IsString() @MaxLength(100) group?: string;
  @IsOptional() @IsDateString({ strict: true }) startDate?: string;
  @IsOptional() @IsDateString({ strict: true }) endDate?: string;
}
export class ReportRowsQueryDto extends ReportsQueryDto {
  @IsString() @MaxLength(80) report: string;
  @IsOptional() @IsString() @MaxLength(150) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000000) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
}
export class ReportExportQueryDto extends ReportsQueryDto {
  @IsOptional() @IsString() @MaxLength(80) report?: string;
  @IsIn(['csv', 'pdf']) format: 'csv' | 'pdf';
  @IsOptional() @IsString() @MaxLength(150) search?: string;
}
