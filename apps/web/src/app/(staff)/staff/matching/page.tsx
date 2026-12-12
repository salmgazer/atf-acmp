"use client";

import { useEffect, useRef, useState } from "react";
import { useStaffCohortStore } from "@/lib/stores/staff-cohort-store";
import { BriefAssignmentNotifications } from "@/components/teams/brief-assignment-notifications";
import { StaffLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import Link from "next/link";
import { BriefAssignmentConfiguration, DEFAULT_BRIEF_ASSIGNMENT_CONFIG, sameBriefAssignmentConfig } from "@/components/teams/brief-assignment-configuration";
import {
  useMatchingPreview,
  useBriefCapacities,
  useTeamMatchStatus,
  useRunMatching,
  useFinalizeMatching,
  useClearMatchingPreview,
  type MatchingConfig,
  type MatchResult,
} from "@/lib/api/hooks/use-matching";
import { useCohorts } from "@/lib/api/hooks/use-cohorts";
import {
  Shuffle,
  PlayCircle,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Settings2,
  BarChart3,
  Users,
  FileText,
  Trophy,
  Target,
  Trash2,
  XCircle,
  RefreshCw,
} from "lucide-react";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

function StatCard({
  label,
  value,
  subtext,
  icon: Icon,
  variant = "default",
}: {
  label: string;
  value: string | number;
  subtext?: string;
  icon: typeof Users;
  variant?: "default" | "success" | "warning" | "info";
}) {
  const variantStyles = {
    default: "bg-card",
    success: "bg-green-50 dark:bg-green-900/20 border-green-200",
    warning: "bg-yellow-50 dark:bg-yellow-900/20 border-yellow-200",
    info: "bg-blue-50 dark:bg-blue-900/20 border-blue-200",
  };

  return (
    <div className={cn("rounded-lg border p-4", variantStyles[variant])}>
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Icon className="h-4 w-4" />
        {label}
      </div>
      <div className="mt-1 text-2xl font-bold">{value}</div>
      {subtext && (
        <div className="mt-1 text-xs text-muted-foreground">{subtext}</div>
      )}
    </div>
  );
}

function MatchRow({ match, index, included, onInclude, disabled }: { match: MatchResult; index: number; included: boolean; onInclude: (included: boolean) => void; disabled: boolean }) {
  const getRankBadge = (rank: number | null) => {
    if (rank === null) {
      return (
        <Badge variant="outline" className="text-muted-foreground">
          Unranked
        </Badge>
      );
    }
    const variants: Record<number, "default" | "secondary" | "outline"> = {
      1: "default",
      2: "secondary",
      3: "secondary",
    };
    return (
      <Badge variant={variants[rank] || "outline"}>
        #{rank} Choice
      </Badge>
    );
  };

  return (
    <tr className={cn("border-b hover:bg-muted/50", !included && "opacity-50")}>
      <td className="p-3"><Checkbox aria-label={`Include ${match.teamName}`} checked={included} disabled={disabled} onCheckedChange={value => onInclude(value === true)} /></td>
      <td className="p-3 text-sm text-muted-foreground">{index + 1}</td>
      <td className="p-3">
        <Link className="font-medium hover:underline" href={`/staff/teams/${match.teamId}`}>{match.teamName}</Link>
      </td>
      <td className="p-3">
        <div>
          <Link className="font-medium hover:underline" href={`/staff/briefs/${match.briefId}`}>{match.briefTitle}</Link>
          <div className="text-xs text-muted-foreground">
            {match.organizationName}
          </div>
        </div>
      </td>
      <td className="p-3">{getRankBadge(match.rankPosition)}</td>
      <td className="p-3">
        <div className="flex items-center gap-2">
          <span className="font-bold">{match.score}</span>
          <div className="text-xs text-muted-foreground">
            R:{match.scoreBreakdown.rankingScore} V:
            {match.scoreBreakdown.verticalScore} S:{match.scoreBreakdown.skillScore} I:{match.scoreBreakdown.interestScore ?? 0}
          </div>
        </div>
      </td>
      <td className="p-3">
        <div className="flex flex-wrap gap-1">
          {(match.interestOverlap || 0) > 0 && <Badge variant="outline" className="text-xs">{match.interestOverlap} interests</Badge>}
          {match.score === 0 && <Badge variant="outline" className="text-xs text-amber-600">No recorded fit</Badge>}
          {match.verticalMatch && (
            <Badge variant="outline" className="text-xs bg-purple-50">
              Sector
            </Badge>
          )}
          {match.skillOverlap > 0 && (
            <Badge variant="outline" className="text-xs bg-blue-50">
              {match.skillOverlap} skills
            </Badge>
          )}
        </div>
      </td>
    </tr>
  );
}

function MatchingContent() {
  const [selectedCohortId, setSelectedCohortId] = useState<string>("");
  const globalCohortId = useStaffCohortStore(state => state.globalCohortId);
  useEffect(() => { const requested = new URLSearchParams(window.location.search).get("cohortId"); if (!selectedCohortId && (requested || globalCohortId)) setSelectedCohortId(requested || globalCohortId || ""); }, [globalCohortId, selectedCohortId]);
  const [showConfigDialog, setShowConfigDialog] = useState(false);
  const [showFinalizeDialog, setShowFinalizeDialog] = useState(false);
  const [finalization, setFinalization] = useState<{ assignedCount: number; errors: string[] } | null>(null);
  useEffect(() => { setFinalization(null); setShowFinalizeDialog(false); }, [selectedCohortId]);
  const [config, setConfig] = useState<MatchingConfig>({ ...DEFAULT_BRIEF_ASSIGNMENT_CONFIG });
  const [excludedTeamIds, setExcludedTeamIds] = useState<string[]>([]);

  const { data: cohortsData } = useCohorts({ limit: 100 });
  const cohorts = cohortsData?.data || [];

  const previewQuery = useMatchingPreview(selectedCohortId);
  const capacityQuery = useBriefCapacities(selectedCohortId);
  const statusQuery = useTeamMatchStatus(selectedCohortId);
  const { data: preview } = previewQuery;
  const restoredPreviewId = useRef<string | null>(null);
  useEffect(() => {
    if (restoredPreviewId.current !== (preview?.previewId || null)) {
      setExcludedTeamIds([]);
      setShowFinalizeDialog(false);
      if (preview) setConfig({ ...DEFAULT_BRIEF_ASSIGNMENT_CONFIG, ...preview.configUsed });
    }
    restoredPreviewId.current = preview?.previewId || null;
  }, [preview]);
  const settingsChanged = !!preview && !sameBriefAssignmentConfig(config, { ...DEFAULT_BRIEF_ASSIGNMENT_CONFIG, ...preview.configUsed });
  const selectedMatchCount = preview?.matches.filter(match => !excludedTeamIds.includes(match.teamId)).length || 0;
  const selectedFirstChoices = preview?.matches.filter(match => !excludedTeamIds.includes(match.teamId) && match.rankPosition === 1).length || 0;
  const { data: briefCapacities } = capacityQuery;
  const { data: teamStatus } = statusQuery;
  const assignmentQueries = [previewQuery, capacityQuery, statusQuery];
  const assignmentLoading = assignmentQueries.some(query => query.isFetching);
  const assignmentError = assignmentQueries.find(query => query.isError)?.error;

  const runMatchingMutation = useRunMatching();
  const finalizeMutation = useFinalizeMatching();
  const clearPreviewMutation = useClearMatchingPreview();

  const handleRunMatching = async () => {
    if (!selectedCohortId || assignmentLoading || assignmentError) return;

    try {
      setFinalization(null);
      await runMatchingMutation.mutateAsync({
        cohortId: selectedCohortId,
        dto: { config },
      });
      toast.success("Matching algorithm completed");
    } catch (error: any) {
      toast.error(error.message || "Failed to run matching");
    }
  };

  const handleFinalize = async () => {
    if (!selectedCohortId || !preview || !selectedMatchCount || settingsChanged || assignmentLoading || assignmentError) return;

    try {
      const result = await finalizeMutation.mutateAsync({
        cohortId: selectedCohortId,
        dto: { previewId: preview.previewId, excludeTeamIds: excludedTeamIds },
      });
      setFinalization(result);

      if (result.errors.length > 0) {
        toast.warning(
          `Assigned ${result.assignedCount} teams with ${result.errors.length} errors`
        );
      } else {
        toast.success(`Successfully assigned ${result.assignedCount} teams`);
      }
      setShowFinalizeDialog(false);
    } catch (error: any) {
      toast.error(error.message || "Failed to finalize matching");
    }
  };

  const handleClearPreview = async () => {
    if (!selectedCohortId) return;
    await clearPreviewMutation.mutateAsync(selectedCohortId);
    toast.info("Preview cleared");
  };

  const eligibleTeams =
    teamStatus?.filter((t) => t.eligibleForAssignment ?? (!t.currentBriefId && t.briefPreference !== "own" && t.memberCount >= 3 && t.memberCount <= 5)).length || 0;
  const teamsWithPrefs =
    teamStatus?.filter((t) => t.hasPreferences && (t.eligibleForAssignment ?? (!t.currentBriefId && t.briefPreference !== "own" && t.memberCount >= 3 && t.memberCount <= 5))).length || 0;
  const availableBriefs =
    briefCapacities?.filter((b) => b.availableSlots > 0).length || 0;

  return (
    <StaffLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="staff-page-title flex items-center gap-2">
              <Shuffle aria-hidden className="size-5 shrink-0 text-primary" />
              Partner Brief Assignment
            </h1>
            <p className="text-muted-foreground">
              Preview partner brief assignments for teams without a brief. Teams creating their own briefs are skipped.
            </p>
          </div>
          <Select
            value={selectedCohortId || ""}
            onValueChange={setSelectedCohortId}
          >
            <SelectTrigger aria-label="Assignment cohort" className="w-full sm:w-60">
              <SelectValue placeholder="Select Cohort" />
            </SelectTrigger>
            <SelectContent>
              {cohorts.map((cohort) => (
                <SelectItem key={cohort.id} value={cohort.id}>
                  {cohort.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {finalization && <div role={finalization.errors.length ? "alert" : "status"} className="space-y-2 rounded-lg border bg-card p-4 text-sm">
          <p className="font-medium">Assigned {finalization.assignedCount} team{finalization.assignedCount === 1 ? "" : "s"}{finalization.errors.length ? `; ${finalization.errors.length} assignment(s) need attention` : " successfully"}.</p>
          {finalization.errors.length > 0 && <><p>Review the details below, correct the affected records and run a fresh preview.</p>
            <ul className="max-h-60 list-disc space-y-1 overflow-y-auto pl-5">{finalization.errors.map((error, index) => <li key={index}>{error}</li>)}</ul></>}
        </div>}

        {!selectedCohortId ? (
          <div className="rounded-lg border bg-card p-12 text-center">
            <Shuffle className="mx-auto h-12 w-12 text-muted-foreground/50" />
            <h3 className="mt-4 text-lg font-medium">Select a Cohort</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              Choose a cohort to run the matching algorithm
            </p>
          </div>
        ) : (
          <>
            {assignmentError && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive p-4 text-sm">
              <p>Could not load brief assignment data. {assignmentError.message}</p>
              <Button variant="outline" disabled={assignmentLoading} onClick={() => { void Promise.all(assignmentQueries.map(query => query.refetch())); }}><RefreshCw className="mr-2 h-4 w-4" />Retry assignment data</Button>
            </div>}
            {assignmentLoading && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading brief assignment data…</p>}
            <p className="text-sm text-muted-foreground">Builder confirmation does not block assignment. Preview and review matches based on rankings, sectors, interests and skills.</p>
            {settingsChanged && <div role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Assignment settings changed. Run a new preview before finalizing.</div>}
            {!!preview?.unmatchedReasons?.length && <details className="rounded-lg border bg-card p-4 text-sm"><summary className="cursor-pointer font-medium">Why {preview.unmatchedReasons.length} team(s) remain unassigned</summary><ul className="mt-3 max-h-60 list-disc space-y-2 overflow-y-auto pl-5">{preview.unmatchedReasons.map(item => <li key={item.teamId}><Link href={`/staff/teams/${item.teamId}`} className="font-medium hover:underline">{item.teamName}</Link>: {item.reason}</li>)}</ul></details>}
            <p className="text-xs text-muted-foreground">Current settings: {config.allowUnrankedAssignments ? "unranked alternatives allowed" : "ranked briefs only"} · {config.requireSectorMatch ? "sector alignment required" : "sector alignment weighted"} · minimum fit {config.minimumMatchScore || 0}/100 · {config.balanceDistribution ? "distribution balanced on equal fit" : "distribution balancing off"}.</p>
            <BriefAssignmentNotifications key={selectedCohortId} cohortId={selectedCohortId} />
            {/* Pre-run Stats */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                label="Eligible Teams"
                value={eligibleTeams}
                subtext={`${teamsWithPrefs} with preferences`}
                icon={Users}
              />
              <StatCard
                label="Available Briefs"
                value={availableBriefs}
                subtext={`of ${briefCapacities?.length || 0} total`}
                icon={FileText}
              />
              <StatCard
                label="Teams with Preferences"
                value={
                  eligibleTeams > 0
                    ? `${Math.round((teamsWithPrefs / eligibleTeams) * 100)}%`
                    : "0%"
                }
                icon={Target}
                variant={teamsWithPrefs === eligibleTeams ? "success" : "warning"}
              />
              <StatCard
                label="Total Slots"
                value={
                  briefCapacities?.reduce((sum, b) => sum + b.availableSlots, 0) ||
                  0
                }
                icon={BarChart3}
              />
            </div>

            {/* Actions */}
            <div className="flex flex-wrap gap-3">
              <Button
                onClick={() => setShowConfigDialog(true)}
                variant="outline"
              >
                <Settings2 className="mr-2 h-4 w-4" />
                Configure
              </Button>
              <Button
                onClick={handleRunMatching}
                disabled={
                  runMatchingMutation.isPending || finalizeMutation.isPending || clearPreviewMutation.isPending ||
                  assignmentLoading || !!assignmentError ||
                  eligibleTeams === 0 ||
                  availableBriefs === 0
                }
              >
                {runMatchingMutation.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <PlayCircle className="mr-2 h-4 w-4" />
                )}
                Run Matching
              </Button>
              {preview && (
                <>
                  <Button
                    onClick={() => setShowFinalizeDialog(true)}
                    variant="default"
                    className="bg-green-600 hover:bg-green-700"
                    disabled={!selectedMatchCount || settingsChanged || finalizeMutation.isPending || runMatchingMutation.isPending || clearPreviewMutation.isPending || assignmentLoading || !!assignmentError || !preview}
                  >
                    {finalizeMutation.isPending ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="mr-2 h-4 w-4" />
                    )}
                    Finalize Assignments
                  </Button>
                  <Button
                    onClick={handleClearPreview}
                    variant="outline"
                    className="text-destructive"
                    disabled={clearPreviewMutation.isPending || runMatchingMutation.isPending || finalizeMutation.isPending || assignmentLoading || !!assignmentError}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    Clear Preview
                  </Button>
                </>
              )}
            </div>

            {/* Preview Results */}
            {preview && (
              <div className="space-y-6">
                {/* Warnings */}
                {preview.warnings.length > 0 && (
                  <div className="rounded-lg border border-yellow-200 bg-yellow-50 dark:bg-yellow-900/20 p-4">
                    <div className="flex items-center gap-2 text-yellow-800 dark:text-yellow-200">
                      <AlertTriangle className="h-5 w-5" />
                      <h3 className="font-semibold">Warnings</h3>
                    </div>
                    <ul className="mt-2 list-disc list-inside text-sm text-yellow-700 dark:text-yellow-300">
                      {preview.warnings.map((warning, i) => (
                        <li key={i}>{warning}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Results Stats */}
                <div className="rounded-lg border bg-card p-6">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-lg font-semibold">Matching Results</h2>
                    <span className="text-sm text-muted-foreground">
                      Generated{" "}
                      {format(
                        new Date(preview.generatedAt),
                        "MMM d, yyyy 'at' h:mm a"
                      )}
                    </span>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <StatCard
                      label="Teams Matched"
                      value={`${preview.statistics.matchedTeams}/${preview.statistics.totalTeams}`}
                      icon={CheckCircle2}
                      variant="success"
                    />
                    <StatCard
                      label="Average Score"
                      value={preview.statistics.averageScore}
                      subtext="out of 100"
                      icon={Trophy}
                    />
                    <StatCard
                      label="First Choice"
                      value={`${preview.statistics.firstChoicePercentage}%`}
                      subtext={`${preview.statistics.matchedToRankedBrief} to ranked brief`}
                      icon={Target}
                      variant="info"
                    />
                    <StatCard
                      label="Top 3 Choices"
                      value={`${preview.statistics.topThreePercentage}%`}
                      icon={BarChart3}
                      variant="info"
                    />
                  </div>

                  {preview.unmatchedTeamIds.length > 0 && (
                    <div className="mt-4 p-3 rounded bg-red-50 dark:bg-red-900/20 border border-red-200">
                      <div className="flex items-center gap-2 text-red-700 dark:text-red-300">
                        <XCircle className="h-4 w-4" />
                        <span className="text-sm font-medium">
                          {preview.unmatchedTeamIds.length} teams could not be
                          matched
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Matches Table */}
                <div className="rounded-lg border bg-card overflow-hidden">
                  <div className="p-4 border-b">
                    <h3 className="font-semibold">
                      Match Preview ({selectedMatchCount} selected of {preview.matches.length} assignments)
                    </h3>
                  </div>
                  <div role="region" aria-label="Brief assignment preview" tabIndex={0} className="staff-table-scroll overflow-x-auto">
                    <table className="w-full">
                      <thead className="bg-muted/50">
                        <tr>
                          <th className="p-3 w-12"><Checkbox aria-label="Include all proposed assignments" checked={selectedMatchCount === preview.matches.length ? true : selectedMatchCount > 0 ? "indeterminate" : false} disabled={finalizeMutation.isPending} onCheckedChange={checked => setExcludedTeamIds(checked === true ? [] : preview.matches.map(match => match.teamId))} /></th>
                          <th className="text-left p-3 text-sm font-medium w-12">
                            #
                          </th>
                          <th className="text-left p-3 text-sm font-medium">
                            Team
                          </th>
                          <th className="text-left p-3 text-sm font-medium">
                            Brief
                          </th>
                          <th className="text-left p-3 text-sm font-medium">
                            Rank
                          </th>
                          <th className="text-left p-3 text-sm font-medium">
                            Score
                          </th>
                          <th className="text-left p-3 text-sm font-medium">
                            Match Factors
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.matches.map((match, index) => (
                          <MatchRow
                            key={match.teamId}
                            match={match}
                            index={index}
                            included={!excludedTeamIds.includes(match.teamId)} disabled={finalizeMutation.isPending}
                            onInclude={included => setExcludedTeamIds(ids => included ? ids.filter(id => id !== match.teamId) : [...new Set([...ids, match.teamId])])}
                          />
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <BriefAssignmentConfiguration open={showConfigDialog} onOpenChange={setShowConfigDialog} config={config} onSave={setConfig} />

      {/* Finalize Dialog */}
      <Dialog open={showFinalizeDialog} onOpenChange={setShowFinalizeDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Finalize Matching</DialogTitle>
            <DialogDescription>
              This will assign briefs to {selectedMatchCount}{" "}
              teams. This action can be reversed by staff manually.
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <div className="rounded-lg bg-muted p-4 space-y-2">
              <div className="flex justify-between text-sm">
                <span>Teams to assign:</span>
                <span className="font-medium">
                  {selectedMatchCount}
                </span>
              </div>
              <div className="flex justify-between text-sm">
                <span>First choice matches:</span>
                <span className="font-medium">
                  {selectedMatchCount ? Math.round(selectedFirstChoices / selectedMatchCount * 100) : 0}%
                </span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Unmatched teams:</span>
                <span className="font-medium">
                  {(preview?.statistics?.unmatchedTeams || 0) + excludedTeamIds.length}
                </span>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowFinalizeDialog(false)}
            >
              Cancel
            </Button>
            <Button
              onClick={handleFinalize}
              disabled={!selectedMatchCount || settingsChanged || finalizeMutation.isPending || runMatchingMutation.isPending || clearPreviewMutation.isPending || assignmentLoading || !!assignmentError || !preview}
              className="bg-green-600 hover:bg-green-700"
            >
              {finalizeMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="mr-2 h-4 w-4" />
              )}
              Confirm & Assign
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </StaffLayout>
  );
}

export default function MatchingPage() {
  return (
    <ProtectedRoute portal="staff">
      <MatchingContent />
    </ProtectedRoute>
  );
}
