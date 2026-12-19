"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronLeft, ChevronRight, Loader2, Lock, Trophy } from "lucide-react";
import { normalizeTeamCountry } from "@acmp/shared";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { ParticipantLayout } from "@/components/layouts";
import { LeaderboardFilters, LeaderboardTable } from "@/components/leaderboard";
import { Button } from "@/components/ui/button";
import { usePublicLeaderboard, useTeamRank, type LeaderboardEntry } from "@/lib/api/hooks/use-leaderboard";
import { useCurrentParticipant } from "@/lib/api/hooks/use-participants";
import { useMyTeam } from "@/lib/api/hooks/use-teams";
import { useVerticals } from "@/lib/api/hooks/use-verticals";

const PAGE_SIZE = 20;

type Filters = { verticalId?: string; country?: string };

function LeaderboardContent() {
  const participant = useCurrentParticipant();
  const cohortId = participant.data?.cohortId;
  const overall = usePublicLeaderboard({ cohortId: cohortId ?? "", limit: PAGE_SIZE });
  const leaderboard = overall.data;

  return (
    <ParticipantLayout>
      <div className="space-y-5 pb-6 sm:space-y-6 sm:pb-8">
        <header className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Leaderboard</h1>
          {leaderboard?.meta.cohortName && (
            <p className="text-sm text-muted-foreground">{leaderboard.meta.cohortName}</p>
          )}
        </header>

        {participant.isLoading || overall.isLoading ? (
          <p role="status" className="flex items-center gap-2 rounded-2xl border bg-card p-5 text-sm text-muted-foreground">
            <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> Loading standings…
          </p>
        ) : participant.isError || overall.isError ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5 text-sm">
            <p>Could not load the leaderboard.</p>
            <Button variant="outline" onClick={() => void (participant.isError ? participant.refetch() : overall.refetch())}>Try again</Button>
          </div>
        ) : !cohortId || !participant.data ? (
          <LeaderboardNotice title="No challenge cohort" description="The leaderboard is available once you’re enrolled in a cohort." />
        ) : leaderboard?.meta.isPublic ? (
          <CohortStandings
            key={cohortId}
            cohortId={cohortId}
            participantId={participant.data.id}
            cohortCountries={participant.data.cohort?.countries}
            firstPage={leaderboard.entries}
            overallTotal={leaderboard.meta.total}
            showScores={leaderboard.meta.showScores}
          />
        ) : (
          <LeaderboardNotice
            title="Standings haven’t been published"
            description="Your cohort’s rankings will appear here when ATF publishes the leaderboard."
            privateBoard
          />
        )}
      </div>
    </ParticipantLayout>
  );
}

function CohortStandings({ cohortId, participantId, cohortCountries = [], firstPage, overallTotal, showScores }: {
  cohortId: string;
  participantId: string;
  cohortCountries?: string[];
  firstPage: LeaderboardEntry[];
  overallTotal: number;
  showScores: boolean;
}) {
  const [filters, setFilters] = useState<Filters>({});
  const [page, setPage] = useState(0);
  const standingsTitle = useRef<HTMLHeadingElement>(null);
  const isFiltered = !!(filters.verticalId || filters.country);
  const useOverall = page === 0 && !isFiltered;
  const offset = PAGE_SIZE * page;

  const { data: verticals } = useVerticals(cohortId);
  const { data: memberTeam } = useMyTeam(participantId);
  const team = memberTeam?.cohortId === cohortId
    && memberTeam.members?.some(member => member.participantId === participantId && member.status === "confirmed")
    ? memberTeam : undefined;
  const visibleRank = firstPage.find(entry => entry.teamId === team?.id)?.rank;
  const { data: rank } = useTeamRank(cohortId, visibleRank === undefined && overallTotal > 0 ? team?.id ?? "" : "");

  const results = usePublicLeaderboard({
    cohortId: useOverall ? "" : cohortId,
    ...filters,
    limit: PAGE_SIZE,
    offset,
  });
  const entries = useOverall ? firstPage : results.data?.entries ?? [];
  const total = useOverall ? overallTotal : results.data?.meta.total;
  const pageCount = total === undefined ? null : Math.max(1, Math.ceil(total / PAGE_SIZE));
  const scoresVisible = showScores && (useOverall || results.data?.meta.showScores === true);
  const filteredHidden = !useOverall && results.data?.meta.isPublic === false;
  const countries = [...new Set([
    ...cohortCountries.map(normalizeTeamCountry),
    ...firstPage.map(({ country }) => country ?? ""),
    filters.country ?? "",
  ].filter(Boolean))].sort((a, b) => a.localeCompare(b));

  useEffect(() => {
    if (!filteredHidden && pageCount !== null && page >= pageCount) setPage(pageCount - 1);
  }, [filteredHidden, page, pageCount]);

  const changeFilters = (next: Filters) => {
    setFilters(next);
    setPage(0);
  };

  const goToPage = (nextPage: number) => {
    setPage(nextPage);
    standingsTitle.current?.focus({ preventScroll: true });
    standingsTitle.current?.scrollIntoView({ block: "start" });
  };

  const teamRank = visibleRank ?? rank?.rank;
  const rankTotal = visibleRank !== undefined ? overallTotal : rank?.totalTeams;

  if (filteredHidden) {
    return <LeaderboardNotice title="Standings haven’t been published" description="Your cohort’s rankings will appear here when ATF publishes the leaderboard." privateBoard />;
  }

  return (
    <>
      {team && teamRank != null && (
        <section aria-label="Your team’s overall standing" className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-primary/20 bg-sidebar-accent/40 p-4 sm:gap-x-5 sm:p-5">
          <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-sidebar-accent text-sidebar-accent-foreground">
            <Trophy aria-hidden className="size-6" />
          </span>
          <div className="min-w-0 flex-1 basis-36">
            <h2 className="text-sm font-semibold text-muted-foreground">Your team’s overall standing</h2>
            <Link href="/participant/team" className="mt-1 inline-flex max-w-full items-center gap-1.5 rounded text-base font-bold tracking-tight hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              <span className="[overflow-wrap:anywhere]">{team.name}</span>
              <ArrowUpRight aria-hidden className="size-4 shrink-0 text-sidebar-accent-foreground" />
            </Link>
          </div>
          <div className="flex items-baseline gap-2 pl-1">
            <p className="text-3xl font-bold tracking-tight text-sidebar-accent-foreground tabular-nums">#{teamRank.toLocaleString()}</p>
            <p className="text-sm text-muted-foreground">of {rankTotal?.toLocaleString()} teams</p>
          </div>
        </section>
      )}

      <section aria-labelledby="standings-title" className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="space-y-3.5 border-b px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
            <h2 id="standings-title" ref={standingsTitle} tabIndex={-1} className="scroll-mt-4 text-lg font-bold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring">Team standings</h2>
            {total !== undefined && (
              <p role="status" className="text-sm text-muted-foreground">
                {total.toLocaleString()} {total === 1 ? "team" : "teams"}{isFiltered ? " found" : " ranked"}
              </p>
            )}
          </div>
          <LeaderboardFilters
            className="grid grid-cols-2 gap-2 sm:flex [&>button[role=combobox]]:w-full sm:[&>button[role=combobox]]:w-44"
            verticals={verticals ?? []}
            countries={countries}
            selectedVertical={filters.verticalId}
            selectedCountry={filters.country}
            onVerticalChange={verticalId => changeFilters({ ...filters, verticalId })}
            onCountryChange={country => changeFilters({ ...filters, country })}
            onReset={() => changeFilters({})}
          />
        </div>

        {!useOverall && results.isError ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 p-5 text-sm">
            <p>Could not load these standings.</p>
            <Button variant="outline" onClick={() => void results.refetch()}>Try again</Button>
          </div>
        ) : (
          <LeaderboardTable
            participantView
            entries={entries}
            showScores={scoresVisible}
            highlightTeamId={team?.id}
            loading={!useOverall && results.isLoading}
            emptyMessage={isFiltered ? "No teams match these filters." : undefined}
          />
        )}

        {((total ?? 0) > PAGE_SIZE || page > 0) && (
          <nav aria-label="Standings pages" className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 sm:px-5">
            <p className="text-sm text-muted-foreground">
              {total === undefined ? `Page ${page + 1}` : entries.length > 0 ? `${(offset + 1).toLocaleString()}–${(offset + entries.length).toLocaleString()} of ${total.toLocaleString()}` : `${total.toLocaleString()} teams`}
            </p>
            <div className="flex gap-2">
              <Button variant="outline" size="icon" aria-label="Previous standings page" disabled={page === 0} onClick={() => goToPage(page - 1)}>
                <ChevronLeft aria-hidden />
              </Button>
              <Button variant="outline" size="icon" aria-label="Next standings page" disabled={total === undefined || offset + PAGE_SIZE >= total} onClick={() => goToPage(page + 1)}>
                <ChevronRight aria-hidden />
              </Button>
            </div>
          </nav>
        )}
      </section>
    </>
  );
}

function LeaderboardNotice({ title, description, privateBoard }: { title: string; description: string; privateBoard?: boolean }) {
  const Icon = privateBoard ? Lock : Trophy;
  return (
    <section className="space-y-2 rounded-2xl border bg-card p-5 shadow-sm sm:p-7">
      <span className="mb-3 grid size-10 place-items-center rounded-xl bg-muted text-muted-foreground">
        <Icon aria-hidden className="size-5" />
      </span>
      <h2 className="text-lg font-bold tracking-tight">{title}</h2>
      <p className="text-sm text-muted-foreground">{description}</p>
    </section>
  );
}

export default function ParticipantLeaderboardPage() {
  return (
    <ProtectedRoute portal="participant">
      <LeaderboardContent />
    </ProtectedRoute>
  );
}
