"use client";
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FormationReport, FormationReportFilters } from '@acmp/shared';
import { api } from '../client';

export const formationReportKeys = { all: ['team-formation', 'report'] as const };
function query(filters: FormationReportFilters) {
  return new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => [key, String(value)])).toString();
}
export function useFormationReport(cohortId: string, filters: FormationReportFilters = {}, enabled = true) {
  return useQuery({ queryKey: [...formationReportKeys.all, cohortId, filters], enabled: !!cohortId && enabled,
    queryFn: async () => {
      const result = await api.get<FormationReport>(`/admin/cohorts/${cohortId}/matching/formation/report?${query(filters)}`);
      if (!result?.summary || !Array.isArray(result.reasons) || !Array.isArray(result.data)) throw new Error('The participant report response is invalid. Please retry.');
      return result;
    }, staleTime: 15000 });
}
export async function downloadFormationReport(cohortId: string, filters: FormationReportFilters, format: 'participants' | 'leads') {
  const result = await api.get<{ csv: string; total: number }>(`/admin/cohorts/${cohortId}/matching/formation/report/export?${query(filters)}&format=${format}`);
  const url = URL.createObjectURL(new Blob([result.csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a'); link.href = url; link.download = `team-formation-${format}-${filters.reason || 'all-reasons'}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  return result.total;
}

export function usePendingRequestReleasePreview(cohortId: string, minWaitingDays: number | null, enabled: boolean) {
  return useQuery({
    queryKey: [...formationReportKeys.all, cohortId, 'pending-release', minWaitingDays],
    queryFn: () => api.get<{ eligible: number }>(`/admin/cohorts/${cohortId}/matching/formation/report/pending-release?minWaitingDays=${minWaitingDays}`),
    enabled: enabled && minWaitingDays !== null,
  });
}

export function useReleasePendingRequests(cohortId: string) {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (minWaitingDays: number) => api.post<{ released: number }>(`/admin/cohorts/${cohortId}/matching/formation/report/pending-release`, { minWaitingDays }),
    onSuccess: async () => {
      await Promise.all([['team-formation'], ['teams']].map(queryKey => cache.invalidateQueries({ queryKey })));
    },
  });
}
