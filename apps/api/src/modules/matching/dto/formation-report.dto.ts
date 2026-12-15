import { Type, Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { StrictBoolean } from '@/common/decorators/query-value.decorator';
import { FORMATION_REPORT_REASONS, FormationReportReason, FormationReportScope } from '@acmp/shared';

export class FormationReportQueryDto {
  @IsIn(['ready', 'all']) scope: FormationReportScope = 'ready';
  @IsOptional() @IsIn(Object.keys(FORMATION_REPORT_REASONS)) reason?: FormationReportReason;
  @IsOptional() @IsString() @MaxLength(255) country?: string;
  @IsOptional() @IsString() @MaxLength(100) group?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.trim() : value) @IsString() @MaxLength(200) search?: string;
  @IsOptional() @IsBoolean() @StrictBoolean() previewUnassigned?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(36500) minWaitingDays?: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(1000000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
}
export class FormationReportExportDto extends FormationReportQueryDto {
  @IsIn(['participants', 'leads']) format: 'participants' | 'leads' = 'participants';
}

export class ReleasePendingRequestsDto {
  @IsInt() @Min(0) @Max(36500) minWaitingDays: number;
}

export class PreviewPendingReleaseDto {
  @Type(() => Number) @IsInt() @Min(0) @Max(36500) minWaitingDays: number;
}
