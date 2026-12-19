"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, CalendarDays, FileText, Search, Users } from "lucide-react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { MentorLayout } from "@/components/layouts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import { useMyMentorTeams, useMyScheduledSessions } from "@/lib/api/hooks/use-mentors";

function TeamsContent() {
  const teams = useMyMentorTeams();
  const sessions = useMyScheduledSessions();
  const [search, setSearch] = useState("");
  const searchTerm = search.trim().toLowerCase();
  const now = Date.now();
  const sessionsByTeam = new Map<string, { total: number; upcoming: number }>();

  for (const session of sessions.data ?? []) {
    const counts = sessionsByTeam.get(session.teamId) ?? { total: 0, upcoming: 0 };
    counts.total++;
    if ((session.status === "scheduled" || session.status === "confirmed") && new Date(session.scheduledAt).getTime() >= now) counts.upcoming++;
    sessionsByTeam.set(session.teamId, counts);
  }

  const visibleTeams = (teams.data ?? []).filter((team) => [team.name, team.brief?.title, team.brief?.organization?.name]
    .some((value) => value?.toLowerCase().includes(searchTerm)));

  return (
    <div className="space-y-5 sm:space-y-6">
      <PortalPageHeader title="Your Teams" description="Review the teams you mentor, their briefs, and their sessions." action={
        <Button asChild variant="outline"><Link href="/mentor/calendar"><CalendarDays aria-hidden className="size-4" /> Calendar</Link></Button>
      } />

      {teams.isPending ? <PortalPageState loading title="Loading teams…" /> :
        teams.isError ? <PortalPageState icon={Users} title="Couldn’t load your teams" retry={() => void teams.refetch()} /> :
        teams.data.length === 0 ? <PortalPageState icon={Users} title="No teams yet" description="Teams will appear here once you’re connected to them." /> :
        <section aria-label="Mentored teams" className="rounded-2xl border bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b p-3 sm:p-4">
            <div className="relative w-full sm:max-w-sm">
              <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input aria-label="Search teams" placeholder="Search teams, briefs, or partners…" value={search} onChange={(event) => setSearch(event.target.value)} className="h-10 pl-9" />
            </div>
            <p className="px-1 text-xs font-semibold text-muted-foreground">{visibleTeams.length} {visibleTeams.length === 1 ? "team" : "teams"}</p>
          </div>

          {sessions.isError && <div role="alert" className="flex flex-wrap items-center gap-3 border-b px-4 py-3 text-sm">Couldn’t load session counts. <Button size="sm" variant="outline" onClick={() => void sessions.refetch()}>Try again</Button></div>}
          {visibleTeams.length === 0 ? (
            <div className="space-y-2 p-5">
              <h2 className="font-bold">No matching teams</h2>
              <Button size="sm" variant="outline" onClick={() => setSearch("")}>Clear search</Button>
            </div>
          ) : (
            <ul className="divide-y">
              {visibleTeams.map((team) => {
                const counts = sessionsByTeam.get(team.id);
                const members = team.members?.length ?? 0;
                return (
                  <li key={team.id}>
                    <Link href={`/mentor/teams/${team.id}`} className="group flex min-w-0 items-start gap-3 px-4 py-4 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring motion-safe:transition-colors sm:px-5">
                      <span className="hidden size-10 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground sm:grid"><Users aria-hidden className="size-5" /></span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="break-words font-bold tracking-tight group-hover:underline">{team.name}</h2>
                          <Badge variant="secondary" className="capitalize">{team.status.replaceAll("_", " ")}</Badge>
                        </div>
                        <p className="mt-1.5 flex items-start gap-1.5 break-words text-sm text-muted-foreground">
                          <FileText aria-hidden className="mt-0.5 size-4 shrink-0" /> <span className="min-w-0 [overflow-wrap:anywhere]">{team.brief?.title || "No brief assigned"}</span>
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          {team.brief?.organization?.name && <span>{team.brief.organization.name}</span>}
                          <span>{members} {members === 1 ? "member" : "members"}</span>
                          {sessions.data && <span>{counts?.total ?? 0} booked {counts?.total === 1 ? "session" : "sessions"}</span>}
                          {Boolean(counts?.upcoming) && <span className="font-semibold text-primary">{counts?.upcoming} upcoming</span>}
                        </div>
                      </div>
                      <ArrowRight aria-hidden className="mt-1 size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>}
    </div>
  );
}

export default function MentorTeamsPage() {
  return <ProtectedRoute portal="mentor"><MentorLayout><TeamsContent /></MentorLayout></ProtectedRoute>;
}
