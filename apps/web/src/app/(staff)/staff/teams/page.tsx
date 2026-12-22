"use client";
import { ViewAsParticipant } from "@/components/participants/view-as-participant";
import { useAdminStageExtensions } from "@/lib/api/hooks/use-stage-extensions";
import { FormationSettingsPanel, FormationPolicySummary } from "@/components/teams/formation-settings";
import { TEAM_PROGRAMME_STAGES, TEAM_STAGE_STATES, TEAM_STAGE_STATE_OPTIONS, type TeamProgrammeStage, type TeamProgrammeProgress, BUILDER_STATUS_LABELS, type FormationSettings } from "@acmp/shared";
import { InactiveTeams } from "@/components/teams/staff-team-workflow";
import { FormationParticipantReport } from '@/components/teams/formation-participant-report';
import { useFormationReport } from '@/lib/api/hooks/use-formation-report';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

import { StaffOnly, useStaffPermission } from "@/components/auth/staff-only";
import { useRef, useState, useEffect } from "react";
import Link from "next/link";
import { CreateTeamDialog } from "@/components/teams/create-team-dialog";
import { StaffLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import {
  useTeams,
  useTeamStatistics,
  useAdminRemovalRequests,
  type Team,
} from "@/lib/api/hooks/use-teams";
import { useCohorts } from "@/lib/api/hooks/use-cohorts";
import { useParticipantStatistics } from "@/lib/api/hooks/use-participants";
import {
  useTeamFormationPreview,
  useRunTeamFormation,
  useFinalizeTeamFormation,
  useClearTeamFormationPreview,
} from "@/lib/api/hooks/use-matching";
import { useStaffCohortStore } from "@/lib/stores/staff-cohort-store";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Search,
  Users,
  CheckCircle,
  Eye,
  Loader2,
  SlidersHorizontal,
  X,
  UserMinus,
  Download,
  Wand2,
  UserPlus,
  FileText,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api/client";
import { format } from "date-fns";

function TeamRow({ team }: { team: Team }) {
  const lead = team.members?.find(member => member.role === "lead" && member.status === "confirmed" && member.participant);
  const confirmedCount = team.members?.filter(member => member.status === "confirmed").length ?? team.memberCount ?? 0;
  const pendingCount = team.members?.filter(member => member.status === "pending").length || 0;
  const progress = team.programme;

  return (
    <tr className="border-b border-border/50 hover:bg-muted transition-colors">
      <td className="p-4">
        <div>
          <Link
            href={`/staff/teams/${team.id}`}
            className="font-medium text-foreground hover:underline"
          >
            {team.name}
          </Link>
          <p className="text-xs text-muted-foreground mt-0.5">
            Code: {team.inviteCode}
          </p>
          {team.recruitmentOpen === false && <Badge variant="outline" className="mt-1">Team complete</Badge>}
        </div>
      </td>
      <td className="p-4">
        <div className="flex items-center gap-1.5 text-muted-foreground">
          <Users className="h-4 w-4 text-muted-foreground" />
          <span>{confirmedCount} confirmed</span>
        </div>
        {pendingCount > 0 && <p className="mt-1 text-xs text-muted-foreground">{pendingCount} pending</p>}
      </td>
      <td className="p-4">
        {team.brief ? (
          <div className="max-w-[200px]">
            <p className="text-sm font-medium text-foreground truncate">{team.brief.title}</p>
            {team.brief.organization && (
              <p className="text-xs text-muted-foreground truncate">
                {team.brief.organization.name}
              </p>
            )}
          </div>
        ) : (
          <span className="text-muted-foreground text-sm">{team.briefPreference === "own" ? "Creating own brief" : "Not assigned"}</span>
        )}
      </td>
      <td className="p-4">
        <div className="min-w-[190px] space-y-1.5">
          <Badge variant="outline" className={progress?.key === 'completed' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-blue-500/20 bg-blue-500/5 text-blue-700 dark:text-blue-300'}>
            {progress ? `${progress.number ? `${progress.number}. ` : ''}${progress.name}` : 'Progress unavailable'}
          </Badge>
          {progress && <p className="text-xs text-muted-foreground">{TEAM_STAGE_STATES[progress.state]}{progress.publication ? ` · ${progress.publication === 'published' ? 'Published' : 'Unpublished'}` : ''}</p>}
          {progress?.warmupAvailable && <p className="text-xs text-muted-foreground">Warmup also available</p>}
        </div>
      </td>
      <td className="p-4 text-sm text-muted-foreground">
        {format(new Date(team.createdAt), "MMM d, yyyy")}
      </td>
      <td className="p-4">
        <Link
          href={`/staff/teams/${team.id}`}
          className="p-2 rounded-lg hover:bg-muted inline-flex text-muted-foreground hover:text-muted-foreground"
        >
          <Eye className="h-4 w-4" />
        </Link>
        {lead && <ViewAsParticipant participantId={lead.participantId} name={`${lead.participant.firstName} ${lead.participant.lastName}`} />}
      </td>
    </tr>
  );
}

function TeamsContent() {
  const canManage = useStaffPermission("manage");
  const [stageFilter, setStageFilter] = useState<TeamProgrammeStage | 'all'>('all');
  const [stageState, setStageState] = useState<TeamProgrammeProgress['state'] | 'all'>('all');
  const [publication, setPublication] = useState<'published' | 'unpublished' | 'all'>('all');
  const [search, setSearch] = useState("");
  const [selectedCohortId, setSelectedCohortId] = useState<string | null>(null);
  const [hasInitialized, setHasInitialized] = useState(false);
  const [briefFilter, setBriefFilter] = useState<string>("all");
  const [page, setPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [showFormationDialog, setShowFormationDialog] = useState(false);
  const [showFormationWorkspace, setShowFormationWorkspace] = useState(false);
  const [formationTab, setFormationTab] = useState('formation');
  const formationButtonRef = useRef<HTMLButtonElement>(null);

  // Get global cohort from store (set by sidebar)
  const globalCohortId = useStaffCohortStore((state) => state.globalCohortId);

  const { data: cohortsData } = useCohorts({ limit: 100 });
  const cohorts = cohortsData?.data || [];

  // Initialize local cohort from global when component mounts (if not yet set locally)
  useEffect(() => {
    if (globalCohortId && !hasInitialized) {
      setSelectedCohortId(null); // null means "use global"
      setHasInitialized(true);
    }
  }, [globalCohortId, hasInitialized]);

  // Use local cohort if explicitly set, otherwise fall back to global
  const effectiveCohortId = selectedCohortId ?? globalCohortId ?? undefined;

  const { data: teamsData, isLoading, isError, refetch } = useTeams({
    includeProgramme: true,
    programmeStage: stageFilter === 'all' ? undefined : stageFilter,
    stageState: stageFilter === 'all' || stageState === 'all' ? undefined : stageState,
    publication: stageFilter === 'all' || publication === 'all' ? undefined : publication,
    search: search || undefined,
    cohortId: effectiveCohortId,
    hasbrief: briefFilter === "all" ? undefined : briefFilter === "with",
    page,
    limit: 20,
  });
  const { data: stats } = useTeamStatistics(effectiveCohortId);
  const { data: removalRequests } = useAdminRemovalRequests(effectiveCohortId);
  const { data: extensionRequests } = useAdminStageExtensions({ cohortId: effectiveCohortId, status: "pending", limit: 1 });
  const { data: participantStats } = useParticipantStatistics(effectiveCohortId);
  const formationReport = useFormationReport(effectiveCohortId || '', { limit: 1 }, canManage);

  // Team Formation hooks
  const { data: formationPreview, isLoading: formationLoading } = useTeamFormationPreview(canManage ? effectiveCohortId ?? "" : "");
  const runFormationMutation = useRunTeamFormation();
  const finalizeFormationMutation = useFinalizeTeamFormation();
  const clearFormationMutation = useClearTeamFormationPreview();

  useEffect(() => { setStageState('all'); setPublication('all'); setPage(1); }, [effectiveCohortId]);
  const teams = teamsData?.data || [];
  const totalPages = teamsData?.totalPages || 1;
  const pendingRemovalCount = removalRequests?.length || 0;
  // Participants who are ready for team formation (completed onboarding, not yet assigned)
  const participantsReadyForTeams = participantStats?.ready || 0;

  // Team Formation handlers
  const handleRunFormation = async (settings: FormationSettings) => {
    if (!effectiveCohortId) return;
    await runFormationMutation.mutateAsync({ cohortId: effectiveCohortId, dto: { config: { ...settings, useBriefCentricAssignment: false } } });
  };

  const handleFinalizeFormation = async () => {
    if (!effectiveCohortId) return;
    await finalizeFormationMutation.mutateAsync({ cohortId: effectiveCohortId, dto: { previewId: formationPreview?.previewId } });
    setShowFormationDialog(false);
    setShowFormationWorkspace(false);
  };

  const handleClearFormation = async () => {
    if (!effectiveCohortId) return;
    await clearFormationMutation.mutateAsync(effectiveCohortId);
  };

  const activeFilterCount = [
    stageFilter !== 'all',
    stageState !== 'all',
    publication !== 'all',
    selectedCohortId !== null && selectedCohortId !== globalCohortId,
    briefFilter !== "all",
  ].filter(Boolean).length;

  const hasActiveFilters = activeFilterCount > 0;

  const clearFilters = () => {
    setStageFilter('all'); setStageState('all'); setPublication('all');
    setSelectedCohortId(null);
    setBriefFilter("all");
    setPage(1);
  };

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const params = new URLSearchParams();
      params.set('includeProgramme', 'true');
      if (stageFilter !== 'all') params.set('programmeStage', stageFilter);
      if (stageFilter !== 'all' && stageState !== 'all') params.set('stageState', stageState);
      if (stageFilter !== 'all' && publication !== 'all') params.set('publication', publication);
      if (search) params.set("search", search);
      if (effectiveCohortId) params.set("cohortId", effectiveCohortId);
      if (briefFilter !== "all") params.set("hasbrief", briefFilter === "with" ? "true" : "false");
      params.set("limit", "500");
      const allTeams: Team[] = [];
      let exportPage = 1;
      let exportPages = 1;
      do {
        params.set("page", String(exportPage));
        const response = await api.get<{ data: Team[]; totalPages: number }>(`/teams?${params.toString()}`);
        allTeams.push(...response.data);
        exportPages = response.totalPages || 1;
        exportPage++;
      } while (exportPage <= exportPages);

      if (allTeams.length === 0) {
        toast.error("No teams to export");
        return;
      }

      const headers = [
        "Team Name",
        "Invite Code",
        "Confirmed Members",
        "Pending Requests",
        "Recruitment",
        "Brief",
        "Partner",
        "Mentor",
        "Current Stage",
        "Stage State",
        "Publication",
        "GitHub Repo",
        "Created At",
      ];

      const rows = allTeams.map((t) => [
        t.name,
        t.inviteCode,
        String(t.members?.filter(member => member.status === "confirmed").length ?? t.memberCount ?? 0),
        String(t.members?.filter(member => member.status === "pending").length || 0),
        t.recruitmentOpen === false ? "Team complete" : "Open",
        t.brief?.title || "",
        t.brief?.organization?.name || "",
        t.mentor ? `${t.mentor.firstName} ${t.mentor.lastName}` : "",
        t.programme ? `${t.programme.number ? `${t.programme.number}. ` : ''}${t.programme.name}` : '',
        t.programme ? TEAM_STAGE_STATES[t.programme.state] : '',
        t.programme?.publication || '',
        t.githubRepoUrl || "",
        format(new Date(t.createdAt), "yyyy-MM-dd HH:mm:ss"),
      ]);

      const escapeCSV = (value: string) => {
        if (value.includes(",") || value.includes('"') || value.includes("\n")) {
          return `"${value.replace(/"/g, '""')}"`;
        }
        return value;
      };

      const csvContent = [
        headers.join(","),
        ...rows.map((row) => row.map(escapeCSV).join(",")),
      ].join("\n");

      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      const cohortName = cohorts.find((c) => c.id === effectiveCohortId)?.name || "all";
      const timestamp = format(new Date(), "yyyy-MM-dd");
      link.download = `teams_${cohortName.replace(/\s+/g, "_")}_${timestamp}.csv`;
      link.click();
      URL.revokeObjectURL(url);

      toast.success(`Exported ${allTeams.length} teams`);
    } catch (error: any) {
      toast.error(error.message || "Failed to export teams");
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <StaffLayout>
      <div className="space-y-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><h1 className="staff-page-title">Teams</h1>{canManage && <Link href="/staff/teams/deadline-requests" className="text-sm text-primary hover:underline">Deadline requests{extensionRequests?.total ? ` (${extensionRequests.total})` : ""}</Link>}</div>
            <p className="mt-1 text-sm text-muted-foreground">Manage teams, assignments, and progress</p>
          </div>
          {canManage && <div className="flex flex-wrap items-center gap-2">
            {effectiveCohortId && <Button
              variant="outline"
              ref={formationButtonRef}
              aria-label="Team formation"
              aria-haspopup="dialog"
              aria-expanded={showFormationWorkspace}
              onClick={(event) => { formationButtonRef.current = event.currentTarget; setFormationTab('formation'); setShowFormationWorkspace(true); void formationReport.refetch(); }}
            >
              <Wand2 className="h-4 w-4" />
              Team formation
              <span aria-hidden="true" className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                {formationPreview ? "Preview ready" : formationReport.data ? `${formationReport.data.summary.readyWithoutMembership} without membership` : `${participantsReadyForTeams} marked Ready`}
              </span>
            </Button>}
            {effectiveCohortId && <Button variant="outline" onClick={(event) => { formationButtonRef.current = event.currentTarget; setFormationTab('report'); setShowFormationWorkspace(true); void formationReport.refetch(); }}><Users className="h-4 w-4" />Participant breakdown</Button>}
            {effectiveCohortId && <Button asChild variant="outline"><Link href={`/staff/matching?cohortId=${effectiveCohortId}`}><FileText className="h-4 w-4" />Assign briefs</Link></Button>}
            <CreateTeamDialog key={effectiveCohortId || "none"} cohortId={effectiveCohortId} />
          </div>}
        </div>

        <dl aria-label="Team summary" className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-5">
          {[
            { label: "Total teams", value: stats?.total || 0, color: "text-foreground" },
            { label: "Choosing a problem", value: teamsData?.stageCounts?.problem || 0, color: "text-blue-600" },
            { label: "Proposal stage", value: teamsData?.stageCounts?.proposal || 0, color: "text-amber-600" },
            { label: "With brief", value: stats?.withBrief || 0, color: "text-blue-600" },
            { label: "Avg members", value: stats?.averageMembers || 0, color: "text-foreground" },
          ].map((metric, index) => <div key={metric.label} className={`bg-card px-4 py-3 ${index === 4 ? "col-span-2 sm:col-span-1" : ""}`}>
            <dt className="text-xs text-muted-foreground">{metric.label}</dt>
            <dd className={`mt-1 text-xl font-semibold tabular-nums ${metric.color}`}>{metric.value}</dd>
          </div>)}
        </dl>

        <InactiveTeams cohortId={effectiveCohortId} compact />

        {pendingRemovalCount > 0 && <StaffOnly permission="manage"><Link href="/staff/teams/removal-requests" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200 dark:hover:bg-amber-900/30">
          <span className="flex items-center gap-2"><UserMinus className="h-4 w-4" />{pendingRemovalCount} pending removal request{pendingRemovalCount !== 1 ? "s" : ""}</span>
          <span className="font-medium">Review requests →</span>
        </Link></StaffOnly>}

        {/* Search and Filter Toggle */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 basis-full sm:basis-auto sm:flex-1 sm:max-w-md">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search teams..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="w-full h-10 pl-11 pr-24 text-sm bg-transparent border border-border rounded-full focus:border-zinc-400 focus:outline-none placeholder:text-muted-foreground"
            />
            <span aria-hidden="true" className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{teamsData ? `${teamsData.total} teams` : ''}</span>
          </div>
          <button
            aria-expanded={showFilters}
            aria-controls="team-filters"
            onClick={() => setShowFilters(!showFilters)}
            className={`inline-flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-lg border transition-colors ${
              showFilters || hasActiveFilters
                ? "border-zinc-900 bg-zinc-900 text-white"
                : "border-border text-muted-foreground hover:bg-muted"
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            Filters
            {hasActiveFilters && (
              <span className="flex items-center justify-center w-5 h-5 text-xs rounded-full bg-card text-foreground">
                {activeFilterCount}
              </span>
            )}
          </button>
          <button
            onClick={handleExport}
            disabled={isExporting}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-border text-muted-foreground hover:bg-muted disabled:opacity-50"
          >
            {isExporting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            Export CSV
          </button>
        </div>

        {/* Collapsible Filter Row */}
        {showFilters && (
          <div id="team-filters" className="flex flex-wrap items-center gap-4 p-4 rounded-xl bg-muted border border-border/50">
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              Current stage
              <select aria-label="Current stage" value={stageFilter} onChange={e => { setStageFilter(e.target.value as TeamProgrammeStage | 'all'); setStageState('all'); setPublication('all'); setPage(1); }} className="h-9 max-w-full rounded-lg border border-border bg-card px-3 text-sm text-foreground">
                <option value="all">All stages</option>
                {TEAM_PROGRAMME_STAGES.map(stage => <option key={stage.key} value={stage.key}>{stage.number ? `${stage.number}. ` : ''}{stage.name}{teamsData?.stageCounts ? ` (${teamsData.stageCounts[stage.key] || 0})` : ''}</option>)}
              </select>
            </label>
            {stageFilter !== 'all' && TEAM_STAGE_STATE_OPTIONS[stageFilter].length > 1 && <label className="flex items-center gap-2 text-sm text-muted-foreground">
              Stage state
              <select aria-label="Stage state" value={stageState} onChange={e => { setStageState(e.target.value as typeof stageState); setPage(1); }} className="h-9 rounded-lg border border-border bg-card px-3 text-sm text-foreground">
                <option value="all">All states</option>
                {TEAM_STAGE_STATE_OPTIONS[stageFilter].map(state => <option key={state} value={state}>{TEAM_STAGE_STATES[state]}</option>)}
              </select>
            </label>}
            {['proposal', 'warmup', 'build'].includes(stageFilter) && <label className="flex items-center gap-2 text-sm text-muted-foreground">
              Publication
              <select aria-label="Publication" value={publication} onChange={e => { setPublication(e.target.value as typeof publication); setPage(1); }} className="h-9 rounded-lg border border-border bg-card px-3 text-sm text-foreground">
                <option value="all">All publication states</option><option value="published">Published</option><option value="unpublished">Unpublished</option>
              </select>
            </label>}
            <p className="basis-full text-xs text-muted-foreground">Shows each team’s earliest unfinished stage. Approved published work moves a team forward; an unpublished approval stays on its current stage. Warmup may be available alongside proposal review.</p>
            {(stageFilter === 'evaluation' || stageFilter === 'team') && <p className="basis-full text-xs text-muted-foreground">{stageFilter === 'evaluation' ? 'Pass evaluation completes automatically when the published warmup passes; teams then move to Build and submit.' : 'Form a team completes when a team has confirmed members. Teams still needing registration appear under Choose a problem.'}</p>}
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-muted-foreground">Cohort:</span>
              <select
                value={selectedCohortId ?? globalCohortId ?? ""}
                onChange={(e) => {
                  setSelectedCohortId(e.target.value || null);
                  setPage(1);
                }}
                className="h-9 px-3 text-sm bg-card border border-border rounded-lg focus:outline-none focus:border-zinc-400"
              >
                {cohorts.map((cohort) => (
                  <option key={cohort.id} value={cohort.id}>
                    {cohort.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-muted-foreground">Brief:</span>
              <select
                value={briefFilter}
                onChange={(e) => {
                  setBriefFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 px-3 text-sm bg-card border border-border rounded-lg focus:outline-none focus:border-zinc-400"
              >
                <option value="all">All Teams</option>
                <option value="with">With Brief</option>
                <option value="without">Without Brief</option>
              </select>
            </div>
            {hasActiveFilters && (
              <button
                onClick={clearFilters}
                className="ml-auto inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" />
                Clear all
              </button>
            )}
          </div>
        )}

        <p aria-live="polite" className="sr-only">{teamsData ? `${teamsData.total} matching team${teamsData.total === 1 ? '' : 's'}` : 'Loading teams…'}</p>
        {/* Table */}
        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : isError ? (
          <div role="alert" className="rounded-xl border border-border bg-card p-8 text-center"><p>Unable to load team progress. Please try again.</p><Button variant="outline" className="mt-3" onClick={() => void refetch()}>Try again</Button></div>
        ) : teams.length === 0 ? (
          <div className="rounded-xl border border-border bg-card p-12 text-center">
            <div className="flex h-12 w-12 mx-auto items-center justify-center rounded-xl bg-muted">
              <Users className="h-6 w-6 text-muted-foreground" />
            </div>
            <h3 className="mt-4 text-lg font-medium text-foreground">No teams found</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              {search || hasActiveFilters ? "No teams match these filters. Try another stage or clear the filters." : "Teams will appear here once participants form them."}
            </p>
          </div>
        ) : (
          <>
            <div role="region" aria-label="Teams table" tabIndex={0} className="staff-table-scroll rounded-xl border border-border bg-card">
              <table aria-label="Teams" className="staff-table-actions w-full min-w-[840px]">
                <thead className="bg-muted">
                  <tr>
                    <th className="text-left p-4 text-sm font-medium text-muted-foreground">Team</th>
                    <th className="text-left p-4 text-sm font-medium text-muted-foreground">Members</th>
                    <th className="text-left p-4 text-sm font-medium text-muted-foreground">Brief</th>
                    <th className="text-left p-4 text-sm font-medium text-muted-foreground">Current stage</th>
                    <th className="text-left p-4 text-sm font-medium text-muted-foreground">Created</th>
                    <th className="text-left p-4 text-sm font-medium text-muted-foreground">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {teams.map((team) => (
                    <TeamRow key={team.id} team={team} />
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between">
                <p className="text-sm text-muted-foreground">
                  Page {page} of {totalPages} ({teamsData?.total} total)
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page === 1}
                    className="px-3 py-1.5 text-sm font-medium rounded-lg border border-border text-muted-foreground hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Previous
                  </button>
                  <button
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={page === totalPages}
                    className="px-3 py-1.5 text-sm font-medium rounded-lg border border-border text-muted-foreground hover:bg-muted disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {canManage && effectiveCohortId && (
          <Dialog open={showFormationWorkspace} onOpenChange={setShowFormationWorkspace}>
          <DialogContent
            className="max-w-5xl max-h-[85dvh] overflow-y-auto min-w-0 p-4 sm:p-6"
            onCloseAutoFocus={event => { event.preventDefault(); formationButtonRef.current?.focus(); }}
          >
            <div className="flex flex-wrap items-start justify-between gap-4 pr-6">
              <div>
                <DialogTitle className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                  <UserPlus className="h-5 w-5" />
                  Team Formation
                  {(formationReport.data || participantsReadyForTeams > 0) && (
                    <span className="ml-2 inline-flex items-center rounded-full bg-blue-100 dark:bg-blue-900/50 px-2.5 py-0.5 text-xs font-medium text-blue-800 dark:text-blue-200">
                      {formationReport.data ? `${formationReport.data.summary.readyWithoutMembership} without membership · ${formationReport.data.summary.readyAwaitingApproval} awaiting approval` : `${participantsReadyForTeams} marked Ready`}
                    </span>
                  )}
                </DialogTitle>
                <DialogDescription className="text-sm text-muted-foreground mt-2 max-w-xl">
                  Form teams and propose backfills without assigning briefs. Assign partner briefs separately when teams are ready.
                </DialogDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {formationPreview && formationTab === 'formation' && (
                  <>
                    <StaffOnly permission="manage"><Button
                      variant="outline"
                      size="sm"
                      onClick={handleClearFormation}
                      disabled={clearFormationMutation.isPending}
                    >
                      Clear Preview
                    </Button></StaffOnly>
                    <Button
                      size="sm"
                      onClick={() => setShowFormationDialog(true)}
                      disabled={finalizeFormationMutation.isPending || formationPreview.configUsed?.useBriefCentricAssignment === true}
                    >
                      <CheckCircle className="mr-2 h-4 w-4" />
                      Finalize ({formationPreview.proposedTeams.length} teams)
                    </Button>
                  </>
                )}

              </div>
            </div>

            <Tabs value={formationTab} onValueChange={setFormationTab} className="min-w-0"><TabsList className="grid h-auto w-full grid-cols-2 sm:inline-flex sm:w-auto"><TabsTrigger value="formation" className="whitespace-normal text-xs sm:whitespace-nowrap sm:text-sm">Formation preview</TabsTrigger><TabsTrigger value="report" className="whitespace-normal text-xs sm:whitespace-nowrap sm:text-sm">Participant breakdown</TabsTrigger></TabsList>
            <TabsContent value="report"><FormationParticipantReport key={effectiveCohortId} cohortId={effectiveCohortId} /></TabsContent>
            <TabsContent value="formation" forceMount hidden={formationTab !== 'formation'} className="min-w-0 space-y-4">
            {!formationPreview && effectiveCohortId && <FormationSettingsPanel key={effectiveCohortId} cohortId={effectiveCohortId} onRun={handleRunFormation} running={runFormationMutation.isPending || formationLoading} />}

            {/* Formation Preview */}
            {formationPreview && (
              <div className="mt-4 min-w-0 space-y-4">
                <Separator />
                <FormationPolicySummary settings={formationPreview.configUsed} />
                {formationPreview.builderSummary && <p className="text-sm" role="status">{formationPreview.builderSummary.registeredTeams} meet the requirement · {formationPreview.builderSummary.draftTeams} draft teams needing builders · {formationPreview.builderSummary.exceptionTeams} staff exceptions · {formationPreview.builderSummary.noBuilderTeams} teams with no counted builder</p>}
                {formationPreview.configUsed?.useBriefCentricAssignment === true && <p role="alert" className="text-sm text-destructive">This preview includes brief assignments. Clear it and run team formation again to keep the steps separate.</p>}
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div className="text-center">
                    <p className="text-2xl font-bold">{formationPreview.statistics?.totalEligibleParticipants ?? 0}</p>
                    <p className="text-xs text-muted-foreground">Participants Available</p>
                  </div>
                  <div className="text-center">
                    <p className="text-2xl font-bold">{formationPreview.statistics?.proposedTeamCount ?? 0}</p>
                    <p className="text-xs text-muted-foreground">Teams to Create</p>
                  </div>
                  <div className="text-center">
                    <p className="text-2xl font-bold">{formationPreview.statistics?.averageTeamSize?.toFixed(1) ?? '0.0'}</p>
                    <p className="text-xs text-muted-foreground">Avg Team Size</p>
                  </div>
                  <div className="text-center">
                    <p className="text-2xl font-bold">{formationPreview.statistics?.averageCompatibilityScore?.toFixed(0) ?? 0}%</p>
                    <p className="text-xs text-muted-foreground">Avg Match Guide</p>
                  </div>
                </div>

                {formationPreview.statistics?.backfillStats?.teamsToBackfillCount > 0 && (
                  <div className="rounded-md bg-blue-50 dark:bg-blue-950/20 p-3 text-sm">
                    <p className="text-blue-800 dark:text-blue-200">
                      <strong>Backfill:</strong> {formationPreview.statistics.backfillStats.participantsToBackfillCount} participants
                      will be added to {formationPreview.statistics.backfillStats.teamsToBackfillCount} existing teams to reach optimal size.
                    </p>
                  </div>
                )}

                {formationPreview.proposedTeams.length > 0 && <div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[720px] text-sm"><thead><tr>{["Proposed team", "Competition country", "Members", "Builders / non-computing", "Role and mix guidance"].map(label => <th key={label} className="p-3 text-left">{label}</th>)}</tr></thead><tbody>{formationPreview.proposedTeams.map(team => <tr key={team.proposedTeamId} className="border-t"><td className="p-3">{team.suggestedName}<span className="mt-1 block text-xs">{team.registrationOutcome === "draft" ? "Draft — needs builders" : team.registrationOutcome === "exception" ? "Staff builder exception" : "Ready to register"}{team.eligibility?.builderCount === 0 && " · No builder"}</span></td><td className="p-3">{team.competitionCountry || "Choose at registration"}</td><td className="p-3">{team.participants.map(person => <span key={person.id} className="mb-2 block"><Link href={`/staff/participants/${person.id}`} className="text-primary hover:underline">{person.firstName} {person.lastName}</Link><span className="ml-2 rounded bg-muted px-2 py-0.5 text-xs">{BUILDER_STATUS_LABELS[person.builderStatus || "non_builder"]}</span></span>)}</td><td className="p-3">{team.eligibility?.builderCount ?? "—"} / {team.eligibility?.nonComputingCount ?? "—"}</td><td className="p-3"><ul>{team.eligibility?.guidance.map(message => <li key={message}>{message}</li>)}</ul></td></tr>)}</tbody></table></div>}

                {formationPreview.warnings.length > 0 && (
                  <div className="rounded-md bg-amber-50 dark:bg-amber-950/20 p-3">
                    <p className="text-sm font-medium text-amber-800 dark:text-amber-200 mb-1">Warnings:</p>
                    <ul className="text-sm text-amber-700 dark:text-amber-300 list-disc list-inside">
                      {formationPreview.warnings.map((warning, i) => (
                        <li key={i}>{warning}</li>
                      ))}
                    </ul>
                    <Button className="mt-2" variant="outline" size="sm" onClick={() => setFormationTab('report')}>View participant reasons and exports</Button>
                  </div>
                )}

                <p className="text-xs text-muted-foreground">
                  Preview generated {new Date(formationPreview.generatedAt).toLocaleString()}
                </p>
              </div>
            )}

            {!formationPreview && !formationLoading && (
              <p className="text-sm text-muted-foreground mt-3">
                Click &quot;Run Team Formation&quot; to generate a preview of proposed teams using ATF sector priorities, builder/non-computing coverage, country consent,
                skills, and interests. You can review before finalizing.
              </p>
            )}
            </TabsContent></Tabs>
          </DialogContent>
          </Dialog>
      )}

      {/* Team Formation Finalize Dialog */}
      <StaffOnly permission="manage"><Dialog open={showFormationDialog} onOpenChange={setShowFormationDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Finalize Team Formation</DialogTitle>
            <DialogDescription>
              This will create {formationPreview?.statistics?.proposedTeamCount ?? 0} new teams
              without assigning briefs. Partner brief assignment is a separate step.
              {formationPreview?.statistics?.backfillStats?.teamsToBackfillCount && formationPreview.statistics.backfillStats.teamsToBackfillCount > 0 && (
                <span className="block mt-2">
                  Additionally, {formationPreview.statistics.backfillStats.participantsToBackfillCount} participants
                  will be added to existing teams.
                </span>
              )}
              {!!formationPreview?.builderSummary?.draftTeams && <span className="mt-2 block">{formationPreview.builderSummary.draftTeams} teams will remain drafts needing builders before registration.</span>}
              {!!formationPreview?.builderSummary?.exceptionTeams && <span className="mt-2 block">{formationPreview.builderSummary.exceptionTeams} teams will receive the staff builder exception shown in the preview.</span>}
              <span className="block mt-2 font-medium">This action cannot be undone.</span>
            </DialogDescription>
          </DialogHeader>
          {formationPreview && <FormationPolicySummary settings={formationPreview.configUsed} />}
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowFormationDialog(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleFinalizeFormation}
              disabled={finalizeFormationMutation.isPending}
            >
              {finalizeFormationMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle className="mr-2 h-4 w-4" />
              )}
              Create Teams
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog></StaffOnly>
    </StaffLayout>
  );
}

export default function TeamsPage() {
  return (
    <ProtectedRoute portal="staff">
      <TeamsContent />
    </ProtectedRoute>
  );
}
