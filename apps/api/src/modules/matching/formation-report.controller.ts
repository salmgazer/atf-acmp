import { Controller, Get, Header, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';
import { RolesGuard } from '@/auth/guards/roles.guard';
import { Roles } from '@/common/decorators/roles.decorator';
import { Role } from '@/database/entities/user.entity';
import { FormationReportService } from './formation-report.service';
import { FormationReportExportDto, FormationReportQueryDto } from './dto/formation-report.dto';

@Controller('admin/cohorts/:cohortId/matching/formation/report')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
export class FormationReportController {
  constructor(private readonly reports: FormationReportService) {}
  @Get() @Header('Cache-Control', 'no-store')
  report(@Param('cohortId', ParseUUIDPipe) cohortId: string, @Query() query: FormationReportQueryDto) { return this.reports.report(cohortId, query); }
  @Get('export') @Header('Cache-Control', 'no-store')
  export(@Param('cohortId', ParseUUIDPipe) cohortId: string, @Query() query: FormationReportExportDto) { return this.reports.export(cohortId, query, query.format); }
}
