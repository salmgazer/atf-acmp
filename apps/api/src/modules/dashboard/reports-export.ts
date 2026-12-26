import PDFDocument from 'pdfkit';
import { ProgrammeReport, ReportTable } from '@acmp/shared';

/** RFC4180 + Excel formula neutralization, including untrusted organization and participant names. */
export function csvCell(value: unknown): string {
  let text = value == null ? '' : typeof value === 'boolean' ? value ? 'Yes' : 'No' : String(value);
  if (/^\s*[=+@-]/.test(text) || /^[\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
export function reportCsv(report: ProgrammeReport, table?: ReportTable): string {
  const filters = Object.entries(report.filters).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('; ') || 'All records';
  const rows: unknown[][] = table ? [
    [...table.columns.map(c => c.label), 'Record link', 'Snapshot UTC', 'Cohort', 'Filters'],
    ...table.rows.map(row => [...table.columns.map(c => row[c.key]), row.href, report.generatedAt, report.cohort.name, filters]),
  ] : [
    ['Section', 'Metric / breakdown', 'Category', 'Value', 'Unit / definition', 'Snapshot UTC', 'Cohort', 'Filters'],
    ...report.sections.flatMap(section => [
      ...section.metrics.map(m => [section.title, m.label, '', m.value, `${m.unit || 'count'}: ${m.description}`, report.generatedAt, report.cohort.name, filters]),
      ...section.charts.flatMap(c => c.points.map(p => [section.title, c.title, p.label, p.value, '', report.generatedAt, report.cohort.name, filters])),
    ]),
  ];
  return '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
}
export async function reportPdf(report: ProgrammeReport): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 44, bufferPages: true, info: { Title: `${report.cohort.name} — Programme report`, Author: 'TaskPaddyHQ for African Technology Forum' } });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => { doc.on('data', (chunk: Buffer) => chunks.push(chunk)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  const width = doc.page.width - 88;
  const ensure = (height: number) => { if (doc.y + height > doc.page.height - 65) doc.addPage(); };
  const paragraph = (text: string, size = 10, color = '#475569') => { doc.font('Helvetica').fontSize(size); ensure(doc.heightOfString(text, { width }) + 9); doc.fillColor(color).text(text, { width }).moveDown(0.6); };
  doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(12).text('AFRICAN TECHNOLOGY FORUM');
  doc.moveDown().fontSize(27).text('Programme report');
  paragraph(report.cohort.name, 15, '#0f172a');
  paragraph(`Snapshot: ${report.generatedAt.replace('T', ' ').slice(0, 19)} UTC`);
  paragraph('Prepared in the Build platform • TaskPaddyHQ | taskpaddyhq.com');
  const filters = Object.entries(report.filters).filter(([, v]) => !!v).map(([key, value]) => {
    const display = key === 'verticalId' ? report.options.verticals.find(v => v.id === value)?.name || value : value;
    return `${key}: ${display}`;
  });
  paragraph(filters.length ? filters.join(' · ') : 'Scope: all records in this cohort');
  paragraph('Current totals describe today’s records. The activity period filters dated events only. Unknown values are shown as “Not recorded”.');
  for (const section of report.sections) {
    ensure(110); doc.moveDown(0.4).font('Helvetica-Bold').fontSize(17).fillColor('#0f172a').text(section.title);
    paragraph(section.description);
    for (const m of section.metrics) {
      const value = m.value == null ? 'Not recorded' : m.unit === 'usd' ? `USD ${m.value.toFixed(4)} (estimated)` : `${m.value.toLocaleString('en-US')}${m.unit === 'percent' ? '%' : ''}`;
      ensure(40); doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a').text(`${m.label}: ${value}`);
      paragraph(m.description, 9);
    }
    for (const chart of section.charts) {
      ensure(55); doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a').text(chart.title);
      for (const point of chart.points.slice(0, 12)) paragraph(`${point.label}: ${point.value.toLocaleString('en-US', { maximumFractionDigits: 4 })}`, 9);
      if (chart.points.length > 12) paragraph(`${chart.points.length - 12} additional categories available in the full CSV report.`, 9);
    }
  }
  ensure(100); doc.font('Helvetica-Bold').fontSize(17).fillColor('#0f172a').text('Definitions & data coverage');
  for (const d of report.definitions) paragraph(`${d.title}. ${d.description}`);
  for (const note of report.coverage) paragraph(note);
  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i++) { doc.switchToPage(i); doc.font('Helvetica').fontSize(8).fillColor('#64748b').text(`TaskPaddyHQ · Build platform reporting     |     ${i + 1} / ${pages.count}`, 44, doc.page.height - 38, { lineBreak: false }); }
  doc.end(); return result;
}
