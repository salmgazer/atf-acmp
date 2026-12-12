"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Building2, ExternalLink, FileText, GitBranch, Search, Users } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { PartnerLayout } from "@/components/layouts";
import { PartnerPagination } from "@/components/partners/pagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useBriefs } from "@/lib/api/hooks/use-briefs";
import { useCurrentPartner } from "@/lib/api/hooks/use-organizations";
import { useDebounce } from "@/lib/hooks/use-debounce";
import { useTeams, type Team, type TeamStatus } from "@/lib/api/hooks/use-teams";
import { cn } from "@/lib/utils";

const teamStatuses: Record<TeamStatus, { label: string; color: string }> = {
  forming: { label: "Forming", color: "bg-muted text-muted-foreground" },
  active: { label: "Active", color: "bg-blue-500/10 text-blue-700 dark:text-blue-300" },
  submitted: { label: "Submitted", color: "bg-violet-500/10 text-violet-700 dark:text-violet-300" },
  evaluated: { label: "Evaluated", color: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  disqualified: { label: "Disqualified", color: "bg-red-500/10 text-red-700 dark:text-red-300" },
};

function TeamRow({ team }: { team: Team }) {
  const status = teamStatuses[team.status];
  return (
    <li className="grid min-w-0 gap-3 px-4 py-4 sm:px-5 md:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] md:gap-5">
      <div className="flex min-w-0 items-start gap-3">
        <span className="hidden size-10 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground sm:grid"><Users aria-hidden className="size-5" /></span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="break-words font-bold tracking-tight">{team.name}</h2>
            <span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold", status.color)}>{status.label}</span>
          </div>
          {team.description && <p className="mt-1 line-clamp-2 break-words text-sm text-muted-foreground">{team.description}</p>}
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>{team.memberCount} {team.memberCount === 1 ? "member" : "members"}</span>
            {team.mentor && <span>Mentor {team.mentor.firstName} {team.mentor.lastName}</span>}
            <span>Updated {formatDistanceToNow(new Date(team.updatedAt), { addSuffix: true })}</span>
          </div>
        </div>
      </div>
      <div className="min-w-0 space-y-2.5">
        {team.brief && (
          <Link href={`/partners/briefs/${team.brief.id}`} className="flex min-w-0 items-start gap-2 rounded-xl bg-muted/55 px-3 py-2 text-sm font-semibold hover:text-primary hover:underline">
            <FileText aria-hidden className="mt-0.5 size-4 shrink-0" /> <span className="min-w-0 break-words">{team.brief.title}</span>
          </Link>
        )}
        {team.githubRepoUrl && (
          <a href={team.githubRepoUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
            <GitBranch aria-hidden className="size-4" /> GitHub repository <ExternalLink aria-hidden className="size-3" />
          </a>
        )}
      </div>
    </li>
  );
}

function TeamsContent({ initialBriefId }: { initialBriefId: string }) {
  const organization = useCurrentPartner();
  const partner = organization.data;
  const organizationId = partner?.id ?? "";
  const [status, setStatus] = useState<TeamStatus | "all">("all");
  const [briefId, setBriefId] = useState(initialBriefId);
  const [search, setSearch] = useState("");
  const searchQuery = useDebounce(search.trim(), 250);
  const [page, setPage] = useState(1);
  const briefs = useBriefs({ organizationId, status: "approved", limit: 100 });
  const teams = useTeams({
    organizationId,
    status: status === "all" ? undefined : status,
    briefId: briefId === "all" ? undefined : briefId,
    search: searchQuery || undefined,
    page,
    limit: 20,
  }, Boolean(organizationId));
  const filtersActive = status !== "all" || briefId !== "all" || Boolean(search.trim());
  const briefOptions = briefs.data?.data ?? [];

  return (
    <div className="space-y-5">
      <PortalPageHeader title="Teams" description="Track the teams working on your organization’s briefs." />
      {organization.isPending ? <PortalPageState loading title="Loading your partner account…" /> :
        organization.isError || !partner ? <PortalPageState title="Couldn’t load your partner account" retry={() => void organization.refetch()} /> :
        !partner.cohort ? <PortalPageState icon={Building2} title="No cohort assigned" description="Teams will appear after your organization joins a challenge cohort and its briefs are assigned." /> :
        <section aria-label="Assigned teams" className="min-w-0 rounded-2xl border bg-card shadow-sm">
          <div className="flex flex-wrap items-center gap-2.5 border-b p-3 sm:p-4">
            <div className="relative min-w-0 basis-full sm:max-w-sm sm:flex-1 sm:basis-56">
              <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input aria-label="Search teams" placeholder="Search teams…" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} className="h-10 pl-9" />
            </div>
            <Select value={status} onValueChange={(value: TeamStatus | "all") => { setStatus(value); setPage(1); }}>
              <SelectTrigger aria-label="Team status" className="h-10 w-full min-w-0 sm:w-auto"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {Object.entries(teamStatuses).map(([value, item]) => <SelectItem key={value} value={value}>{item.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={briefId} onValueChange={(value) => { setBriefId(value); setPage(1); }}>
              <SelectTrigger aria-label="Filter by brief" className="h-10 w-full min-w-0 max-w-full sm:w-auto sm:max-w-64"><SelectValue /></SelectTrigger>
              <SelectContent className="max-w-[min(85vw,25rem)]">
                <SelectItem value="all">All briefs</SelectItem>
                {briefId !== "all" && !briefOptions.some((brief) => brief.id === briefId) && <SelectItem value={briefId}>Selected brief</SelectItem>}
                {briefOptions.map((brief) => <SelectItem key={brief.id} value={brief.id} className="whitespace-normal">{brief.title}</SelectItem>)}
              </SelectContent>
            </Select>
            {filtersActive && <Button size="sm" variant="ghost" onClick={() => { setStatus("all"); setBriefId("all"); setSearch(""); setPage(1); }}>Clear filters</Button>}
          </div>
          {briefs.isError && <div role="alert" className="flex flex-wrap items-center gap-3 border-b px-4 py-2 text-sm">Couldn’t load the brief filter. <Button size="sm" variant="outline" onClick={() => void briefs.refetch()}>Try again</Button></div>}
          {teams.isPending ? <p role="status" className="p-5 text-sm text-muted-foreground">Loading teams…</p> :
            teams.isError ? <div role="alert" className="flex flex-wrap items-center gap-3 p-5 text-sm">Couldn’t load teams. <Button size="sm" variant="outline" onClick={() => void teams.refetch()}>Try again</Button></div> :
            <>
              {teams.data.data.length > 0 ? (
                <>
                  <p className="border-b px-4 py-2.5 text-xs font-semibold text-muted-foreground sm:px-5">{teams.data.total} {teams.data.total === 1 ? "team" : "teams"}</p>
                  <ul className="divide-y">{teams.data.data.map((team) => <TeamRow key={team.id} team={team} />)}</ul>
                </>
              ) : (
                <div className="space-y-2 p-5 sm:p-7">
                  <h2 className="font-bold">No teams found</h2>
                  <p className="text-sm text-muted-foreground">{filtersActive ? "Try a different search or filter." : "Teams will appear here when they’re assigned to one of your briefs."}</p>
                </div>
              )}
              <PartnerPagination page={page} totalPages={teams.data.totalPages} onChange={setPage} />
            </>}
        </section>}
    </div>
  );
}

function TeamsWithFilters() {
  const briefId = useSearchParams().get("briefId") || "all";
  return <TeamsContent key={briefId} initialBriefId={briefId} />;
}

export default function PartnerTeamsPage() {
  return (
    <ProtectedRoute portal="partner"><PartnerLayout>
      <Suspense fallback={<PortalPageState loading title="Loading teams…" />}><TeamsWithFilters /></Suspense>
    </PartnerLayout></ProtectedRoute>
  );
}
