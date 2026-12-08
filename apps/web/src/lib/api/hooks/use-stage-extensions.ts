"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuthStore } from "@/lib/stores/auth-store";
import { api } from "../client";

export type ExtensionStatus = "pending" | "approved" | "declined";
type Person = { id: string; firstName?: string; lastName?: string; email?: string };
export interface StageExtensionRequest {
  id: string; teamId: string; stageId: string; timingId: string; requestedBy: string;
  reason: string; requestedDays: number; approvedDays: number | null; status: ExtensionStatus;
  deadlineBefore: string; deadlineAfter: string | null; currentDeadline: string | null;
  notes: string | null; createdAt: string; resolvedAt: string | null; priorApprovals: number; priorDays: number;
  team: { id: string; name: string; cohortId: string } | null; stage: { id: string; name: string } | null;
  requester: Person | null; reviewer: Person | null;
}
export interface TeamStageExtensions {
  teamId: string; isLead: boolean; serverNow: string; requests: StageExtensionRequest[];
  stages: Array<{ stageId: string; timingId: string | null; deadline: string | null; canRequest: boolean }>;
}
export interface ExtensionFilters { cohortId?: string; teamId?: string; stageId?: string; status?: ExtensionStatus; page?: number; limit?: number }
const extensionKey = ["stage-extensions"] as const;
export function useTeamStageExtensions(enabled = true) {
  return useQuery({ queryKey: [...extensionKey, "my"], queryFn: () => api.get<TeamStageExtensions>("/team-workflow/extensions"), enabled, refetchInterval: 60000 });
}
export function useAdminStageExtensions(filters: ExtensionFilters) {
  const role = useAuthStore(state => state.user?.role);
  return useQuery({ queryKey: [...extensionKey, "admin", filters], queryFn: () => api.get<{ data: StageExtensionRequest[]; total: number; page: number; totalPages: number }>("/admin/stage-extensions", { params: filters }),
    enabled: role === "super_admin" || role === "program_manager", refetchInterval: 60000 });
}
function useExtensionInvalidation() {
  const client = useQueryClient();
  return () => { for (const queryKey of [extensionKey, ["team-workflow"], ["stages"], ["submissions"], ["teams"], ["notifications"]]) void client.invalidateQueries({ queryKey }); };
}
export function useRequestStageExtension() {
  const invalidate = useExtensionInvalidation();
  return useMutation({ mutationFn: (data: { stageId: string; reason: string; requestedDays: number }) => api.post<StageExtensionRequest>("/team-workflow/extensions", data),
    onSuccess: () => { invalidate(); toast.success("Extension request sent to ATF"); }, onError: (error: Error) => toast.error(error.message || "Could not send extension request") });
}
export function useReviewStageExtension() {
  const invalidate = useExtensionInvalidation();
  return useMutation({ mutationFn: ({ id, ...data }: { id: string; decision: "approved" | "declined"; approvedDays?: number; notes?: string }) => api.post<StageExtensionRequest>(`/admin/stage-extensions/${id}/review`, data),
    onSuccess: () => { invalidate(); toast.success("Extension decision saved"); }, onError: (error: Error) => toast.error(error.message || "Could not save extension decision") });
}
