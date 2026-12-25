"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import type { Team } from "./use-teams";
import { toast } from "sonner";

export function participantBriefScopeKey(participant?: { id: string; country: string }, team?: Team | null): string {
  return JSON.stringify([participant?.id, participant?.country,
    team?.members.filter(member => member.status === "confirmed").map(member => [member.participantId, member.participant?.country]).sort()]);
}
// Types
export type BriefStatus = 
  | "draft" 
  | "submitted" 
  | "in_review" 
  | "approved" 
  | "rejected" 
  | "revision_requested";

export type BriefSource = "partner" | "team";

export interface BriefResource {
  name: string;
  url: string;
  type: string;
}

export interface SecondaryContact {
  name?: string;
  role?: string;
  email?: string;
  phone?: string;
}

export interface ScoringAnswers {
  q1?: string;
  q1_text?: string;
  q2?: string;
  q2_text?: string;
  q3?: string;
  q3_text?: string;
  q4?: string;
  q4_text?: string;
  q5?: string;
  q5_text?: string;
  q6?: string;
  q6_text?: string;
  q7?: string;
  q7_text?: string;
  q8?: string;
  q8_text?: string;
}

export interface Brief {
  source?: BriefSource;
  submittedByTeamId?: string;
  shareWithTeams?: boolean;
  problemCountry?: string | null;
  id: string;
  title: string;
  description: string;
  problemStatement: string;
  expectedOutcomes: string;
  status: BriefStatus;
  cohortId: string;
  organizationId: string;
  verticalId?: string;
  vertical?: {
    id: string;
    name: string;
  };
  organization?: {
    id: string;
    name: string;
    country?: string;
    logoUrl?: string;
  };
  tags: string[];
  resources?: BriefResource[];
  videoUrl?: string;
  videoThumbnailUrl?: string;
  imageUrls: string[];
  maxTeams: number;
  teamsCount: number;
  reviewFeedback?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  submittedAt?: string;
  approvedAt?: string;
  revisionCount: number;
  currentVersion: number;
  createdAt: string;
  updatedAt: string;
  // Fields from onboard-organization form
  whatChanges?: string;
  affectedCount?: string;
  dataDescription?: string;
  dataAccess?: string;
  secondaryContact?: SecondaryContact;
  contacts?: { id: string; name: string; email: string; role?: string; phone?: string; isPrimary: boolean; isSubmitter: boolean }[];
  scoringAnswers?: ScoringAnswers;
  // Scoring results
  fitScore?: number;
  fitBand?: string;
  scoreOverride?: string;
  depthScore?: number;
  breadthScore?: number;
  impactScore?: number;
  impactBand?: string;
  priorityScore?: number;
}

export interface BriefRevision {
  id: string;
  briefId: string;
  action: string;
  version: number;
  actorId?: string;
  actorName?: string;
  actorType?: "organization" | "staff" | "system";
  comment?: string;
  previousData?: Record<string, any>;
  newData?: Record<string, any>;
  createdAt: string;
}

export interface CreateBriefDto {
  problemCountry?: string;
  title: string;
  description: string;
  problemStatement: string;
  expectedOutcomes: string;
  cohortId: string;
  organizationId: string;
  verticalId?: string;
  tags?: string[];
  resources?: BriefResource[];
  maxTeams?: number;
  // Fields from onboard-organization form
  whatChanges?: string;
  affectedCount?: string;
  dataDescription?: string;
  dataAccess?: string;
  secondaryContact?: SecondaryContact;
  scoringAnswers?: ScoringAnswers;
}

export interface UpdateBriefDto {
  problemCountry?: string;
  title?: string;
  description?: string;
  problemStatement?: string;
  expectedOutcomes?: string;
  verticalId?: string;
  tags?: string[];
  resources?: BriefResource[];
  maxTeams?: number;
  videoUrl?: string;
  imageUrls?: string[];
  // Fields from onboard-organization form
  whatChanges?: string;
  affectedCount?: string;
  dataDescription?: string;
  dataAccess?: string;
  secondaryContact?: SecondaryContact;
  scoringAnswers?: ScoringAnswers;
}

export interface StaffUpdateBriefDto {
  title?: string;
  description?: string;
  problemStatement?: string;
  expectedOutcomes?: string;
  verticalId?: string;
  tags?: string[];
  resources?: BriefResource[];
  maxTeams?: number;
  editComment?: string;
  // Fields from onboard-organization form
  whatChanges?: string;
  affectedCount?: string;
  dataDescription?: string;
  dataAccess?: string;
  secondaryContact?: SecondaryContact;
  scoringAnswers?: ScoringAnswers;
}

export interface RestoreRevisionDto {
  comment?: string;
}

export interface ReviewBriefDto {
  action: "approved" | "rejected" | "revision_requested";
  feedback: string;
  reviewedBy?: string;
}

export interface BriefQueryParams {
  source?: BriefSource;
  country?: string;
  pendingReview?: boolean;
  cohortId?: string;
  organizationId?: string;
  verticalId?: string;
  status?: BriefStatus;
  search?: string;
  page?: number;
  limit?: number;
  sortBy?: "priority" | "fitScore" | "impactScore" | "createdAt" | "updatedAt";
  sortOrder?: "asc" | "desc";
}

export interface PaginatedBriefs {
  data: Brief[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface BriefStatistics {
  total: number;
  draft: number;
  submitted: number;
  inReview: number;
  approved: number;
  rejected: number;
  revisionRequested: number;
}

// Query keys
export const briefKeys = {
  all: ["briefs"] as const,
  lists: () => [...briefKeys.all, "list"] as const,
  list: (params?: BriefQueryParams) => [...briefKeys.lists(), params] as const,
  approved: (cohortId: string, verticalId?: string, search?: string) => 
    [...briefKeys.all, "approved", cohortId, verticalId, search] as const,
  details: () => [...briefKeys.all, "detail"] as const,
  detail: (id: string) => [...briefKeys.details(), id] as const,
  revisions: (id: string) => [...briefKeys.detail(id), "revisions"] as const,
  revision: (briefId: string, revisionId: string) => [...briefKeys.revisions(briefId), revisionId] as const,
  statistics: (cohortId?: string, country?: string, source?: BriefSource) => [...briefKeys.all, "statistics", cohortId, country, source] as const,
};

// Hooks
export function useBriefs(params?: BriefQueryParams) {
  return useQuery({
    queryKey: briefKeys.list(params),
    queryFn: async () => {
      const searchParams = new URLSearchParams();
      if (params?.cohortId) searchParams.set("cohortId", params.cohortId);
      if (params?.organizationId) searchParams.set("organizationId", params.organizationId);
      if (params?.verticalId) searchParams.set("verticalId", params.verticalId);
      if (params?.status) searchParams.set("status", params.status);
      if (params?.search) searchParams.set("search", params.search);
      if (params?.country) searchParams.set("country", params.country);
      if (params?.source) searchParams.set("source", params.source);
      if (params?.pendingReview !== undefined) searchParams.set("pendingReview", String(params.pendingReview));
      if (params?.page) searchParams.set("page", String(params.page));
      if (params?.limit) searchParams.set("limit", String(params.limit));
      if (params?.sortBy) searchParams.set("sortBy", params.sortBy);
      if (params?.sortOrder) searchParams.set("sortOrder", params.sortOrder);

      return api.get<PaginatedBriefs>(`/briefs?${searchParams.toString()}`);
    },
    // Only run when organizationId filter is NOT provided, OR when it IS provided and has a value
    // This prevents fetching all briefs when org portal waits for currentOrg to load
    enabled: params?.organizationId !== undefined ? !!params.organizationId : true,
  });
}

export function useApprovedBriefs(cohortId: string, verticalId?: string, search?: string, countryScopeKey?: string) {
  return useQuery({
    queryKey: [...briefKeys.approved(cohortId, verticalId, search), countryScopeKey],
    queryFn: async () => {
      const searchParams = new URLSearchParams();
      searchParams.set("cohortId", cohortId);
      if (verticalId) searchParams.set("verticalId", verticalId);
      if (search) searchParams.set("search", search);

      return api.get<Brief[]>(`/briefs/approved?${searchParams.toString()}`);
    },
    enabled: !!cohortId,
    // Keep search/filter results while fetching, but never retain a former roster's country scope.
    placeholderData: (previousData, previousQuery) => previousQuery?.queryKey.at(-1) === countryScopeKey ? previousData : undefined,
  });
}

export function useBrief(id: string) {
  return useQuery({
    queryKey: briefKeys.detail(id),
    queryFn: () => api.get<Brief>(`/briefs/${id}`),
    enabled: !!id,
  });
}

export function useBriefRevisions(id: string) {
  return useQuery({
    queryKey: briefKeys.revisions(id),
    queryFn: () => api.get<BriefRevision[]>(`/briefs/${id}/revisions`),
    enabled: !!id,
  });
}

export function useBriefStatistics(cohortId?: string | null, country?: string, source?: BriefSource) {
  return useQuery({
    queryKey: briefKeys.statistics(cohortId ?? undefined, country, source),
    queryFn: async (): Promise<BriefStatistics> => {
      const params = new URLSearchParams();
      if (source) params.set("source", source);
      if (cohortId) params.set("cohortId", cohortId);
      if (country) params.set("country", country);
      const url = `/briefs/statistics?${params.toString()}`;
      const result = await api.get<BriefStatistics>(url);
      return result ?? {
        total: 0,
        draft: 0,
        submitted: 0,
        inReview: 0,
        approved: 0,
        rejected: 0,
        revisionRequested: 0,
      };
    },
    enabled: !!cohortId,
  });
}

export function useCreateBrief() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: CreateBriefDto) => api.post<Brief>("/briefs", data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: briefKeys.lists() });
      toast.success("Brief created successfully");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to create brief");
    },
  });
}

export function useUpdateBrief() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateBriefDto }) => 
      api.patch<Brief>(`/briefs/${id}`, data),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: briefKeys.lists() });
      queryClient.setQueryData(briefKeys.detail(data.id), data);
      queryClient.invalidateQueries({ queryKey: briefKeys.detail(data.id) });
      queryClient.invalidateQueries({ queryKey: ["brief-events", data.id] });
      queryClient.invalidateQueries({ queryKey: ["partner-event-calendar"] });
      toast.success("Brief updated successfully");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to update brief");
    },
  });
}

export function useSubmitBrief() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, notes }: { id: string; notes?: string }) => 
      api.post<Brief>(`/briefs/${id}/submit`, { submissionNotes: notes }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: briefKeys.all });
      toast.success("Brief submitted for review");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to submit brief");
    },
  });
}

export function useStartBriefReview() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, reviewerId }: { id: string; reviewerId?: string }) => {
      const url = reviewerId 
        ? `/briefs/${id}/start-review?reviewerId=${reviewerId}`
        : `/briefs/${id}/start-review`;
      return api.post<Brief>(url);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: briefKeys.all });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to start review");
    },
  });
}

export function useReviewBrief() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: ReviewBriefDto }) => 
      api.post<Brief>(`/briefs/${id}/review`, data),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: briefKeys.all });
      const actionLabel = data.status === "approved" ? "approved" : 
                         data.status === "rejected" ? "rejected" : "sent back for revision";
      toast.success(`Brief ${actionLabel}`);
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to review brief");
    },
  });
}

export function useDeleteBrief() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => api.delete(`/briefs/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: briefKeys.lists() });
      toast.success("Brief deleted");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to delete brief");
    },
  });
}

export function useUploadBriefVideo() {
  return useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append("file", file);

      const response = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/briefs/upload-video`,
        {
          method: "POST",
          body: formData,
          credentials: "include",
        }
      );

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to upload video");
      }

      return response.json() as Promise<{ url: string }>;
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to upload video");
    },
  });
}

export function useUploadBriefVideoForExisting() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, file }: { id: string; file: File }) => {
      const formData = new FormData();
      formData.append("file", file);

      return api.post<{ url: string }>(`/briefs/${id}/upload-video`, formData);
    },
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: briefKeys.detail(variables.id) });
      toast.success("Video uploaded successfully");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to upload video");
    },
  });
}

export function useUploadBriefImage() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, file }: { id: string; file: File }) => {
      const formData = new FormData();
      formData.append("file", file);

      return api.post<{ url: string; imageUrls: string[] }>(`/briefs/${id}/upload-image`, formData);
    },
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: briefKeys.detail(variables.id) });
      toast.success("Image uploaded successfully");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to upload image");
    },
  });
}

export function useRemoveBriefImage() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, index }: { id: string; index: number }) => {
      return api.delete<{ imageUrls: string[] }>(`/briefs/${id}/images/${index}`);
    },
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: briefKeys.detail(variables.id) });
      toast.success("Image removed");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to remove image");
    },
  });
}

export function useBriefRevision(briefId: string, revisionId: string) {
  return useQuery({
    queryKey: briefKeys.revision(briefId, revisionId),
    queryFn: () => api.get<BriefRevision>(`/briefs/${briefId}/revisions/${revisionId}`),
    enabled: !!briefId && !!revisionId,
  });
}

export function useUpdateBriefClassification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string; verticalId: string; expectedVersion: number; tags?: string[]; comment?: string }) =>
      api.patch<Brief>(`/briefs/${id}/classification`, data),
    onSuccess: (data) => {
      queryClient.setQueryData(briefKeys.detail(data.id), data);
      void queryClient.invalidateQueries({ queryKey: briefKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["verticals"] });
      void queryClient.invalidateQueries({ queryKey: ["matching"] });
      toast.success("Brief classification updated");
    },
    onError: (error: Error) => toast.error(error.message || "Could not update brief classification"),
  });
}

export function useStaffUpdateBrief() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, data, actorId, actorName }: { 
      id: string; 
      data: StaffUpdateBriefDto;
      actorId: string;
      actorName: string;
    }) => {
      const params = new URLSearchParams();
      params.set("actorId", actorId);
      params.set("actorName", actorName);
      return api.patch<Brief>(`/briefs/${id}/staff?${params.toString()}`, data);
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: briefKeys.lists() });
      queryClient.invalidateQueries({ queryKey: briefKeys.revisions(data.id) });
      queryClient.setQueryData(briefKeys.detail(data.id), data);
      queryClient.invalidateQueries({ queryKey: briefKeys.detail(data.id) });
      queryClient.invalidateQueries({ queryKey: ["brief-events", data.id] });
      queryClient.invalidateQueries({ queryKey: ["partner-event-calendar"] });
      toast.success("Brief updated successfully");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to update brief");
    },
  });
}

export function useRestoreBriefRevision() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ 
      briefId, 
      revisionId, 
      actorId, 
      actorName,
      comment 
    }: { 
      briefId: string; 
      revisionId: string;
      actorId: string;
      actorName: string;
      comment?: string;
    }) => {
      const params = new URLSearchParams();
      params.set("actorId", actorId);
      params.set("actorName", actorName);
      return api.post<Brief>(
        `/briefs/${briefId}/revisions/${revisionId}/restore?${params.toString()}`,
        { comment }
      );
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: briefKeys.lists() });
      queryClient.invalidateQueries({ queryKey: briefKeys.revisions(data.id) });
      queryClient.setQueryData(briefKeys.detail(data.id), data);
      queryClient.invalidateQueries({ queryKey: briefKeys.detail(data.id) });
      queryClient.invalidateQueries({ queryKey: ["brief-events", data.id] });
      queryClient.invalidateQueries({ queryKey: ["partner-event-calendar"] });
      toast.success("Brief restored to previous version");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to restore brief");
    },
  });
}
