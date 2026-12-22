"use client";
import type { TeamRuleReport, TeamBriefPreference, ParticipantPeerProfile, TeamProgrammeProgress, TeamProgrammeStage } from "@acmp/shared";
import { useAuthStore } from "@/lib/stores/auth-store";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { toast } from "sonner";

// Types
export type TeamStatus =
  | "forming"
  | "active"
  | "submitted"
  | "evaluated"
  | "disqualified";

export type TeamRole = "lead" | "co_lead" | "member";

export type TeamMemberStatus = "pending" | "confirmed";

export type InvitationStatus =
  | "pending"
  | "accepted"
  | "declined"
  | "expired"
  | "cancelled";

export interface TeamMember {
  id: string;
  teamId: string;
  participantId: string;
  participant: {
    id: string;
    participantId: string;
    email: string;
    firstName: string;
    lastName: string;
    country: string;
    institution?: string;
    group?: string | null;
    skills: string[];
    profileImageUrl?: string;
  };
  role: TeamRole;
  status: TeamMemberStatus;
  joinedAt: string;
  confirmedAt?: string;
  confirmedBy?: string;
}

export interface Team {
  programme?: TeamProgrammeProgress;
  clearedPendingRequestCount?: number;
  recruitmentOpen?: boolean;
  builderPolicy?: import("@acmp/shared").TeamBuilderPolicy | null;
  briefPreference?: TeamBriefPreference;
  competitionCountry?: string | null;
  registeredAt?: string | null;
  challengeStartedAt?: string | null;
  id: string;
  name: string;
  description?: string;
  status: TeamStatus;
  cohortId: string;
  group?: string | null;
  cohort?: {
    id: string;
    name: string;
    teamSizeMin: number;
    teamSizeMax: number;
  };
  briefId?: string;
  brief?: {
    id: string;
    title: string;
    organization?: {
      id: string;
      name: string;
      logoUrl?: string;
    };
    vertical?: {
      id: string;
      name: string;
    };
  };
  mentorId?: string;
  mentor?: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    company?: string;
    title?: string;
    profileImageUrl?: string;
    expertise: string[];
  };
  inviteCode: string;
  githubRepoUrl?: string;
  disqualificationReason?: string;
  disqualifiedAt?: string;
  members: TeamMember[];
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TeamInvitation {
  id: string;
  teamId: string;
  team?: Team;
  participantId: string;
  participant?: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    country: string;
  };
  invitedBy: string;
  inviter?: {
    id: string;
    firstName: string;
    lastName: string;
  };
  status: InvitationStatus;
  message?: string;
  invitedAt: string;
  respondedAt?: string;
  expiresAt?: string;
}

export interface TeamQueryParams {
  includeProgramme?: boolean;
  programmeStage?: TeamProgrammeStage;
  stageState?: TeamProgrammeProgress['state'];
  publication?: 'published' | 'unpublished';
  page?: number;
  limit?: number;
  cohortId?: string;
  group?: string;
  ungrouped?: boolean;
  status?: TeamStatus;
  briefId?: string;
  organizationId?: string;
  search?: string;
  hasbrief?: boolean;
}

export interface PaginatedTeams {
  stageCounts?: Partial<Record<TeamProgrammeStage, number>>;
  data: Team[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface TeamStatistics {
  total: number;
  forming: number;
  active: number;
  submitted: number;
  evaluated: number;
  disqualified: number;
  withBrief: number;
  withoutBrief: number;
  averageMembers: number;
}

export interface CreateTeamDto {
  name: string;
  description?: string;
  cohortId: string;
  creatorId: string;
}

export interface UpdateTeamDto {
  name?: string;
  description?: string;
  githubRepoUrl?: string;
}

export interface SendInvitationDto {
  participantId: string;
  invitedBy: string;
  message?: string;
}

export type ScheduledSessionStatus =
  | "scheduled"
  | "confirmed"
  | "completed"
  | "cancelled"
  | "no_show"
  | "rescheduled";

export interface TeamScheduledSession {
  id: string;
  mentorId: string;
  mentor: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    company?: string;
    title?: string;
    profileImageUrl?: string;
    expertise: string[];
  };
  teamId: string;
  sessionNumber: number;
  scheduledAt: string;
  durationMinutes: number;
  question: string;
  status: ScheduledSessionStatus;
  googleMeetLink?: string;
  confirmedByMentor: boolean;
  notes?: string;
  actionItems: string[];
  mentorFeedback?: string;
  teamFeedback?: string;
  rating?: number;
}

export interface TeamSessionsResponse {
  upcoming: TeamScheduledSession[];
  past: TeamScheduledSession[];
}

// Query keys
export const teamKeys = {
  all: ["teams"] as const,
  lists: () => [...teamKeys.all, "list"] as const,
  list: (params?: TeamQueryParams) => [...teamKeys.lists(), params] as const,
  details: () => [...teamKeys.all, "detail"] as const,
  detail: (id: string) => [...teamKeys.details(), id] as const,
  my: (participantId: string) => [...teamKeys.all, "my", participantId] as const,
  inviteCode: (code: string) => [...teamKeys.all, "inviteCode", code] as const,
  statistics: (cohortId?: string) => [...teamKeys.all, "statistics", cohortId] as const,
  invitations: (teamId: string) => [...teamKeys.all, "invitations", teamId] as const,
  pendingMembers: (teamId: string) => [...teamKeys.all, "pendingMembers", teamId] as const,
  removalRequests: (teamId: string) => [...teamKeys.all, "removalRequests", teamId] as const,
  sessions: (teamId: string) => [...teamKeys.all, "sessions", teamId] as const,
  searchParticipants: (cohortId: string, query: string) =>
    [...teamKeys.all, "search", cohortId, query] as const,
};

export const invitationKeys = {
  all: ["invitations"] as const,
  my: (participantId: string, status?: InvitationStatus) =>
    [...invitationKeys.all, "my", participantId, status] as const,
};

// Hooks - Teams

export function useTeams(params?: TeamQueryParams, enabled = true) {
  return useQuery({
    queryKey: teamKeys.list(params),
    enabled,
    queryFn: async () => {
      const searchParams = new URLSearchParams();
      if (params?.page) searchParams.set("page", String(params.page));
      if (params?.limit) searchParams.set("limit", String(params.limit));
      if (params?.cohortId) searchParams.set("cohortId", params.cohortId);
      if (params?.status) searchParams.set("status", params.status);
      if (params?.includeProgramme) searchParams.set('includeProgramme', 'true');
      if (params?.programmeStage) searchParams.set('programmeStage', params.programmeStage);
      if (params?.stageState) searchParams.set('stageState', params.stageState);
      if (params?.publication) searchParams.set('publication', params.publication);
      if (params?.briefId) searchParams.set("briefId", params.briefId);
      if (params?.organizationId) searchParams.set("organizationId", params.organizationId);
      if (params?.search) searchParams.set("search", params.search);
      if (params?.hasbrief !== undefined)
        searchParams.set("hasbrief", String(params.hasbrief));

      return api.get<PaginatedTeams>(`/teams?${searchParams.toString()}`);
    },
  });
}

export function useTeam(id: string) {
  return useQuery({
    queryKey: teamKeys.detail(id),
    queryFn: () => api.get<Team>(`/teams/${id}`),
    enabled: !!id,
  });
}

export function useMyTeam(participantId: string) {
  return useQuery({
    queryKey: teamKeys.my(participantId),
    queryFn: async () => {
      const team = await api.get<Team | null | "">(`/teams/my/${participantId}`);
      // NestJS returns an empty HTTP body for null; Axios exposes it as "".
      return team === "" ? null : team;
    },
    enabled: !!participantId,
    refetchInterval: 30000,
  });
}

export function useTeamByInviteCode(code: string) {
  return useQuery({
    queryKey: teamKeys.inviteCode(code),
    queryFn: () => api.get<Team>(`/teams/invite/${code}`),
    enabled: !!code && code.length === 8,
  });
}

export function useOpenTeams(cohortId: string, search?: string) {
  return useQuery({
    queryKey: [...teamKeys.all, "open", cohortId, search] as const,
    queryFn: () => {
      const params = new URLSearchParams();
      if (search) params.set("search", search);
      return api.get<Team[]>(`/teams/open/${cohortId}?${params.toString()}`);
    },
    enabled: !!cohortId,
  });
}

export function useTeamStatistics(cohortId?: string) {
  return useQuery({
    queryKey: teamKeys.statistics(cohortId),
    queryFn: async () => {
      const url = cohortId
        ? `/teams/statistics?cohortId=${cohortId}`
        : "/teams/statistics";
      return api.get<TeamStatistics>(url);
    },
  });
}

export function useTeamInvitations(teamId: string) {
  return useQuery({
    queryKey: teamKeys.invitations(teamId),
    queryFn: () => api.get<TeamInvitation[]>(`/teams/${teamId}/invitations`),
    enabled: !!teamId,
  });
}

export function useTeamSessions(teamId: string) {
  return useQuery({
    queryKey: teamKeys.sessions(teamId),
    queryFn: () => api.get<TeamSessionsResponse>(`/teams/${teamId}/sessions`),
    enabled: !!teamId,
  });
}

export function useSearchAvailableParticipants(cohortId: string, query: string) {
  return useQuery({
    queryKey: teamKeys.searchParticipants(cohortId, query),
    queryFn: () =>
      api.get<any[]>(
        `/teams/search/participants?cohortId=${cohortId}&query=${encodeURIComponent(query)}`
      ),
    enabled: !!cohortId && query.length >= 2,
  });
}

export function useParticipantMatchingProfile(participantId: string) {
  const viewerId = useAuthStore(state => state.user?.id);
  return useQuery({
    queryKey: [...teamKeys.all, "participant-profile", viewerId, participantId],
    queryFn: () => api.get<ParticipantPeerProfile>(`/teams/participants/${participantId}/profile`),
    enabled: !!viewerId && !!participantId,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
}

// Mutations - Teams

export function useCreateTeam() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: CreateTeamDto) => api.post<Team>("/teams", data),
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.lists() });
      queryClient.invalidateQueries({ queryKey: teamKeys.my(variables.creatorId) });
      toast.success("Team created successfully!");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to create team");
    },
  });
}

export function useJoinTeamByCode() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ inviteCode, participantId }: { inviteCode: string; participantId: string }) =>
      api.post<Team>("/teams/join", { inviteCode, participantId }),
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
      queryClient.invalidateQueries({ queryKey: teamKeys.my(variables.participantId) });
      toast.success(`Request sent to ${data.name}. Waiting for team lead approval.`);
    },
    onError: (error: Error & { statusCode?: number }) => {
      if ([400, 403, 404, 409].includes(error.statusCode || 0)) queryClient.invalidateQueries({ queryKey: teamKeys.all });
      toast.error(error.message || "Failed to join team");
    },
  });
}

export function useUpdateTeam() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateTeamDto }) =>
      api.patch<Team>(`/teams/${id}`, data),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.lists() });
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
      queryClient.setQueryData(teamKeys.detail(data.id), data);
      toast.success("Team updated");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to update team");
    },
  });
}

export function useUpdateTeamBriefPreference() {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: ({ id, briefPreference }: { id: string; briefPreference: TeamBriefPreference }) => api.patch<Team>(`/teams/${id}/brief-preference`, { briefPreference }),
    onSuccess: () => {
      cache.invalidateQueries({ queryKey: teamKeys.all });
      cache.invalidateQueries({ queryKey: ["matching"] });
      cache.invalidateQueries({ queryKey: ["team-formation"] });
      cache.invalidateQueries({ queryKey: ["team-workflow"] });
      toast.success("Team brief preference updated");
    },
  });
}

export function useUpdateTeamRecruitment() {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: ({ id, recruitmentOpen }: { id: string; recruitmentOpen: boolean }) => api.patch<Team>(`/teams/${id}/recruitment`, { recruitmentOpen }),
    onSuccess: async team => {
      await Promise.all([teamKeys.all, ['team-formation']].map(queryKey => cache.invalidateQueries({ queryKey })));
      const removed = team.clearedPendingRequestCount || 0;
      toast.success(team.recruitmentOpen === false ? `Team marked complete. ${removed} pending join request${removed === 1 ? '' : 's'} removed. New requests and automatic backfills are stopped.` : 'Team recruitment reopened.');
    },
  });
}

export function useAssignBrief() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ teamId, briefId }: { teamId: string; briefId: string }) =>
      api.post<Team>(`/teams/${teamId}/assign-brief`, { briefId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
      queryClient.invalidateQueries({ queryKey: ["briefs"] });
      toast.success("Brief assigned to team");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to assign brief");
    },
  });
}

export function useUnassignBrief() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (teamId: string) =>
      api.post<Team>(`/teams/${teamId}/unassign-brief`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
      queryClient.invalidateQueries({ queryKey: ["briefs"] });
      toast.success("Brief unassigned from team");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to unassign brief");
    },
  });
}

export interface TeamBriefRejections {
  assignedBriefId: string | null;
  isTeamLead: boolean;
  canReject: boolean;
  unavailableReason: string | null;
  items: Array<{ id: string; briefId: string; briefTitle: string; rejectedBy: string | null; rejectedByName: string; reason: string; createdAt: string }>;
}

export function useTeamBriefRejections(teamId?: string) {
  return useQuery({ queryKey: [...teamKeys.all, 'brief-rejections', teamId], enabled: !!teamId,
    queryFn: () => api.get<TeamBriefRejections>(`/teams/${teamId}/brief-rejections`) });
}

export function useRejectAssignedBrief() {
  const cache = useQueryClient();
  const refresh = () => Promise.all([teamKeys.all, ['briefs'], ['team-workflow'], ['submissions'], ['stages'], ['matching'], ['team-formation']].map(queryKey => cache.invalidateQueries({ queryKey })));
  return useMutation({
    mutationFn: ({ teamId, briefId, reason }: { teamId: string; briefId: string; reason: string }) => api.post<Team>(`/teams/${teamId}/reject-brief`, { briefId, reason }),
    onSuccess: async () => { await refresh(); toast.success('Brief rejected. Your team can rank alternatives or choose to create its own brief.'); },
    onError: async () => { await refresh(); },
  });
}

export function useDisqualifyTeam() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      teamId,
      reason,
      disqualifiedBy,
    }: {
      teamId: string;
      reason: string;
      disqualifiedBy: string;
    }) => api.post<Team>(`/teams/${teamId}/disqualify`, { reason, disqualifiedBy }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
      toast.success("Team disqualified");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to disqualify team");
    },
  });
}

export function useLeaveTeam() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ teamId, participantId, pending }: { teamId: string; participantId: string; pending?: boolean }) =>
      api.delete(pending ? `/teams/${teamId}/join-request` : `/teams/${teamId}/members/${participantId}`),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
      queryClient.invalidateQueries({ queryKey: teamKeys.my(variables.participantId) });
      queryClient.invalidateQueries({ queryKey: ["participants"] });
      toast.success(variables.pending ? "Join request withdrawn" : "Left team successfully");
    },
    onError: (error: Error & { statusCode?: number }, variables) => {
      if (!variables.pending && [400, 403, 404, 409].includes(error.statusCode || 0)) queryClient.invalidateQueries({ queryKey: teamKeys.all });
      if (variables.pending && [403, 409].includes(error.statusCode || 0)) queryClient.invalidateQueries({ queryKey: teamKeys.my(variables.participantId) });
      toast.error(error.message || "Failed to leave team");
    },
  });
}

export function useUpdateMemberRole() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      teamId,
      participantId,
      role,
    }: {
      teamId: string;
      participantId: string;
      role: TeamRole;
    }) => api.patch<TeamMember>(`/teams/${teamId}/members/${participantId}/role`, { role }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
      toast.success("Role updated");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to update role");
    },
  });
}

// Mutations - Invitations

export function useSendInvitation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ teamId, data }: { teamId: string; data: SendInvitationDto }) =>
      api.post<TeamInvitation>(`/teams/${teamId}/invitations`, data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.invitations(variables.teamId) });
      toast.success("Invitation sent!");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to send invitation");
    },
  });
}

export function useMyInvitations(participantId: string, status?: InvitationStatus) {
  return useQuery({
    queryKey: invitationKeys.my(participantId, status),
    queryFn: () => {
      const url = status
        ? `/invitations/my/${participantId}?status=${status}`
        : `/invitations/my/${participantId}`;
      return api.get<TeamInvitation[]>(url);
    },
    enabled: !!participantId,
  });
}

export function useAcceptInvitation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (invitationId: string) => api.post<Team>(`/invitations/${invitationId}/accept`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: invitationKeys.all });
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
      toast.success("Invitation accepted! You've joined the team.");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to accept invitation");
    },
  });
}

export function useDeclineInvitation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (invitationId: string) =>
      api.post<TeamInvitation>(`/invitations/${invitationId}/decline`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: invitationKeys.all });
      toast.success("Invitation declined");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to decline invitation");
    },
  });
}

export function useCancelInvitation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ invitationId, cancelledBy }: { invitationId: string; cancelledBy: string }) =>
      api.post(`/invitations/${invitationId}/cancel`, { cancelledBy }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
      toast.success("Invitation cancelled");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to cancel invitation");
    },
  });
}

// ============ Pending Members ============

export function usePendingMembers(teamId: string) {
  return useQuery({
    queryKey: teamKeys.pendingMembers(teamId),
    queryFn: () => api.get<TeamMember[]>(`/teams/${teamId}/pending-members`),
    enabled: !!teamId,
  });
}

export function useConfirmPendingMember() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      teamId,
      memberId,
      confirmedBy,
    }: {
      teamId: string;
      memberId: string;
      confirmedBy: string;
    }) => api.post<TeamMember>(`/teams/${teamId}/members/${memberId}/confirm`, { confirmedBy }),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
      queryClient.invalidateQueries({ queryKey: teamKeys.pendingMembers(variables.teamId) });
      toast.success("Member confirmed!");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to confirm member");
    },
  });
}

export function useDeclinePendingMember() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      teamId,
      memberId,
      declinedBy,
    }: {
      teamId: string;
      memberId: string;
      declinedBy: string;
    }) => api.post(`/teams/${teamId}/members/${memberId}/decline`, { declinedBy }),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
      queryClient.invalidateQueries({ queryKey: teamKeys.pendingMembers(variables.teamId) });
      toast.success("Join request declined");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to decline request");
    },
  });
}

// ============ Member Removal Requests ============

export interface MemberRemovalRequest {
  id: string;
  teamId: string;
  memberId: string;
  participantId: string;
  participant?: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
  };
  requestedBy: string;
  requester?: {
    id: string;
    firstName: string;
    lastName: string;
  };
  status: "pending" | "approved" | "rejected";
  reason?: string;
  requestedAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
  resolutionNotes?: string;
}

export function useRequestMemberRemoval() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      teamId,
      participantId,
      requestedBy,
      reason,
    }: {
      teamId: string;
      participantId: string;
      requestedBy: string;
      reason: string;
    }) =>
      api.post<{ immediate: boolean; request?: MemberRemovalRequest }>(
        `/teams/${teamId}/removal-requests`,
        { participantId, requestedBy, reason }
      ),
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
      queryClient.invalidateQueries({ queryKey: teamKeys.pendingMembers(variables.teamId) });
      if (data.immediate) {
        toast.success("Member removed from team");
      } else {
        toast.success("Removal request sent to staff for approval");
      }
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to request member removal");
    },
  });
}

export function useTeamRemovalRequests(teamId: string) {
  return useQuery({
    queryKey: teamKeys.removalRequests(teamId),
    queryFn: () => api.get<MemberRemovalRequest[]>(`/teams/${teamId}/removal-requests`),
    enabled: !!teamId,
  });
}

// ============ Admin: Removal Request Management ============

export const adminRemovalRequestKeys = {
  all: ["admin", "removal-requests"] as const,
  list: (cohortId?: string) => [...adminRemovalRequestKeys.all, "list", cohortId] as const,
};

export interface AdminMemberRemovalRequest extends MemberRemovalRequest {
  team?: {
    id: string;
    name: string;
    cohortId: string;
  };
}

export function useAdminRemovalRequests(cohortId?: string) {
  return useQuery({
    queryKey: adminRemovalRequestKeys.list(cohortId),
    queryFn: () => {
      const url = cohortId
        ? `/teams/admin/removal-requests?cohortId=${cohortId}`
        : "/teams/admin/removal-requests";
      return api.get<AdminMemberRemovalRequest[]>(url);
    },
  });
}

export function useApproveRemovalRequest() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      requestId,
      resolvedBy,
      notes,
    }: {
      requestId: string;
      resolvedBy: string;
      notes?: string;
    }) =>
      api.post<MemberRemovalRequest>(
        `/teams/admin/removal-requests/${requestId}/approve`,
        { resolvedBy, notes }
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: adminRemovalRequestKeys.all });
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
      toast.success("Removal request approved - member has been removed from team");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to approve removal request");
    },
  });
}

export function useRejectRemovalRequest() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      requestId,
      resolvedBy,
      notes,
    }: {
      requestId: string;
      resolvedBy: string;
      notes?: string;
    }) =>
      api.post<MemberRemovalRequest>(
        `/teams/admin/removal-requests/${requestId}/reject`,
        { resolvedBy, notes }
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: adminRemovalRequestKeys.all });
      queryClient.invalidateQueries({ queryKey: teamKeys.all });
      toast.success("Removal request rejected - member will remain on team");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to reject removal request");
    },
  });
}

export function useTeamEligibility(id: string) {
  return useQuery({ queryKey: ["team-eligibility", id], queryFn: () => api.get<TeamRuleReport>(`/teams/${id}/eligibility`), enabled: !!id, refetchInterval: 30000 });
}
export function useTeamRegistrationAction() {
  const cache = useQueryClient();
  return useMutation({ mutationFn: ({ id, competitionCountry, action }: { id: string; competitionCountry?: string; action: "register" | "start-challenge" }) => api.post<Team>(`/teams/${id}/${action}`, action === "register" ? { competitionCountry } : {}),
    onSuccess: (_data, { action }) => { cache.invalidateQueries({ queryKey: ["teams"] }); cache.invalidateQueries({ queryKey: ["team-eligibility"] }); cache.invalidateQueries({ queryKey: ["team-workflow"] }); toast.success(action === "register" ? "Team registered" : "Challenge started"); },
    onError: (error: Error) => toast.error(error.message || "Could not update team registration") });
}
