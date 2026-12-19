import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';
import { RolesGuard } from '@/auth/guards/roles.guard';
import { Roles } from '@/common/decorators/roles.decorator';
import { Role } from '@/database/entities/user.entity';
import { Audit } from '@/common/decorators/audit.decorator';
import { AuditAction } from '@/database/entities/audit-log.entity';
import { FormationReportService } from './formation-report.service';
import { FormationReportExportDto, FormationReportQueryDto, PreviewPendingReleaseDto, ReleasePendingRequestsDto } from './dto/formation-report.dto';

@Controller('admin/cohorts/:cohortId/matching/formation/report')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
export class FormationReportController {
  constructor(private readonly reports: FormationReportService) {}
  @Get() @Header('Cache-Control', 'no-store')
  report(@Param('cohortId', ParseUUIDPipe) cohortId: string, @Query() query: FormationReportQueryDto) { return this.reports.report(cohortId, query); }
  @Get('export') @Header('Cache-Control', 'no-store')
  export(@Param('cohortId', ParseUUIDPipe) cohortId: string, @Query() query: FormationReportExportDto) { return this.reports.export(cohortId, query, query.format); }

  @Get('pending-release')
  @Header('Cache-Control', 'no-store')
  previewPendingRelease(@Param('cohortId', ParseUUIDPipe) cohortId: string, @Query() query: PreviewPendingReleaseDto) {
    return this.reports.previewPendingRelease(cohortId, query.minWaitingDays);
  }

  @Post('pending-release')
  @HttpCode(200)
  @Audit({ action: AuditAction.UPDATE, entityType: 'Cohort', getEntityId: (_result, [params]) => params.cohortId,
    getDescription: result => `Released ${result.released} pending team requests (${result.minWaitingDays}+ days)` })
  releasePendingRequests(@Param('cohortId', ParseUUIDPipe) cohortId: string, @Body() body: ReleasePendingRequestsDto) {
    return this.reports.releasePendingRequests(cohortId, body.minWaitingDays);
  }
}
