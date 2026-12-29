"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { LeaderboardResponse } from "@acmp/shared";
import { api } from "@/lib/api/client";
import { toast } from "sonner";

// ============ Types ============

export interface LeaderboardQueryParams {
  cohortId: string;
  stageId?: string;
  search?: string;
  verticalId?: string;
  country?: string;
  limit?: number;
  offset?: number;
}

export type { LeaderboardEntry, LeaderboardResponse } from "@acmp/shared";
export interface LeaderboardConfig {
  isPublic: boolean;
  showScores: boolean;
  contributingStageIds: string[];
}

export interface TeamRank {
  country: string | null;
  finalScore: number | null;
  resultStatus: "ranked" | "awaiting_result" | "overall_pending";
  rank: number | null;
  totalTeams: number;
}

// ============ Query Keys ============

export const leaderboardKeys = {
  all: ["leaderboard"] as const,
  public: (params: LeaderboardQueryParams) => [...leaderboardKeys.all, "public", params] as const,
  admin: (params: LeaderboardQueryParams) => [...leaderboardKeys.all, "admin", params] as const,
  config: (cohortId: string) => [...leaderboardKeys.all, "config", cohortId] as const,
  teamRank: (cohortId: string, teamId: string, stageId?: string, scope?: {country?: string;verticalId?: string}) =>
    [...leaderboardKeys.all, "team", cohortId, teamId, stageId, scope] as const,
};

// ============ Utility ============

function buildQueryString(params: LeaderboardQueryParams): string {
  const searchParams = new URLSearchParams();
  searchParams.set("cohortId", params.cohortId);
  if (params.search) searchParams.set("search", params.search);
  if (params.stageId) searchParams.set("stageId", params.stageId);
  if (params.verticalId) searchParams.set("verticalId", params.verticalId);
  if (params.country) searchParams.set("country", params.country);
  if (params.limit) searchParams.set("limit", params.limit.toString());
  if (params.offset) searchParams.set("offset", params.offset.toString());
  return searchParams.toString();
}

// ============ Hooks ============

export function usePublicLeaderboard(params: LeaderboardQueryParams) {
  return useQuery({
    queryKey: leaderboardKeys.public(params),
    queryFn: () => api.get<LeaderboardResponse>(`/leaderboard?${buildQueryString(params)}`),
    enabled: !!params.cohortId,
    refetchInterval: 60000,
  });
}

export function useAdminLeaderboard(params: LeaderboardQueryParams) {
  return useQuery({
    queryKey: leaderboardKeys.admin(params),
    queryFn: () => api.get<LeaderboardResponse>(`/admin/leaderboard?${buildQueryString(params)}`),
    enabled: !!params.cohortId,
    refetchInterval: 60000,
  });
}

export function useLeaderboardConfig(cohortId: string) {
  return useQuery({
    queryKey: leaderboardKeys.config(cohortId),
    queryFn: () => api.get<LeaderboardConfig>(`/admin/leaderboard/config/${cohortId}`),
    enabled: !!cohortId,
  });
}

export function useTeamRank(cohortId: string, teamId: string, stageId?: string, scope: {country?: string;verticalId?: string} = {}) {
  return useQuery({
    queryKey: leaderboardKeys.teamRank(cohortId, teamId, stageId, scope),
    queryFn: () => api.get<TeamRank>(`/leaderboard/team/${teamId}?${buildQueryString({cohortId,stageId,...scope})}`),
    enabled: !!cohortId && !!teamId,
    refetchInterval: 60000,
  });
}

export function useUpdateLeaderboardConfig() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ cohortId, config }: { cohortId: string; config: Partial<LeaderboardConfig> }) =>
      api.patch(`/admin/leaderboard/config/${cohortId}`, config),
    onSuccess: (_, { cohortId }) => {
      queryClient.invalidateQueries({ queryKey: leaderboardKeys.config(cohortId) });
      queryClient.invalidateQueries({ queryKey: leaderboardKeys.all });
      toast.success("Leaderboard configuration updated");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to update configuration");
    },
  });
}

export function useExportLeaderboard() {
  return useMutation({
    mutationFn: (params: LeaderboardQueryParams) =>
      api.get<string>(`/admin/leaderboard/export?${buildQueryString(params)}`, {
        responseType: "blob" as any,
      }),
    onSuccess: (response, params) => {
      // Create download link
      const blob = new Blob([response as unknown as string], { type: "text/csv" });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `leaderboard-${params.cohortId}-${new Date().toISOString().split("T")[0]}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
      toast.success("Leaderboard exported successfully");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to export leaderboard");
    },
  });
}
