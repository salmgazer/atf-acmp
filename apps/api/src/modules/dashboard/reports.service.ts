import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ProgrammeReport, ReportRows, ReportTable } from '@acmp/shared';
import { ReportsQueryDto, ReportRowsQueryDto, ReportExportQueryDto } from './dto/reports.dto';
import { loadReportData } from './report-data';
import { buildProgrammeReport } from './report-builder';
import { reportCsv, reportPdf } from './reports-export';

@Injectable()
export class ReportsService {
  // Short-lived, bounded snapshots keep drilldowns/exports aligned and avoid repeating cohort scans on every table page.
  private readonly cache = new Map<string, { expires: number; report: Promise<ProgrammeReport> }>();
  constructor(private readonly db: DataSource) {}

  async snapshot(query: ReportsQueryDto): Promise<ProgrammeReport> {
    if (query.startDate && query.endDate && Date.parse(query.startDate) > Date.parse(query.endDate)) throw new BadRequestException('Start date must not be after end date');
    const q: ReportsQueryDto = { cohortId: query.cohortId, country: query.country, verticalId: query.verticalId, programmeStage: query.programmeStage, group: query.group, startDate: query.startDate, endDate: query.endDate };
    const key = JSON.stringify(q), existing = this.cache.get(key);
    if (existing && existing.expires > Date.now()) return existing.report;
    for (const [id, entry] of this.cache) if (entry.expires <= Date.now()) this.cache.delete(id);
    if (this.cache.size >= 4) this.cache.delete(this.cache.keys().next().value!);
    const report = this.db.transaction('REPEATABLE READ', async manager => {
      await manager.query('SET TRANSACTION READ ONLY');
      const data = await loadReportData(manager, q.cohortId);
      if (q.verticalId && !data.verticals.some(v => v.id === q.verticalId)) throw new BadRequestException('The selected vertical does not belong to this cohort');
      return buildProgrammeReport(data, q);
    });
    this.cache.set(key, { expires: Date.now() + 15000, report });
    try { return await report; } catch (error) { if (this.cache.get(key)?.report === report) this.cache.delete(key); throw error; }
  }
  async summary(query: ReportsQueryDto) {
    const report = await this.snapshot(query);
    return { ...report, sections: report.sections.map(s => ({ ...s, tables: s.tables.map(t => ({ ...t, rows: t.rows.slice(0, 5) })) })) };
  }
  private findTable(report: ProgrammeReport, key: string, search?: string): ReportTable {
    const table = report.sections.flatMap(s => s.tables).find(t => t.key === key);
    if (!table) throw new NotFoundException('Report not found');
    const term = search?.trim().toLocaleLowerCase();
    const rows = term ? table.rows.filter(row => table.columns.some(c => String(row[c.key] ?? '').toLocaleLowerCase().includes(term))) : table.rows;
    return { ...table, rows, total: rows.length };
  }
  async rows(query: ReportRowsQueryDto): Promise<ReportRows> {
    const report = await this.snapshot(query), { rows, ...table } = this.findTable(report, query.report, query.search);
    const page = query.page ?? 1, limit = query.limit ?? 25;
    return { generatedAt: report.generatedAt, table, rows: rows.slice((page - 1) * limit, page * limit), page, limit, total: rows.length };
  }
  async export(query: ReportExportQueryDto) {
    const report = await this.snapshot(query);
    if (query.format === 'pdf') return { buffer: await reportPdf(report), type: 'application/pdf', filename: 'programme-summary.pdf' };
    const table = query.report ? this.findTable(report, query.report, query.search) : undefined;
    return { buffer: Buffer.from(reportCsv(report, table), 'utf8'), type: 'text/csv; charset=utf-8', filename: `${table?.key || 'programme-summary'}.csv` };
  }
}
