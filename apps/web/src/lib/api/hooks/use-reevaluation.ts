"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@/lib/stores/auth-store";
import { api } from "../client";
import { toast } from "sonner";
export type ReviewRequest = { id: string; teamId: string; stageId: string; reason: string; status: string; createdAt: string; reviewedAt?: string; notes?: string; submissionVersion: number; jobId?: string; evaluationId?: string;
  team: { id: string; name: string }; stage: { id: string; name: string; number: number }; requester: { id: string; name: string }; reviewer?: { name: string } };
export type RequestFilters = { cohortId?: string; teamId?: string; stageId?: string; status?: string; page?: number; limit?: number };
export function useReevaluationRequests(filters: RequestFilters, admin = false, enabled = true) {
  const role = useAuthStore(s => s.user?.role);
  return useQuery({ queryKey: ['reevaluation-requests', admin, filters], queryFn: () => api.get<{ data: ReviewRequest[]; total: number; totalPages: number }>(admin ? '/admin/evaluation-requests' : '/evaluations/requests', { params: filters }),
    enabled: enabled && (!admin || role === 'super_admin' || role === 'program_manager'), refetchInterval: 15000 });
}
export function useReevaluationAction(admin = false) {
  const client = useQueryClient();
  return useMutation({ mutationFn: (data: { stageId: string; reason: string } | { id: string; action: string; notes?: string }) =>
    'id' in data ? api.post<{ evaluationId?: string }>(`/admin/evaluation-requests/${data.id}/review`, { action: data.action, notes: data.notes }) : api.post<{ evaluationId?: string }>('/evaluations/requests', data),
    onSuccess: () => { void client.invalidateQueries({ queryKey: ['reevaluation-requests'] }); void client.invalidateQueries({ queryKey: ['evaluations'] }); toast.success(admin ? 'Review action saved' : 'Request sent to ATF'); },
    onError: (error: Error) => toast.error(error.message || 'Could not save request') });
}
