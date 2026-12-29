"use client";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { ParticipantLayout } from "@/components/layouts";
import { StageLeaderboard } from "@/components/leaderboard/stage-leaderboard";
import { Button } from "@/components/ui/button";
import { useCurrentParticipant } from "@/lib/api/hooks/use-participants";
import { useMyTeam } from "@/lib/api/hooks/use-teams";

function Content() {
  const participant = useCurrentParticipant();
  const { data: memberTeam } = useMyTeam(participant.data?.id || "");
  const person = participant.data;
  const team = memberTeam?.cohortId === person?.cohortId && memberTeam?.members?.some(m => m.participantId === person?.id && m.status === "confirmed") ? memberTeam : undefined;
  return <ParticipantLayout><div className="space-y-6 pb-8"><header><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Leaderboard</h1><p className="mt-1 text-sm text-muted-foreground">Your team’s standing at each evaluated stage of the programme.</p></header>{participant.isError ? <div role="alert"><p>Could not load the leaderboard.</p><Button variant="outline" onClick={()=>void participant.refetch()}>Try again</Button></div> : participant.isLoading ? <p role="status">Loading standings…</p> : person?.cohortId ? <StageLeaderboard key={person.cohortId} cohortId={person.cohortId} ownTeam={team} /> : <p className="rounded-2xl border bg-card p-6 text-sm text-muted-foreground">The leaderboard is available once you’re enrolled in a cohort.</p>}</div></ParticipantLayout>;
}
export default function Page() {return <ProtectedRoute portal="participant"><Content /></ProtectedRoute>;}
