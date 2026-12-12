"use client";

import { normalizeTeamCountry } from "@acmp/shared";
import { cn } from "@/lib/utils";
import { Trophy, Medal, Award } from "lucide-react";
import type { LeaderboardEntry } from "@/lib/api/hooks/use-leaderboard";

interface LeaderboardTableProps {
  entries: LeaderboardEntry[];
  showScores: boolean;
  showStageScores?: boolean;
  loading?: boolean;
  className?: string;
  participantView?: boolean;
  highlightTeamId?: string;
  emptyMessage?: string;
}

function RankBadge({ rank, participantView }: { rank: number; participantView?: boolean }) {
  if (participantView) {
    return (
      <span className={cn(
        "inline-grid min-h-8 min-w-8 place-items-center rounded-lg px-1.5 text-sm font-bold tabular-nums",
        rank === 1 ? "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200"
          : rank === 2 ? "bg-slate-100 text-slate-800 dark:bg-slate-400/20 dark:text-slate-200"
            : rank === 3 ? "bg-orange-100 text-orange-900 dark:bg-orange-500/20 dark:text-orange-200"
              : "text-muted-foreground"
      )}>
        {rank}
      </span>
    );
  }
  if (rank === 1) {
    return (
      <div className="flex items-center justify-center">
        <Trophy className="h-6 w-6 text-yellow-500" />
      </div>
    );
  }
  if (rank === 2) {
    return (
      <div className="flex items-center justify-center">
        <Medal className="h-6 w-6 text-gray-400" />
      </div>
    );
  }
  if (rank === 3) {
    return (
      <div className="flex items-center justify-center">
        <Award className="h-6 w-6 text-amber-600" />
      </div>
    );
  }
  return (
    <span className="font-semibold text-muted-foreground">#{rank}</span>
  );
}

function SkeletonRow() {
  return (
    <tr className="animate-pulse">
      <td className="px-4 py-3"><div className="h-4 w-8 rounded bg-muted" /></td>
      <td className="px-4 py-3"><div className="h-4 w-32 rounded bg-muted" /></td>
      <td className="px-4 py-3"><div className="h-4 w-24 rounded bg-muted" /></td>
      <td className="px-4 py-3"><div className="h-4 w-20 rounded bg-muted" /></td>
      <td className="px-4 py-3"><div className="h-4 w-12 rounded bg-muted" /></td>
    </tr>
  );
}

export function LeaderboardTable({
  entries,
  showScores,
  showStageScores = false,
  loading = false,
  className,
  participantView = false,
  highlightTeamId,
  emptyMessage,
}: LeaderboardTableProps) {
  const stageNames = entries.length > 0 
    ? entries[0].stageScores.map((s) => s.stageName)
    : [];

  if (loading && participantView) {
    return <p role="status" className="p-5 text-sm text-muted-foreground">Loading standings…</p>;
  }

  if (loading) {
    return (
      <div className={cn("overflow-x-auto rounded-lg border bg-card", className)}>
        <table className="w-full">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="px-4 py-3 text-left text-sm font-medium">Rank</th>
              <th className="px-4 py-3 text-left text-sm font-medium">Team</th>
              <th className="px-4 py-3 text-left text-sm font-medium">Vertical</th>
              <th className="px-4 py-3 text-left text-sm font-medium">Country</th>
              <th className="px-4 py-3 text-right text-sm font-medium">Score</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {[...Array(10)].map((_, i) => <SkeletonRow key={i} />)}
          </tbody>
        </table>
      </div>
    );
  }

  if (entries.length === 0 && participantView) {
    return (
      <div className="grid justify-items-center gap-2 px-4 py-10 text-center">
        <span className="grid size-10 place-items-center rounded-xl bg-muted text-muted-foreground">
          <Trophy aria-hidden className="size-5" />
        </span>
        <p className="font-semibold">{emptyMessage || "No rankings yet"}</p>
        {!emptyMessage && <p className="text-sm text-muted-foreground">Standings will appear here when results are available.</p>}
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <div className={cn("rounded-lg border bg-card p-8 text-center", className)}>
        <Trophy className="mx-auto h-12 w-12 text-muted-foreground" />
        <h3 className="mt-4 text-lg font-semibold">No Rankings Yet</h3>
        <p className="mt-2 text-muted-foreground">
          The leaderboard will be populated once evaluations are complete.
        </p>
      </div>
    );
  }

  const secondaryColumn = cn(participantView && "hidden lg:table-cell");

  return (
    <div className={cn("overflow-x-auto bg-card", !participantView && "rounded-lg border", className)}>
      <table aria-label={participantView ? "Team rankings" : undefined} className="w-full">
        <thead>
          <tr className="border-b bg-muted/45 text-muted-foreground">
            <th scope="col" className={cn("px-4 py-3 text-center text-sm font-medium w-16", participantView && "w-12 px-2 sm:w-16")}>Rank</th>
            <th scope="col" className={cn("px-4 py-3 text-left text-sm font-medium", participantView && "px-2 sm:px-4")}>Team</th>
            <th scope="col" className={cn("px-4 py-3 text-left text-sm font-medium", secondaryColumn)}>Vertical</th>
            <th scope="col" className={cn("px-4 py-3 text-left text-sm font-medium", secondaryColumn)}>Country</th>
            <th scope="col" className={cn("px-4 py-3 text-center text-sm font-medium", secondaryColumn)}>Members</th>
            {showStageScores && stageNames.map((name) => (
              <th scope="col" key={name} className="px-4 py-3 text-right text-sm font-medium">
                {name}
              </th>
            ))}
            {showScores && (
              <th scope="col" className={cn("px-4 py-3 text-right text-sm font-medium", participantView && "w-16 px-3 sm:w-20 sm:px-5")}>Score</th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y">
          {entries.map((entry) => {
            const isOwn = entry.teamId === highlightTeamId;
            const country = participantView ? normalizeTeamCountry(entry.country) : entry.country;
            return (
              <tr
                key={entry.teamId}
                className={cn(
                  "motion-safe:transition-colors",
                  isOwn ? "bg-sidebar-accent/70 hover:bg-sidebar-accent" : "hover:bg-muted/50",
                  !participantView && entry.rank <= 3 && "bg-gradient-to-r",
                  !participantView && entry.rank === 1 && "from-yellow-50 to-transparent dark:from-yellow-950/20",
                  !participantView && entry.rank === 2 && "from-gray-50 to-transparent dark:from-gray-800/20",
                  !participantView && entry.rank === 3 && "from-amber-50 to-transparent dark:from-amber-950/20"
                )}
              >
                <td className={cn("px-4 py-3 text-center", participantView && "px-2")}>
                  <RankBadge rank={entry.rank} participantView={participantView} />
                </td>
                <th scope="row" className={cn("px-4 py-3 text-left", participantView && "px-2 sm:px-4")}>
                  <div className={cn("flex flex-wrap items-baseline gap-x-2 gap-y-1 font-medium", participantView && "text-sm font-semibold [overflow-wrap:anywhere]")}>
                    <span>{entry.teamName}</span>
                    {isOwn && <span className="shrink-0 rounded-full bg-sidebar-accent px-2 py-0.5 text-xs font-semibold text-sidebar-accent-foreground">Your team</span>}
                  </div>
                  {participantView && (
                    <p className="mt-1 text-xs font-normal text-muted-foreground [overflow-wrap:anywhere] lg:hidden">
                      {[entry.verticalName, country, `${entry.memberCount} ${entry.memberCount === 1 ? "member" : "members"}`].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </th>
                <td className={cn("px-4 py-3 text-sm text-muted-foreground", secondaryColumn)}>{entry.verticalName}</td>
                <td className={cn("px-4 py-3 text-sm text-muted-foreground", secondaryColumn)}>{country || "—"}</td>
                <td className={cn("px-4 py-3 text-center text-sm text-muted-foreground", secondaryColumn)}>{entry.memberCount}</td>
                {showStageScores && entry.stageScores.map((ss) => (
                  <td key={ss.stageId} className="px-4 py-3 text-right text-sm">
                    {ss.score !== null ? ss.score.toFixed(1) : "—"}
                  </td>
                ))}
                {showScores && (
                  <td className={cn("px-4 py-3 text-right", participantView && "px-3 text-sm sm:px-5")}>
                    <span className={cn(
                      "font-semibold tabular-nums",
                      isOwn && "text-sidebar-accent-foreground",
                      !participantView && entry.rank === 1 && "text-yellow-600 dark:text-yellow-400",
                      !participantView && entry.rank === 2 && "text-gray-600 dark:text-gray-400",
                      !participantView && entry.rank === 3 && "text-amber-600 dark:text-amber-400"
                    )}>
                      {entry.finalScore.toFixed(1)}
                    </span>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
