/** Staff reports intentionally contain no provider credentials or submission contents. */
export interface ReportMetric { key: string; label: string; value: number | null; unit?: 'percent' | 'usd'; description: string }
export interface ReportPoint { label: string; value: number; secondary?: number }
export interface ReportColumn { key: string; label: string }
export type ReportCell = string | number | boolean | null;
export interface ReportRow { id: string; href: string; [key: string]: ReportCell }
export interface ReportTable { key: string; title: string; description: string; columns: ReportColumn[]; total: number; rows: ReportRow[] }
export interface ReportSection { key: string; title: string; description: string; metrics: ReportMetric[]; charts: Array<{ title: string; points: ReportPoint[] }>; tables: ReportTable[] }
export interface ProgrammeReport {
  generatedAt: string; cohort: { id: string; name: string }; filters: Record<string, string | undefined>;
  options: { countries: string[]; groups: string[]; verticals: Array<{ id: string; name: string }> };
  sections: ReportSection[]; definitions: Array<{ title: string; description: string }>;
  coverage: string[];
}
export interface ReportRows { generatedAt: string; table: Omit<ReportTable, 'rows'>; rows: ReportRow[]; page: number; limit: number; total: number }
