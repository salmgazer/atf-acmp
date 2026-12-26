import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';
import { RolesGuard } from '@/auth/guards/roles.guard';
import { Roles } from '@/common/decorators/roles.decorator';
import { Role } from '@/database/entities/user.entity';
import { ReportsService } from './reports.service';
import { ReportsQueryDto, ReportRowsQueryDto, ReportExportQueryDto } from './dto/reports.dto';

@ApiTags('Analytics & Reports') @ApiBearerAuth()
@Controller('admin/reports') @UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}
  @Get() summary(@Query() query: ReportsQueryDto) { return this.reports.summary(query); }
  @Get('rows') rows(@Query() query: ReportRowsQueryDto) { return this.reports.rows(query); }
  @Get('export') async export(@Query() query: ReportExportQueryDto, @Res() response: Response) {
    const file = await this.reports.export(query);
    response.setHeader('Content-Type', file.type);
    response.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    response.setHeader('Cache-Control', 'private, no-store');
    response.send(file.buffer);
  }
}
