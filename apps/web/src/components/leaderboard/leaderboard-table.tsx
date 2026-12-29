"use client";

import Link from "next/link";
import { Trophy } from "lucide-react";
import { normalizeTeamCountry } from "@acmp/shared";
import { cn } from "@/lib/utils";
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
export function LeaderboardTable({ entries, showScores, showStageScores, loading, className, participantView, highlightTeamId, emptyMessage }: LeaderboardTableProps) {
  if (loading) return <p role="status" className="p-8 text-center text-sm text-muted-foreground">Loading standings…</p>;
  if (!entries.length) return <div className="grid justify-items-center gap-2 px-4 py-12 text-center"><Trophy aria-hidden className="mb-2 size-8 text-muted-foreground" /><p className="font-semibold">{emptyMessage || "No teams to show yet"}</p><p className="text-sm text-muted-foreground">Published stage results will appear here.</p></div>;
  return <div className={cn("overflow-x-auto", className)}><table aria-label="Team rankings" className="w-full text-sm">
    <thead className="border-y bg-muted/40 text-xs text-muted-foreground"><tr>
      <th scope="col" className="w-16 px-3 py-3 text-center font-medium">Position</th>
      <th scope="col" className="px-3 py-3 text-left font-medium">Team</th>
      <th scope="col" className="hidden px-4 py-3 text-left font-medium lg:table-cell">Vertical</th>
      <th scope="col" className="hidden px-4 py-3 text-left font-medium lg:table-cell">Country</th>
      <th scope="col" className="hidden px-4 py-3 text-center font-medium lg:table-cell">Members</th>
      {showStageScores && entries[0].stageScores.map(s => <th key={s.stageId} className="px-4 py-3 text-right font-medium">{s.stageName}</th>)}
      {showScores && <th scope="col" className="px-3 py-3 text-right font-medium sm:px-5">Score</th>}
    </tr></thead><tbody className="divide-y divide-border/60">{entries.map(entry => <tr key={entry.teamId} className={cn("motion-safe:transition-colors hover:bg-muted/30", entry.teamId === highlightTeamId && "bg-emerald-500/5")}>
      <td className="px-2 py-4 text-center"><span aria-label={entry.rank == null ? "Not ranked yet" : `Position ${entry.rank}`} className={cn("inline-grid min-h-8 min-w-8 place-items-center rounded-lg px-1 text-sm font-bold tabular-nums", entry.rank === 1 ? "bg-amber-500/10 text-amber-700 dark:text-amber-300" : entry.rank != null && entry.rank <= 3 ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "text-muted-foreground")}>{entry.rank ?? "—"}</span></td>
      <th scope="row" className="px-3 py-4 text-left"><div className="flex flex-wrap items-center gap-2 font-semibold [overflow-wrap:anywhere]">{participantView ? entry.teamName : <Link href={`/staff/teams/${entry.teamId}`} className="hover:underline">{entry.teamName}</Link>}{entry.teamId === highlightTeamId && <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">Your team</span>}</div><p className="mt-1 text-xs font-normal text-muted-foreground lg:hidden">{[entry.verticalName, normalizeTeamCountry(entry.country), `${entry.memberCount} members`].filter(Boolean).join(" · ")}</p>{entry.resultStatus === "awaiting_result" && <p className="mt-1.5 text-xs font-normal text-muted-foreground">Awaiting published result</p>}</th>
      <td className="hidden px-4 py-4 text-muted-foreground lg:table-cell">{entry.verticalName}</td><td className="hidden px-4 py-4 text-muted-foreground lg:table-cell">{normalizeTeamCountry(entry.country) || "—"}</td><td className="hidden px-4 py-4 text-center tabular-nums text-muted-foreground lg:table-cell">{entry.memberCount}</td>
      {showStageScores && entry.stageScores.map(s => <td key={s.stageId} className="px-4 py-4 text-right tabular-nums">{s.score == null ? "—" : s.score.toFixed(2)}</td>)}
      {showScores && <td className="px-3 py-4 text-right tabular-nums sm:px-5">{entry.finalScore == null ? <span className="text-muted-foreground">—</span> : <span className="font-semibold text-emerald-700 dark:text-emerald-300">{entry.finalScore.toFixed(2)}<span className="ml-1 hidden text-xs font-normal text-muted-foreground sm:inline">/100</span></span>}</td>}
    </tr>)}</tbody></table></div>;
}
