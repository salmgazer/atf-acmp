"use client";

import { useId, useState } from "react";
import Link from "next/link";
import {
  ArrowDownWideNarrow,
  ArrowRight,
  Building2,
  ChevronRight,
  FileText,
  ListFilter,
  Loader2,
  Play,
  Search,
  Users,
} from "lucide-react";
import { normalizeTeamCountry } from "@acmp/shared";
import { ParticipantLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { AssignedBriefCard } from "@/components/briefs/assigned-brief-card";
import { BriefPreview } from "@/components/briefs/brief-preview";
import { TeamBriefRejectionHistory } from "@/components/briefs/reject-assigned-brief";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { participantBriefScopeKey, useApprovedBriefs, type Brief } from "@/lib/api/hooks/use-briefs";
import { useCurrentParticipant } from "@/lib/api/hooks/use-participants";
import { useMyTeam } from "@/lib/api/hooks/use-teams";
import { useVerticals } from "@/lib/api/hooks/use-verticals";
import { useDebounce } from "@/lib/hooks/use-debounce";

function BriefCard({ brief }: { brief: Brief }) {
  const titleId = useId();
  const image = brief.imageUrls?.[0] || brief.videoThumbnailUrl;
  const country = normalizeTeamCountry(brief.problemCountry?.trim() || brief.organization?.country);
  const spotsLeft = brief.maxTeams - brief.teamsCount;

  return (
    <Dialog>
      <article aria-labelledby={titleId} className="group relative flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border bg-card shadow-sm motion-safe:transition-[border-color,box-shadow] hover:border-sidebar-accent-foreground/50 hover:shadow-md">
        {image && (
          <div className="relative aspect-[3/1] overflow-hidden border-b bg-muted">
            {/* Catalog images are supplied by partners. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image} alt="" loading="lazy" className="h-full w-full object-cover" />
          </div>
        )}
        <div className="flex flex-1 flex-col gap-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-muted/50 text-sidebar-foreground">
              {brief.videoUrl ? <Play aria-hidden="true" className="size-4" /> : <FileText aria-hidden="true" className="size-4" />}
            </span>
            {country && <Badge variant="outline" className="text-sidebar-foreground">{country}</Badge>}
          </div>
          <div className="space-y-1.5">
            <h3 id={titleId} className="text-base leading-snug font-semibold [overflow-wrap:anywhere]">{brief.title}</h3>
            {brief.organization?.name && (
              <p className="flex items-start gap-1.5 text-sm leading-snug text-muted-foreground">
                <Building2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span className="[overflow-wrap:anywhere]">{brief.organization.name}</span>
              </p>
            )}
          </div>
          {brief.vertical && <Badge variant="secondary" className="max-w-full self-start whitespace-normal">{brief.vertical.name}</Badge>}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t pt-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1.5 text-sidebar-foreground">
                <Users aria-hidden="true" className="size-4" />
                <span className="tabular-nums">{brief.teamsCount}/{brief.maxTeams} teams</span>
              </span>
              <span className={spotsLeft > 0 ? "text-xs font-semibold text-emerald-700 dark:text-emerald-300" : "text-xs font-semibold text-muted-foreground"}>
                {spotsLeft > 0 ? `${spotsLeft} ${spotsLeft === 1 ? "spot" : "spots"} left` : "Full"}
              </span>
            </div>
            <DialogTrigger asChild>
              <button type="button" aria-label={`Preview ${brief.title}`} className="inline-flex items-center gap-1 font-semibold text-sidebar-accent-foreground outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-sidebar-accent-foreground">
                Preview
                <ChevronRight aria-hidden="true" className="size-4 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" />
              </button>
            </DialogTrigger>
          </div>
        </div>
      </article>
      <BriefPreview brief={brief} country={country} />
    </Dialog>
  );
}

function BriefsContent() {
  const [search, setSearch] = useState("");
  const [selectedVerticalId, setSelectedVerticalId] = useState("");
  const debouncedSearch = useDebounce(search.trim(), 300);
  const participantQuery = useCurrentParticipant();
  const participant = participantQuery.data;
  const teamQuery = useMyTeam(participant?.id || "");
  const team = teamQuery.data;
  const isLoadingScope = participantQuery.isLoading || teamQuery.isLoading;
  const scopeFailed = !participant || (teamQuery.isError && team === undefined);
  const verticals = useVerticals(participant?.cohortId);
  const briefsQuery = useApprovedBriefs(
    isLoadingScope || scopeFailed ? "" : participant.cohortId,
    selectedVerticalId || undefined,
    debouncedSearch || undefined,
    participantBriefScopeKey(participant, team),
  );

  const hasBrief = !!team?.briefId;
  const briefs = briefsQuery.data?.filter(brief => brief.id !== team?.briefId) ?? [];
  const activeVerticals = verticals.data?.filter(vertical => vertical.isActive) ?? [];
  const isUpdating = briefsQuery.isFetching || search.trim() !== debouncedSearch;
  const hasFilters = !!(search || selectedVerticalId);

  function clearFilters() {
    setSearch("");
    setSelectedVerticalId("");
  }

  return (
    <ParticipantLayout>
      <div className="space-y-5 pb-8 sm:space-y-6 sm:pb-10">
        <header className="flex flex-wrap items-end justify-between gap-4 pt-1 sm:pt-3">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight sm:text-4xl">Briefs</h1>
            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
              {isLoadingScope || scopeFailed
                ? "Explore approved challenge briefs."
                : team
                  ? "Explore approved briefs from the countries represented by confirmed members of your team."
                  : "Explore approved briefs from your country."}
            </p>
          </div>
          {!isLoadingScope && !scopeFailed && !hasBrief && (
            <Button asChild className="min-h-11 rounded-lg bg-[#cf002d] text-white hover:bg-[#b60027] motion-reduce:transition-none">
              <Link href="/participant/briefs/rank">
                <ArrowDownWideNarrow aria-hidden="true" /> Rank Briefs
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          )}
        </header>

        {isLoadingScope ? (
          <p role="status" className="flex items-center gap-2 rounded-2xl border bg-card p-5 text-sm text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> Loading your briefs…
          </p>
        ) : scopeFailed ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5">
            <p className="text-sm">Could not load your participant or team details.</p>
            <Button variant="outline" onClick={() => { void participantQuery.refetch(); if (participant) void teamQuery.refetch(); }}>Try again</Button>
          </div>
        ) : (
          <>
            {team?.briefId && <AssignedBriefCard key={team.briefId} teamId={team.id} briefId={team.briefId} title={team.brief?.title} teamAuthored={team.briefPreference === "own"} />}
            {team && <TeamBriefRejectionHistory teamId={team.id} portal="participant" />}

            <section aria-labelledby="brief-catalogue-heading" className="space-y-4">
              <div className="rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h2 id="brief-catalogue-heading" className="text-lg font-semibold tracking-tight sm:text-xl">
                    {hasBrief ? "Explore other briefs" : "Browse briefs"}
                  </h2>
                  <p role="status" className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                    {isUpdating ? (
                      <><Loader2 aria-hidden="true" className="size-3.5 motion-safe:animate-spin" /> {briefsQuery.data ? "Updating results…" : "Loading results…"}</>
                    ) : !briefsQuery.isError && (
                      `${briefs.length} ${briefs.length === 1 ? "brief" : "briefs"}`
                    )}
                  </p>
                </div>
                <div className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(11rem,15rem)_auto]">
                  <div className="relative">
                    <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      aria-label="Search briefs"
                      type="search"
                      placeholder="Search briefs..."
                      className="pl-9"
                      value={search}
                      onChange={event => setSearch(event.target.value)}
                    />
                  </div>
                  <Select value={selectedVerticalId || "all"} onValueChange={value => setSelectedVerticalId(value === "all" ? "" : value)} disabled={verticals.isLoading}>
                    <SelectTrigger aria-label="Filter by sector" className="min-w-0 gap-2">
                      <ListFilter aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                      <SelectValue className="flex-1" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All sectors</SelectItem>
                      {activeVerticals.map(vertical => <SelectItem key={vertical.id} value={vertical.id}>{vertical.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {hasFilters && <Button variant="ghost" className="h-11 justify-self-start" onClick={clearFilters}>Clear filters</Button>}
                </div>
              </div>

              <div aria-busy={isUpdating}>
                {briefsQuery.isError ? (
                  <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5">
                    <p className="text-sm">Could not load the brief catalogue.</p>
                    <Button variant="outline" onClick={() => void briefsQuery.refetch()}>Try again</Button>
                  </div>
                ) : briefs.length > 0 ? (
                  <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {briefs.map(brief => <li key={brief.id} className="min-w-0"><BriefCard brief={brief} /></li>)}
                  </ul>
                ) : isUpdating ? (
                  <div aria-hidden="true" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {[1, 2, 3].map(index => (
                      <div key={index} className="space-y-3 rounded-2xl border bg-card p-5 motion-safe:animate-pulse">
                        <div className="size-9 rounded-lg bg-muted" />
                        <div className="h-4 w-4/5 rounded bg-muted" />
                        <div className="h-3 w-1/2 rounded bg-muted" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-2xl border bg-card p-6 text-center sm:p-9">
                    <div className="mx-auto grid size-10 place-items-center rounded-lg border bg-muted/50 text-muted-foreground">
                      <Search aria-hidden="true" className="size-5" />
                    </div>
                    <h3 className="mt-3 text-base font-semibold">{hasBrief ? "No other briefs found" : "No briefs found"}</h3>
                    <p className="mt-1.5 text-sm text-muted-foreground">
                      {hasFilters ? "Try another search or choose a different sector." : hasBrief ? "Your team’s brief is shown above." : "No approved briefs are available yet."}
                    </p>
                  </div>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </ParticipantLayout>
  );
}

export default function BriefsPage() {
  return (
    <ProtectedRoute portal="participant">
      <BriefsContent />
    </ProtectedRoute>
  );
}
