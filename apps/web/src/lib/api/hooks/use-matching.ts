"use client";
import type { TeamRuleReport, FormationSettings, BuilderStatus } from "@acmp/shared";
import { BRIEF_ASSIGNMENT_POLICY_VERSION } from "@acmp/shared";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api/client";

// Types
export interface MatchingConfig {
  interestOverlapWeight?: number;
  allowUnrankedAssignments?: boolean;
  requireSectorMatch?: boolean;
  minimumMatchScore?: number;
  teamSelection?: "all" | "ranked" | "unranked";
  firstChoiceWeight?: number;
  secondChoiceWeight?: number;
  thirdChoiceWeight?: number;
  fourthChoiceWeight?: number;
  fifthChoiceWeight?: number;
  verticalWeight?: number;
  skillOverlapWeight?: number;
  balanceDistribution?: boolean;
  maxTeamsPerBrief?: number;
}

export interface RunMatchingDto {
  config?: MatchingConfig;
  teamIds?: string[];
  briefIds?: string[];
}

export interface ManualAssignment {
  teamId: string;
  briefId: string;
}

export interface FinalizeMatchingDto {
  previewId: string;
  overrides?: ManualAssignment[];
  excludeTeamIds?: string[];
}

export interface MatchResult {
  teamId: string;
  teamName: string;
  briefId: string;
  briefTitle: string;
  organizationName: string;
  score: number;
  scoreBreakdown: {
    rankingScore: number;
    verticalScore: number;
    skillScore: number;
    interestScore?: number;
  };
  rankPosition: number | null;
  verticalMatch: boolean;
  skillOverlap: number;
  interestOverlap?: number;
}

export interface MatchingStats {
  totalTeams: number;
  matchedTeams: number;
  unmatchedTeams: number;
  totalBriefs: number;
  briefsWithTeams: number;
  briefsAtCapacity: number;
  averageScore: number;
  firstChoicePercentage: number;
  topThreePercentage: number;
  matchedToRankedBrief: number;
  matchedToUnrankedBrief: number;
}

export interface MatchingPreview {
  unmatchedReasons?: { teamId: string; teamName: string; reason: string }[];
  previewId: string;
  policyVersion: string;
  cohortId: string;
  cohortName: string;
  generatedAt: string;
  statistics: MatchingStats;
  matches: MatchResult[];
  unmatchedTeamIds: string[];
  configUsed: MatchingConfig;
  warnings: string[];
}

export interface BriefCapacity {
  briefId: string;
  briefTitle: string;
  organizationName: string;
  verticalName: string | null;
  maxTeams: number;
  currentTeams: number;
  previewTeams: number;
  availableSlots: number;
}

export interface TeamMatchStatus {
  eligibleForAssignment?: boolean;
  exclusionReason?: string;
  briefPreference?: "partner" | "own";
  teamId: string;
  teamName: string;
  memberCount: number;
  hasPreferences: boolean;
  rankedBriefIds: string[];
  currentBriefId: string | null;
  previewBriefId: string | null;
  previewScore: number | null;
}

// NestJS serializes a missing nullable preview as an empty HTTP body.
// Validate cached previews before rendering statistics or enabling finalization.
function matchingPreviewResponse(result: MatchingPreview | null | undefined | "", cohortId: string): MatchingPreview | null {
  if (result == null || result === "") return null;
  const stats = result.statistics;
  const counts: (keyof MatchingStats)[] = ["totalTeams", "matchedTeams", "unmatchedTeams", "averageScore", "firstChoicePercentage", "topThreePercentage", "matchedToRankedBrief"];
  if (result.cohortId !== cohortId || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(result.previewId) || result.policyVersion !== BRIEF_ASSIGNMENT_POLICY_VERSION || !stats || counts.some(key => !Number.isFinite(stats[key])) ||
      typeof result.generatedAt !== "string" || !Number.isFinite(Date.parse(result.generatedAt)) ||
      !Array.isArray(result.matches) || result.matches.some(match => !match || !match.scoreBreakdown) ||
      !Array.isArray(result.unmatchedTeamIds) || !Array.isArray(result.warnings)) {
    throw new Error("The assignment preview response is invalid. Retry loading the assignment data.");
  }
  return result;
}

function matchingListResponse<T>(result: T[] | null | undefined | "", label: string): T[] {
  if (result == null || result === "") return [];
  if (!Array.isArray(result)) throw new Error(`The ${label} response is invalid. Retry loading the assignment data.`);
  return result;
}

// Query keys
const matchingKeys = {
  all: ["matching"] as const,
  preview: (cohortId: string) => [...matchingKeys.all, "preview", cohortId] as const,
  briefCapacities: (cohortId: string) => [...matchingKeys.all, "brief-capacities", cohortId] as const,
  teamStatus: (cohortId: string) => [...matchingKeys.all, "team-status", cohortId] as const,
};

// Hooks
export function useMatchingPreview(cohortId: string) {
  return useQuery({
    queryKey: matchingKeys.preview(cohortId),
    queryFn: async (): Promise<MatchingPreview | null> => {
      const result = await api.get<MatchingPreview | null | "">(
        `/admin/cohorts/${cohortId}/matching/preview`
      );
      return matchingPreviewResponse(result, cohortId);
    },
    enabled: !!cohortId,
    staleTime: 0, // Always fetch fresh
  });
}

export function useBriefCapacities(cohortId: string) {
  return useQuery({
    queryKey: matchingKeys.briefCapacities(cohortId),
    queryFn: async (): Promise<BriefCapacity[]> => {
      const result = await api.get<BriefCapacity[] | null | "">(
        `/admin/cohorts/${cohortId}/matching/brief-capacities`
      );
      return matchingListResponse(result, "brief capacity");
    },
    enabled: !!cohortId,
  });
}

export function useTeamMatchStatus(cohortId: string) {
  return useQuery({
    queryKey: matchingKeys.teamStatus(cohortId),
    queryFn: async (): Promise<TeamMatchStatus[]> => {
      const result = await api.get<TeamMatchStatus[] | null | "">(
        `/admin/cohorts/${cohortId}/matching/team-status`
      );
      return matchingListResponse(result, "team status");
    },
    enabled: !!cohortId,
  });
}

export function useRunMatching() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ cohortId, dto }: { cohortId: string; dto?: RunMatchingDto }) => {
      const result = await api.post<MatchingPreview | null | "">(`/admin/cohorts/${cohortId}/matching/run`, dto || {});
      const preview = matchingPreviewResponse(result, cohortId);
      if (!preview) throw new Error("Matching did not return a preview. Please retry.");
      return preview;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(matchingKeys.preview(data.cohortId), data);
      queryClient.invalidateQueries({
        queryKey: matchingKeys.briefCapacities(data.cohortId),
      });
      queryClient.invalidateQueries({
        queryKey: matchingKeys.teamStatus(data.cohortId),
      });
    },
  });
}

export function useFinalizeMatching() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ cohortId, dto }: { cohortId: string; dto: FinalizeMatchingDto }) => {
      const result = await api.post<{ assignedCount: number; errors: string[] }>(
        `/admin/cohorts/${cohortId}/matching/finalize`,
        dto
      );
      return { ...result, cohortId };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: matchingKeys.preview(data.cohortId) });
      queryClient.invalidateQueries({
        queryKey: matchingKeys.briefCapacities(data.cohortId),
      });
      queryClient.invalidateQueries({
        queryKey: matchingKeys.teamStatus(data.cohortId),
      });
      queryClient.invalidateQueries({ queryKey: ["teams"] });
    },
    onError: (_error, variables) => {
      queryClient.invalidateQueries({ queryKey: matchingKeys.preview(variables.cohortId) });
      queryClient.invalidateQueries({ queryKey: matchingKeys.briefCapacities(variables.cohortId) });
      queryClient.invalidateQueries({ queryKey: matchingKeys.teamStatus(variables.cohortId) });
    },
  });
}

export function useClearMatchingPreview() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (cohortId: string) => {
      await api.delete(`/admin/cohorts/${cohortId}/matching/preview`);
      return cohortId;
    },
    onSuccess: (cohortId) => {
      queryClient.setQueryData(matchingKeys.preview(cohortId), null);
    },
  });
}


// ============ Team Formation Types ============

export interface TeamFormationConfig extends Partial<FormationSettings> {
  useBriefCentricAssignment?: boolean;
  targetTeamSize?: number;
  prioritizeSkillDiversity?: boolean;
  prioritizeInterestMatch?: boolean;
  preferSameCountry?: boolean;
  balanceByCountry?: boolean;
}

export interface RunTeamFormationDto {
  config?: TeamFormationConfig;
  excludeParticipantIds?: string[];
}

export interface FinalizeTeamFormationDto {
  previewId?: string;
  overrides?: {
    participantId: string;
    assignedTeamIndex: number;
  }[];
  excludeParticipantIds?: string[];
}

export interface ProposedTeam {
  proposedTeamId: string; suggestedName: string; group?: string | null; competitionCountry?: string;
  participantIds: string[]; participants: { id: string; participantId: string; firstName: string; lastName: string; country: string; skills: string[]; interests: string[]; isProposedLead: boolean; builderStatus?: BuilderStatus }[];
  leadParticipantId: string; coLeadParticipantId: string; compatibilityScore: number; eligibility?: TeamRuleReport; registrationOutcome?: "registered" | "draft" | "exception";
}

export interface TeamFormationStats {
  totalEligibleParticipants: number;
  participantsWithPreferences: number;
  participantsWithoutPreferences: number;
  crossCountryWillingCount: number;
  sameCountryPreferredCount: number;
  proposedTeamCount: number;
  averageTeamSize: number;
  averageCompatibilityScore: number;
  crossCountryTeamCount: number;
  sameCountryTeamCount: number;
  unassignedParticipantCount: number;
  countryDistribution: Record<string, number>;
  backfillStats: BackfillStats;
}

export interface BackfillStats {
  undersizedTeamCount: number;
  teamsToBackfillCount: number;
  participantsToBackfillCount: number;
  averageBackfillCompatibility: number;
  teamsStillUndersizedCount: number;
}

export interface TeamFormationPreview {
  previewId?: string;
  builderSummary?: { registeredTeams: number; draftTeams: number; exceptionTeams: number; noBuilderTeams: number; confirmedBuilders: number; awaitingBuilders: number; potentialBuilders: number };
  cohortId: string;
  cohortName: string;
  generatedAt: string;
  statistics: TeamFormationStats;
  proposedBackfills: ProposedBackfill[];
  proposedTeams: ProposedTeam[];
  unassignedParticipantIds: string[];
  configUsed: TeamFormationConfig;
  warnings: string[];
}

export interface ProposedBackfill {
  group?: string | null;
  teamId: string;
  teamName: string;
  currentMemberCount: number;
  targetSize: number;
  participantIdsToAdd: string[];
  participantsToAdd: {
    id: string;
    participantId: string;
    firstName: string;
    lastName: string;
    country: string;
    skills: string[];
    interests: string[];
  }[];
  compatibilityScore: number;
  introducesCrossCountry: boolean;
}

export interface ParticipantFormationStatus {
  participantId: string;
  participantCode: string;
  firstName: string;
  lastName: string;
  email: string;
  country: string;
  skills: string[];
  interests: string[];
  hasTeam: boolean;
  teamId?: string;
  teamName?: string;
  preferencesComplete: boolean;
}

// Team Formation Query Keys
const teamFormationKeys = {
  all: ["team-formation"] as const,
  preview: (cohortId: string) => [...teamFormationKeys.all, "preview", cohortId] as const,
  participantStatus: (cohortId: string) => [...teamFormationKeys.all, "participant-status", cohortId] as const,
};

// Team Formation Hooks
export function useTeamFormationPreview(cohortId: string) {
  return useQuery({
    queryKey: teamFormationKeys.preview(cohortId),
    queryFn: async (): Promise<TeamFormationPreview | null> => {
      const result = await api.get<TeamFormationPreview | null | "">(
        `/admin/cohorts/${cohortId}/matching/formation/preview`
      );
      return result === "" ? null : result ?? null;
    },
    enabled: !!cohortId,
    staleTime: 0,
  });
}

export function useParticipantFormationStatus(cohortId: string) {
  return useQuery({
    queryKey: teamFormationKeys.participantStatus(cohortId),
    queryFn: async (): Promise<ParticipantFormationStatus[]> => {
      const result = await api.get<ParticipantFormationStatus[]>(
        `/admin/cohorts/${cohortId}/matching/formation/participant-status`
      );
      return result ?? [];
    },
    enabled: !!cohortId,
  });
}

export function useRunTeamFormation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ cohortId, dto }: { cohortId: string; dto?: RunTeamFormationDto }) =>
      api.post<TeamFormationPreview>(`/admin/cohorts/${cohortId}/matching/formation/run`, dto || {}),
    onSuccess: (data) => {
      queryClient.setQueryData(teamFormationKeys.preview(data.cohortId), data);
      queryClient.invalidateQueries({ queryKey: ["team-formation", "report", data.cohortId] });
      queryClient.invalidateQueries({
        queryKey: teamFormationKeys.participantStatus(data.cohortId),
      });
    },
  });
}

export function useFinalizeTeamFormation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ cohortId, dto }: { cohortId: string; dto?: FinalizeTeamFormationDto }) => {
      const result = await api.post<{ createdTeamCount: number; errors: string[] }>(
        `/admin/cohorts/${cohortId}/matching/formation/finalize`,
        dto || {}
      );
      return { ...result, cohortId };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: teamFormationKeys.preview(data.cohortId) });
      queryClient.invalidateQueries({ queryKey: ["team-formation", "report", data.cohortId] });
      queryClient.invalidateQueries({
        queryKey: teamFormationKeys.participantStatus(data.cohortId),
      });
      queryClient.invalidateQueries({ queryKey: ["teams"] });
      queryClient.invalidateQueries({ queryKey: ["cohorts"] });
    },
  });
}

export function useClearTeamFormationPreview() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (cohortId: string) => {
      await api.delete(`/admin/cohorts/${cohortId}/matching/formation/preview`);
      return cohortId;
    },
    onSuccess: (cohortId) => {
      queryClient.setQueryData(teamFormationKeys.preview(cohortId), null);
      queryClient.invalidateQueries({ queryKey: ["team-formation", "report", cohortId] });
    },
  });
}

export function useFormationDefaults(cohortId: string) {
  return useQuery({ queryKey: ['formation-defaults', cohortId], enabled: !!cohortId,
    queryFn: () => api.get<{ settings: FormationSettings; updatedAt: string }>(`/admin/cohorts/${cohortId}/matching/formation/defaults`) });
}
export function useSaveFormationDefaults(cohortId: string) {
  const client = useQueryClient();
  return useMutation({ mutationFn: (body: { config: FormationSettings; expectedUpdatedAt: string }) => api.patch<{ settings: FormationSettings; updatedAt: string }>(`/admin/cohorts/${cohortId}/matching/formation/defaults`, body),
    onSuccess: data => { client.setQueryData(['formation-defaults', cohortId], data); client.setQueryData(teamFormationKeys.preview(cohortId), null); client.invalidateQueries({ queryKey: ['team-formation', 'report', cohortId] }); client.invalidateQueries({ queryKey: ['cohorts'] }); } });
}
