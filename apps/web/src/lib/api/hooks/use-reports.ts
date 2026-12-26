import { useQuery } from '@tanstack/react-query';
import { ProgrammeReport, ReportRows } from '@acmp/shared';
import { api, apiClient } from '../client';
export interface ReportFilters { cohortId: string; country?: string; verticalId?: string; programmeStage?: string; group?: string; startDate?: string; endDate?: string }
export function reportQuery(filters: ReportFilters, extra: Record<string, string | number | undefined> = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, ...extra })) if (value !== undefined && value !== '') params.set(key, String(value));
  return params.toString();
}
export function useProgrammeReport(filters: ReportFilters) {
  return useQuery({ queryKey: ['programme-reports', filters], queryFn: () => api.get<ProgrammeReport>(`/admin/reports?${reportQuery(filters)}`), enabled: !!filters.cohortId, staleTime: 15000, refetchInterval: 60000 });
}
export function useReportRows(filters: ReportFilters, report: string, search: string, page: number, limit: number) {
  return useQuery({ queryKey: ['programme-report-rows', filters, report, search, page, limit], queryFn: () => api.get<ReportRows>(`/admin/reports/rows?${reportQuery(filters, { report, search, page, limit })}`), enabled: !!filters.cohortId && !!report, staleTime: 15000, refetchInterval: 60000 });
}
export async function downloadReport(filters: ReportFilters, format: 'csv' | 'pdf', report?: string, search?: string) {
  const result = await apiClient.get(`/admin/reports/export?${reportQuery(filters, { format, report, search })}`, { responseType: 'blob' });
  const url = URL.createObjectURL(result.data), link = document.createElement('a');
  link.href = url; link.download = `ATF-${report || 'programme-summary'}-${new Date().toISOString().slice(0, 10)}.${format}`;
  document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
