"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ParticipantBriefUndertakingStatus } from "@acmp/shared";
import { api } from "@/lib/api/client";
import { participantKeys, type Participant } from "./use-participants";

export function useAcceptBriefUndertaking() {
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (status: ParticipantBriefUndertakingStatus) => api.post<ParticipantBriefUndertakingStatus>("/brief-undertakings/me", {
      assignmentId: status.assignment!.id, briefId: status.assignment!.briefId,
      documentVersion: status.documentVersion, documentSha256: status.documentSha256,
      ageConfirmed: true, informationConfirmed: true, termsAccepted: true,
    }),
    onSuccess: status => {
      cache.setQueryData<Participant>(participantKeys.current(), person => person ? { ...person, briefUndertaking: status } : person);
      void cache.invalidateQueries();
    },
    onError: () => { void cache.invalidateQueries({ queryKey: participantKeys.current() }); },
  });
}

export interface TeamUndertakingStatus {
  assignmentId: string | null; briefId: string | null; briefTitle: string | null; documentVersion: string;
  members: { participantId: string; name: string; acceptedAt: string | null; acceptedName: string | null }[];
  history: { id: string; participantId: string; participantName: string; briefId: string; briefTitle: string; assignmentId: string; acceptedAt: string; documentVersion: string }[];
}

export function useTeamUndertakings(teamId: string) {
  return useQuery({ queryKey: ["brief-undertakings", "team", teamId], queryFn: () => api.get<TeamUndertakingStatus>(`/admin/brief-undertakings/teams/${teamId}`), enabled: !!teamId, refetchInterval: 30000 });
}
