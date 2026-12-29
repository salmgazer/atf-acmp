"use client";

import { useDeferredValue, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Clock3, Download, Loader2, Lock, Search, Trophy } from "lucide-react";
import { useAdminLeaderboard, usePublicLeaderboard, useTeamRank, useExportLeaderboard } from "@/lib/api/hooks/use-leaderboard";
import { useVerticals } from "@/lib/api/hooks/use-verticals";
import { Button } from "@/components/ui/button";
import { LeaderboardTable } from "./leaderboard-table";
import { LeaderboardFilters } from "./leaderboard-filters";
import { normalizeTeamCountry } from "@acmp/shared";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 20;
export function StageLeaderboard({ cohortId, staff = false, ownTeam }: { cohortId: string; staff?: boolean; ownTeam?: { id: string; name: string; competitionCountry?: string | null } }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const searchTerm = useDeferredValue(search);
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState<{country?: string; verticalId?: string}>({});
  const title = useRef<HTMLHeadingElement>(null);
  const useBoard = staff ? useAdminLeaderboard : usePublicLeaderboard;
  const seed = useBoard({ cohortId, limit: 1 });
  const stages = seed.data?.stages || [];
  const stageId = selected === "overall" ? undefined : selected || stages[0]?.id;
  const overall = selected === "overall" || !stageId;
  const params = { cohortId, stageId, search: searchTerm, ...filters, limit: PAGE_SIZE, offset: page * PAGE_SIZE };
  const results = useBoard(params);
  const globalRank = useTeamRank(cohortId, !overall && seed.data?.meta.isPublic && ownTeam ? ownTeam.id : "", stageId);
  const filteredRank = useTeamRank(cohortId, !overall && seed.data?.meta.isPublic && ownTeam && (filters.country || filters.verticalId) ? ownTeam.id : "", stageId, filters);
  const rank = filters.country || filters.verticalId ? filteredRank : globalRank;
  const ownCountry = normalizeTeamCountry(ownTeam?.competitionCountry) || globalRank.data?.country || undefined;
  const { data: verticals } = useVerticals(cohortId);
  const exporter = useExportLeaderboard();
  const data = results.data;
  const activeStage = stages.find(s => s.id === stageId);
  const hidden = !staff && (seed.data?.meta.isPublic === false || data?.meta.isPublic === false);
  const changeTab = (id: string) => { setSelected(id); setPage(0); };
  const changePage = (next: number) => { setPage(next); title.current?.focus({preventScroll:true}); };

  if (seed.isError) return <ErrorNotice retry={() => void seed.refetch()} />;
  if (seed.isLoading) return <p role="status" className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Loading standings…</p>;
  if (hidden) return <section className="rounded-2xl border bg-card p-7"><Lock aria-hidden className="mb-4 size-6 text-muted-foreground" /><h2 className="text-lg font-semibold">Standings haven’t been published</h2><p className="mt-2 text-sm text-muted-foreground">Your cohort’s rankings will appear here when ATF publishes the leaderboard.</p></section>;
  return <div className="space-y-5">
    <div role="tablist" aria-label="Leaderboard stages" className="flex gap-1 overflow-x-auto rounded-xl border bg-card p-1.5">{[...stages.map(s => ({id:s.id,label:`Stage ${s.number}: ${s.name}`})),{id:"overall",label:"Overall ranking"}].map(tab => <button key={tab.id} id={`leaderboard-tab-${tab.id}`} type="button" role="tab" aria-selected={overall ? tab.id === "overall" : tab.id === stageId} aria-controls="leaderboard-panel" tabIndex={(overall ? tab.id === "overall" : tab.id === stageId) ? 0 : -1} onKeyDown={e => {
      const tabs = [...stages.map(s=>s.id), "overall"], index = tabs.indexOf(tab.id);
      const next = e.key === "ArrowRight" ? tabs[(index+1)%tabs.length] : e.key === "ArrowLeft" ? tabs[(index-1+tabs.length)%tabs.length] : e.key === "Home" ? tabs[0] : e.key === "End" ? "overall" : null;
      if (next) { e.preventDefault(); changeTab(next); document.getElementById(`leaderboard-tab-${next}`)?.focus(); }
    }} onClick={() => changeTab(tab.id)} className={cn("shrink-0 rounded-lg px-4 py-2.5 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", (overall ? tab.id === "overall" : tab.id === stageId) ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>{tab.label}</button>)}</div>
    <section role="tabpanel" id="leaderboard-panel" aria-labelledby={`leaderboard-tab-${overall ? "overall" : stageId}`} className="space-y-5">
      {overall ? <div className="rounded-2xl border bg-card px-6 py-10 text-center sm:py-14"><span className="mx-auto grid size-12 place-items-center rounded-2xl bg-muted"><Clock3 aria-hidden className="size-6 text-muted-foreground" /></span><h2 className="mt-5 text-xl font-semibold">Overall ranking — calculation pending</h2><p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-muted-foreground">The programme-wide ranking formula has not been finalized. No overall score or position is calculated yet. Select a stage to view its published standings.</p></div> : <>
        {ownTeam && <section aria-label="Your team’s stage standing" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-5"><div className="flex items-center gap-3"><Trophy aria-hidden className="size-6 text-emerald-600" /><div><p className="text-xs font-medium text-muted-foreground">Your team · {activeStage?.name}{filters.country ? ` · ${filters.country}` : ""}</p><Link href="/participant/team" className="mt-1 block font-semibold hover:underline">{ownTeam.name}</Link></div></div><div className="text-right">{rank.isError ? <button onClick={() => void rank.refetch()} className="text-sm underline">Retry team standing</button> : rank.isLoading ? <p className="text-sm text-muted-foreground">Loading position…</p> : rank.data?.rank != null ? <><p className="text-2xl font-bold tabular-nums">#{rank.data.rank}</p><p className="text-xs text-muted-foreground">of {rank.data.totalTeams} evaluated teams{filters.country ? ` in ${filters.country}` : ""}{rank.data.finalScore != null ? ` · ${rank.data.finalScore.toFixed(2)}/100` : ""}</p></> : globalRank.data?.rank != null && filters.verticalId ? <p className="text-sm font-semibold">Your team is outside this filter</p> : <><p className="text-sm font-semibold">Awaiting published result</p><p className="mt-1 text-xs text-muted-foreground">Your team has no published score for this stage yet.</p></>}</div></section>}
        <section className="overflow-hidden rounded-2xl border bg-card shadow-sm"><div className="space-y-4 p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 ref={title} tabIndex={-1} className="text-lg font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">{activeStage?.name} standings</h2><p className="mt-1 text-xs leading-5 text-muted-foreground">Published results only. Equal scores share a position: 1, 1, 3. Teams awaiting results are not ranked.</p></div>{staff && <Button variant="outline" size="sm" disabled={!data?.entries.length || exporter.isPending} onClick={() => exporter.mutate(params)}><Download aria-hidden className="mr-2 size-4" />Export CSV</Button>}</div>
          <label className="relative block"><Search aria-hidden className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" /><input aria-label="Search by team name" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} placeholder="Search by team name…" className="h-10 w-full rounded-xl border bg-background pl-10 pr-3 text-sm outline-none focus:ring-2 focus:ring-ring" /></label>
          <div className="flex flex-wrap items-center justify-between gap-3"><LeaderboardFilters hideCountry={!staff} verticals={verticals || []} countries={seed.data?.countries || []} selectedVertical={filters.verticalId} selectedCountry={filters.country} onVerticalChange={verticalId => {setFilters(f=>({...f,verticalId}));setPage(0);}} onCountryChange={country=>{setFilters(f=>({...f,country}));setPage(0);}} onReset={()=>{setFilters({});setSearch("");setPage(0);}} className="flex flex-wrap gap-2" />{!staff && <Button variant={filters.country ? "secondary" : "outline"} size="sm" aria-pressed={!!filters.country} disabled={!ownTeam || !ownCountry} title={ownCountry ? `Show standings in ${ownCountry}` : "Your team needs a country before using this filter"} onClick={()=>{setFilters(f=>({...f,country:f.country?undefined:ownCountry}));setPage(0);}}>My team’s country{filters.country ? ` · ${filters.country}` : ""}</Button>}<p role="status" className="text-xs text-muted-foreground">{data ? `${data.meta.rankedTeams} evaluated · ${data.meta.totalTeams - data.meta.rankedTeams} awaiting results` : "Loading standings…"}</p></div>
        </div>{results.isError ? <ErrorNotice retry={()=>void results.refetch()} /> : <LeaderboardTable entries={data?.entries || []} showScores={data?.meta.showScores ?? false} participantView={!staff} highlightTeamId={ownTeam?.id} loading={results.isLoading} emptyMessage={search || filters.country || filters.verticalId ? "No teams match these filters." : undefined} />}
        {data && (data.meta.total > PAGE_SIZE || page > 0) && <nav aria-label="Standings pages" className="flex items-center justify-between gap-2 border-t p-4"><p className="text-xs text-muted-foreground">{data.entries.length ? `${page*PAGE_SIZE+1}–${page*PAGE_SIZE+data.entries.length} of ${data.meta.total}` : "No results on this page"}</p><div className="flex gap-2"><Button variant="outline" size="icon" aria-label="Previous standings page" disabled={!page} onClick={()=>changePage(page-1)}><ChevronLeft /></Button><Button variant="outline" size="icon" aria-label="Next standings page" disabled={(page+1)*PAGE_SIZE>=data.meta.total} onClick={()=>changePage(page+1)}><ChevronRight /></Button></div></nav>}
        </section>
      </>}
    </section>
  </div>;
}
function ErrorNotice({ retry }: { retry:()=>void }) {return <div role="alert" className="rounded-2xl border border-destructive/20 bg-card p-6"><p className="text-sm">Could not load the leaderboard.</p><Button onClick={retry} variant="outline" className="mt-3">Try again</Button></div>;}
