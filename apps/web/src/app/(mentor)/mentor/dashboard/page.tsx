"use client";

import Link from "next/link";
import { format } from "date-fns";
import { ArrowRight, CalendarDays, Clock3, ClipboardList, Users } from "lucide-react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { MentorLayout } from "@/components/layouts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useMyMentorProfile, useMyMentorSessions, useMyMentorTeams, useMyScheduledSessions } from "@/lib/api/hooks/use-mentors";
import { useAuthStore } from "@/lib/stores/auth-store";

function DashboardContent() {
  const accountName = useAuthStore((state) => state.user?.firstName);
  const profile = useMyMentorProfile();
  const teams = useMyMentorTeams();
  const sessions = useMyMentorSessions();
  const calendar = useMyScheduledSessions();

  const requests = calendar.data?.filter((session) => session.status === "scheduled");
  const upcoming = calendar.data
    ?.filter((session) => session.status === "confirmed" && new Date(session.scheduledAt).getTime() >= Date.now())
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime())
    .slice(0, 3) ?? [];
  const recent = sessions.data?.slice(0, 3) ?? [];
  const loggedMinutes = sessions.data?.reduce((total, session) => total + session.durationMinutes, 0);
  const name = profile.data?.firstName || accountName;
  const stats = [
    { label: "Assigned teams", count: teams.data?.length, icon: Users, href: "/mentor/teams", capacity: profile.data?.maxTeams },
    { label: "Booking requests", count: requests?.length, icon: CalendarDays, href: "/mentor/calendar" },
    { label: "Sessions logged", count: sessions.data?.length, icon: ClipboardList, href: "#recent-sessions" },
    { label: "Hours logged", count: loggedMinutes === undefined ? undefined : Math.round(loggedMinutes / 6) / 10, icon: Clock3, href: "#recent-sessions" },
  ];

  return (
    <div className="space-y-5 sm:space-y-6">
      <header className="rounded-3xl border border-primary/15 bg-linear-to-br from-primary/10 via-card to-card p-5 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <h1 className="text-2xl font-bold tracking-tight [overflow-wrap:anywhere] sm:text-4xl">{name ? `Welcome back, ${name}` : "Mentor Dashboard"}</h1>
            <p className="text-sm leading-relaxed text-muted-foreground">Review session requests and keep track of the teams you’re mentoring.</p>
          </div>
          <Button asChild variant="outline"><Link href="/mentor/availability"><Clock3 aria-hidden className="size-4" /> Manage availability</Link></Button>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
        {stats.map(({ label, count, icon: Icon, href, capacity }) => (
          <Link key={label} href={href} className="group flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-2 rounded-2xl border bg-card p-3 shadow-sm hover:border-primary/30 motion-safe:transition-colors sm:flex-nowrap sm:p-4">
            <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary sm:size-10"><Icon aria-hidden className="size-4 sm:size-5" /></span>
            <div className="min-w-0">
              <p className="text-xs font-semibold leading-snug text-muted-foreground sm:text-sm">{label}</p>
              <p className="mt-1 text-xl font-bold leading-none tabular-nums sm:text-2xl">
                {count ?? "—"}{typeof capacity === "number" && <span className="ml-1 text-xs font-medium text-muted-foreground">/ {capacity}</span>}
              </p>
            </div>
          </Link>
        ))}
      </div>

      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
        <section aria-labelledby="upcoming-sessions" className="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5">
            <h2 id="upcoming-sessions" className="text-lg font-bold tracking-tight">Upcoming sessions</h2>
            <Button variant="ghost" size="sm" asChild><Link href="/mentor/calendar">View calendar <ArrowRight aria-hidden className="size-4" /></Link></Button>
          </div>
          {calendar.isPending ? <p role="status" className="p-5 text-sm text-muted-foreground">Loading bookings…</p> :
            calendar.isError ? <div role="alert" className="flex flex-wrap items-center gap-3 p-5 text-sm">Couldn’t load bookings. <Button size="sm" variant="outline" onClick={() => void calendar.refetch()}>Try again</Button></div> :
            <>
              {Boolean(requests?.length) && (
                <Link href="/mentor/calendar" className="flex items-center justify-between gap-3 border-b border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-900 hover:underline dark:text-amber-200 sm:px-5">
                  {requests?.length} {requests?.length === 1 ? "booking request needs" : "booking requests need"} a response
                  <ArrowRight aria-hidden className="size-4 shrink-0" />
                </Link>
              )}
              {upcoming.length ? (
                <ul className="divide-y">
                  {upcoming.map((session) => (
                    <li key={session.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold">{session.team?.name || "Mentoring session"}</p>
                        <p className="mt-1 text-xs text-muted-foreground">{format(new Date(session.scheduledAt), "EEE, MMM d · HH:mm O")} · {session.durationMinutes} min</p>
                      </div>
                      <Badge variant="secondary">Confirmed</Badge>
                    </li>
                  ))}
                </ul>
              ) : <p className="p-5 text-sm text-muted-foreground">No confirmed sessions coming up.</p>}
            </>}
        </section>

        <section aria-labelledby="assigned-teams" className="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5">
            <h2 id="assigned-teams" className="text-lg font-bold tracking-tight">Your teams</h2>
            <Button variant="ghost" size="sm" asChild><Link href="/mentor/teams">View teams <ArrowRight aria-hidden className="size-4" /></Link></Button>
          </div>
          {teams.isPending ? <p role="status" className="p-5 text-sm text-muted-foreground">Loading teams…</p> :
            teams.isError ? <div role="alert" className="flex flex-wrap items-center gap-3 p-5 text-sm">Couldn’t load teams. <Button size="sm" variant="outline" onClick={() => void teams.refetch()}>Try again</Button></div> :
            !teams.data.length ? <p className="p-5 text-sm text-muted-foreground">Your teams will appear here once you’re assigned.</p> :
            <ul className="divide-y">
              {teams.data.slice(0, 4).map((team) => (
                <li key={team.id}>
                  <Link href={`/mentor/teams/${team.id}`} className="group flex min-w-0 items-center justify-between gap-3 px-4 py-3 hover:bg-muted/60 motion-safe:transition-colors sm:px-5">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-semibold group-hover:underline">{team.name}</p>
                      <p className="mt-1 break-words text-xs text-muted-foreground">{team.brief?.title || "No brief assigned"}</p>
                    </div>
                    <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>}
        </section>
      </div>

      <section aria-labelledby="recent-sessions" className="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5">
          <h2 id="recent-sessions" className="text-lg font-bold tracking-tight">Recently logged sessions</h2>
          <Button variant="ghost" size="sm" asChild><Link href="/mentor/teams">Log a session <ArrowRight aria-hidden className="size-4" /></Link></Button>
        </div>
        {sessions.isPending ? <p role="status" className="p-5 text-sm text-muted-foreground">Loading logged sessions…</p> :
          sessions.isError ? <div role="alert" className="flex flex-wrap items-center gap-3 p-5 text-sm">Couldn’t load logged sessions. <Button size="sm" variant="outline" onClick={() => void sessions.refetch()}>Try again</Button></div> :
          recent.length ? (
            <ul className="divide-y">
              {recent.map((session) => (
                <li key={session.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm sm:px-5">
                  <Link href={`/mentor/teams/${session.teamId}`} className="break-words font-semibold hover:underline">{session.team?.name || "Mentoring session"}</Link>
                  <span className="text-xs text-muted-foreground">{format(new Date(session.sessionDate), "MMM d, yyyy")} · {session.durationMinutes} min</span>
                </li>
              ))}
            </ul>
          ) : <p className="p-5 text-sm text-muted-foreground">No sessions logged yet.</p>}
      </section>
    </div>
  );
}

export default function MentorDashboardPage() {
  return <ProtectedRoute portal="mentor"><MentorLayout><DashboardContent /></MentorLayout></ProtectedRoute>;
}
