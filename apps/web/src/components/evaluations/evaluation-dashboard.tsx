"use client";

import { EvaluationActivityButton, EvaluationSpendSummary, JobSpend } from "./evaluation-activity";
import { StaffOnly, useStaffPermission } from "@/components/auth/staff-only";
import { useEffect, useState, type ReactNode } from "react";
import { format } from "date-fns";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Bot,
  User,
  Play,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  CheckCircle,
  Clock,
  XCircle,
  Eye,
  Edit,
  Send,
  ClipboardList,
  ListChecks,
  Users,
  Gauge,
  Search,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { TablePagination, type PageSize } from "@/components/ui/table-pagination";
import { useDebounce } from "@/lib/hooks/use-debounce";
import { Checkbox } from "@/components/ui/checkbox";
import { PortalPageState } from "@/components/ui/portal-page";
import { cn } from "@/lib/utils";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EvaluationHeader } from "./evaluation-header";
import { UnscoredEvaluationBadge } from "./evaluation-attempt";
import { ReevaluationBanner } from "./reevaluation-banner";
import { QueueStatus } from "./queue-status";
import { isProposalEvaluation, ProposalDecisionBadge } from "./proposal-decision";
import {
  useEvaluations,
  useEvaluationJobs,
  useEvaluationStats,
  useTriggerBatchEvaluation,
  useRetryJob,
  useRequeueEvaluationJobs,
  useCancelJob,
  useQueueStatus,
  usePublishEvaluations,
  usePublicationReadiness,
  usePublishStageEvaluations,
  type Evaluation,
  type EvaluationJob,
  type EvaluationJobStatus,
} from "@/lib/api/hooks/use-evaluations";

interface EvaluationDashboardProps {
  cohortId: string;
  cohortFilter: ReactNode;
  stages?: Array<{ id: string; name: string; number: number; workflowKey?: string | null; automaticProposalReview?: boolean }>;
}

const scoreCardMetrics = [
  { key: "totalTeams", label: "Total teams", icon: Users },
  { key: "evaluated", label: "Evaluated", icon: CheckCircle },
  { key: "pending", label: "Pending", icon: Clock },
  { key: "failed", label: "Failed", icon: XCircle },
  { key: "averageScore", label: "Average score", icon: Gauge },
] as const;

const resultTableClass = "staff-table-actions min-w-[44rem] [&_thead_th]:h-10 [&_thead_th]:whitespace-nowrap [&_thead_th]:bg-muted [&_thead_th]:text-xs [&_thead_th]:font-semibold [&_tbody_td]:py-3";
const tabClass = "h-9 flex-1 gap-2 rounded-lg px-2.5 font-semibold motion-reduce:transition-none data-[state=active]:bg-card sm:flex-none";

const jobStatusConfig: Record<EvaluationJobStatus, { label: string; color: string; icon: LucideIcon }> = {
  pending: { label: "Queued", color: "bg-amber-500/10 text-amber-700 dark:text-amber-300", icon: Clock },
  processing: { label: "Processing", color: "bg-sky-500/10 text-sky-700 dark:text-sky-300", icon: Loader2 },
  completed: { label: "Completed", color: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300", icon: CheckCircle },
  failed: { label: "Failed", color: "bg-destructive/10 text-destructive dark:text-rose-300", icon: XCircle },
  cancelled: { label: "Cancelled", color: "bg-muted text-muted-foreground", icon: XCircle },
};

export function EvaluationDashboard({ cohortId, cohortFilter, stages }: EvaluationDashboardProps) {
  const canManage = useStaffPermission("manage");
  const queryClient = useQueryClient();
  const [selectedStageId, setSelectedStageId] = useState<string>("");
  const [activeTab, setActiveTab] = useState("evaluations");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search.trim(), 300);
  const [jobStatus, setJobStatus] = useState<EvaluationJobStatus | "all">("all");
  const [failureHistory, setFailureHistory] = useState(false);
  const [publication, setPublication] = useState("all");
  const [evaluationPage, setEvaluationPage] = useState(1);
  const [jobsPage, setJobsPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(25);
  const [showTriggerDialog, setShowTriggerDialog] = useState(false);
  const [showRequeueDialog, setShowRequeueDialog] = useState(false);
  const [showPublishStageDialog, setShowPublishStageDialog] = useState(false);
  const [requeueStatus, setRequeueStatus] = useState("both");
  const [selectedEvaluations, setSelectedEvaluations] = useState<string[]>([]);
  const selectedStage = stages?.find(stage => stage.id === selectedStageId);
  const proposalSelected = selectedStage?.workflowKey === "proposal";

  const evaluationsQuery = useEvaluations({
    cohortId,
    stageId: selectedStageId || undefined,
    search: debouncedSearch || undefined,
    isPublished: publication === "all" ? undefined : publication === "published",
    page: evaluationPage, limit: pageSize,
  });
  const jobsQuery = useEvaluationJobs({
    cohortId,
    stageId: selectedStageId || undefined,
    search: debouncedSearch || undefined,
    status: jobStatus === "all" ? undefined : jobStatus,
    latestOnly: jobStatus === "failed" ? !failureHistory : undefined,
    page: jobsPage, limit: pageSize,
  });
  const { data: stats } = useEvaluationStats(cohortId, selectedStageId || null);

  const triggerBatchMutation = useTriggerBatchEvaluation();
  const retryJobMutation = useRetryJob();
  const requeueMutation = useRequeueEvaluationJobs();
  const cancelJobMutation = useCancelJob();
  const publishMutation = usePublishEvaluations();
  const publicationReadiness = usePublicationReadiness(cohortId, selectedStageId);
  const publishStageMutation = usePublishStageEvaluations();

  const evaluations = evaluationsQuery.data?.data || [];
  const jobs = jobsQuery.data?.data || [];
  const evaluationTotal = evaluationsQuery.data?.total ?? 0;
  const jobsTotal = jobsQuery.data?.total ?? 0;
  // A retry, cancellation or polling update can remove the last row on a page.
  useEffect(() => {
    if (evaluationsQuery.isSuccess && !evaluationsQuery.isFetching) setEvaluationPage(page => Math.min(page, Math.max(1, Math.ceil(evaluationTotal / pageSize))));
  }, [evaluationTotal, pageSize, evaluationsQuery.isSuccess, evaluationsQuery.isFetching]);
  useEffect(() => {
    if (jobsQuery.isSuccess && !jobsQuery.isFetching) setJobsPage(page => Math.min(page, Math.max(1, Math.ceil(jobsTotal / pageSize))));
  }, [jobsTotal, pageSize, jobsQuery.isSuccess, jobsQuery.isFetching]);
  function resetPages() { setEvaluationPage(1); setJobsPage(1); setSelectedEvaluations([]); }
  function changeSearch(value: string) { setSearch(value); resetPages(); }
  function changePageSize(size: PageSize) { setPageSize(size); resetPages(); }
  const queueAction = selectedStage && jobsQuery.isSuccess && jobsTotal === 0 && !search.trim() && jobStatus === "all" ? (
    <StaffOnly permission="manage">
      <Button className="mt-4" variant="outline" onClick={() => setShowTriggerDialog(true)}>
        Queue eligible submissions
      </Button>
    </StaffOnly>
  ) : null;

  function changeStage(value: string) {
    setSelectedStageId(value === "all" ? "" : value);
    setPublication("all");
    resetPages();
  }

  const handleTriggerEvaluation = async () => {
    if (!selectedStageId) {
      toast.error("Please select a stage");
      return;
    }

    try {
      const result = await triggerBatchMutation.mutateAsync({ cohortId, stageId: selectedStageId, activate: true });
      queryClient.invalidateQueries({ queryKey: ["evaluations"] });
      setShowTriggerDialog(false);
      if (result.queued > 0) { changeSearch(""); setJobStatus("all"); setJobsPage(1); setActiveTab("jobs"); }
    } catch {
      // Error handled by mutation
    }
  };

  const handleRetry = async (jobId: string) => {
    try {
      await retryJobMutation.mutateAsync(jobId);
      queryClient.invalidateQueries({ queryKey: ["evaluations", "jobs"] });
      setJobStatus("all"); setJobsPage(1);
    } catch {
      // Error handled by mutation
    }
  };

  const handleCancel = async (jobId: string) => {
    try {
      await cancelJobMutation.mutateAsync(jobId);
      queryClient.invalidateQueries({ queryKey: ["evaluations", "jobs"] });
    } catch {
      // Error handled by mutation
    }
  };

  const handleRequeue = async () => {
    if (!selectedStageId) return;
    try {
      await requeueMutation.mutateAsync({ cohortId, stageId: selectedStageId,
        statuses: requeueStatus === "both" ? ["failed", "cancelled"] : [requeueStatus as "failed" | "cancelled"] });
      setShowRequeueDialog(false);
      changeSearch(""); setJobStatus("all"); setJobsPage(1); setActiveTab("jobs");
    } catch { /* Mutation reports the error. */ }
  };

  const handlePublish = async () => {
    if (selectedEvaluations.length === 0) {
      toast.error("No evaluations selected");
      return;
    }

    try {
      await publishMutation.mutateAsync(selectedEvaluations);
      queryClient.invalidateQueries({ queryKey: ["evaluations"] });
      setSelectedEvaluations([]);
    } catch {
      // Error handled by mutation
    }
  };


  return (
    <div className="space-y-5">
      <EvaluationHeader
        action={canManage && (
          <Button onClick={() => setShowTriggerDialog(true)} className="rounded-xl px-4 font-semibold shadow-sm shadow-primary/20">
            <Play aria-hidden className="size-4" /> Trigger Evaluation
          </Button>
        )}
        queue={canManage && <QueueStatus cohortId={cohortId} stageId={selectedStageId} stageNumber={selectedStage?.number} />}
      />

      {canManage && <ReevaluationBanner cohortId={cohortId} />}
      <EvaluationSpendSummary cohortId={cohortId} stageId={selectedStageId || undefined} />

      <Tabs value={activeTab} onValueChange={tab => { setActiveTab(tab); setSelectedEvaluations([]); }}>
        <div className="min-w-0 overflow-hidden rounded-[1.375rem] border bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
            <TabsList aria-label="Evaluation workspace" className="h-auto w-full justify-start rounded-xl border bg-muted/65 p-1 sm:w-auto">
              <TabsTrigger value="evaluations" className={tabClass}>
                <ListChecks aria-hidden className="size-4 shrink-0" />
                Evaluations <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">({evaluationTotal})</span>
              </TabsTrigger>
              <TabsTrigger value="jobs" className={tabClass}>
                <ClipboardList aria-hidden className="size-4 shrink-0" />
                Jobs <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">({jobsTotal})</span>
              </TabsTrigger>
            </TabsList>

            <div className="grid w-full gap-2 sm:w-auto sm:grid-cols-[auto_auto] sm:gap-3">
              {cohortFilter}
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Label htmlFor="evaluation-stage" className="text-xs font-semibold text-muted-foreground">Stage</Label>
                <Select value={selectedStageId || "all"} onValueChange={changeStage}>
                  <SelectTrigger id="evaluation-stage" title={selectedStage?.name} className="h-9 w-full min-w-0 gap-2 bg-background px-3 sm:w-60">
                    <SelectValue placeholder="All Stages" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Stages</SelectItem>
                    {stages?.map(stage => (
                      <SelectItem key={stage.id} value={stage.id}>Stage {stage.number}: {stage.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-3 border-t bg-muted/20 px-4 py-3 sm:px-5">
            <div className="min-w-48 flex-1">
              <Label htmlFor="evaluation-team-search" className="mb-1.5 block text-xs font-semibold text-muted-foreground">Search teams</Label>
              <div className="relative"><Search aria-hidden className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
                <Input id="evaluation-team-search" value={search} maxLength={200} placeholder="Search by team name…" className="h-9 bg-background pl-9 pr-9"
                  onChange={event => changeSearch(event.target.value)} />
                {search && <Button type="button" variant="ghost" size="icon" className="absolute right-0 top-0 size-9" aria-label="Clear team search" onClick={() => changeSearch("")}><X aria-hidden className="size-4" /></Button>}
              </div>
            </div>
            <div className="w-full sm:w-52">
              {activeTab === "jobs" ? <><Label htmlFor="evaluation-job-status" className="mb-1.5 block text-xs font-semibold text-muted-foreground">Job status</Label>
                <Select value={jobStatus} onValueChange={value => { setJobStatus(value as EvaluationJobStatus | "all"); setJobsPage(1); }}>
                  <SelectTrigger id="evaluation-job-status" className="h-9 bg-background"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="all">All job statuses</SelectItem>{Object.entries(jobStatusConfig).map(([value, config]) => <SelectItem key={value} value={value}>{config.label}</SelectItem>)}</SelectContent>
                </Select></> : <><Label htmlFor="evaluation-publication" className="mb-1.5 block text-xs font-semibold text-muted-foreground">Publication</Label>
                <Select value={publication} onValueChange={value => { setPublication(value); setEvaluationPage(1); setSelectedEvaluations([]); }}>
                  <SelectTrigger id="evaluation-publication" className="h-9 bg-background"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="all">All results</SelectItem><SelectItem value="published">Published</SelectItem><SelectItem value="unpublished">Unpublished</SelectItem></SelectContent>
                </Select></>}
            </div>
          </div>

          {activeTab === "jobs" && jobStatus === "failed" && <div className="flex flex-wrap items-center gap-3 border-t px-4 py-3 sm:px-5">
            <Label htmlFor="evaluation-failure-history" className="text-xs font-semibold text-muted-foreground">Failure view</Label>
            <Select value={failureHistory ? "history" : "current"} onValueChange={value => { setFailureHistory(value === "history"); setJobsPage(1); }}>
              <SelectTrigger id="evaluation-failure-history" className="h-9 w-full sm:w-60"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="current">Unresolved failures</SelectItem><SelectItem value="history">All failed attempts (history)</SelectItem></SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Earlier failures are kept in history when a newer attempt exists.</p>
          </div>}

          {stats && selectedStageId && (
            <dl aria-label="Stage evaluation statistics" className="grid grid-cols-2 gap-px border-y bg-border/70 sm:grid-cols-3 xl:grid-cols-5">
              {scoreCardMetrics.map(({ key, label, icon: Icon }) => (
                <div key={key} className="flex min-w-0 items-center gap-2.5 bg-card px-3 py-3 sm:px-4">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><Icon aria-hidden className="size-4" /></span>
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="text-base font-bold tabular-nums">
                      {stats[key] == null ? "—" : key === "averageScore" ? `${stats[key]}%` : stats[key].toLocaleString()}
                    </dd>
                  </div>
                </div>
              ))}
            </dl>
          )}

          <TabsContent value="evaluations" className="mt-0 border-t focus-visible:ring-inset">
            {(proposalSelected || evaluations.some(isProposalEvaluation)) && <div role="note" className="space-y-1 border-b bg-muted/30 px-4 py-3 text-sm sm:px-5">
              <p className="font-semibold">Proposal decisions</p>
              <p className="text-muted-foreground">Publish completed proposal assessments with AI scores alone, or add staff overrides. Publishing releases the decision, scores and feedback to the team. <Link className="font-medium text-primary underline underline-offset-4" href="/staff/submissions/review">Open submissions review</Link></p>
            </div>}
            {canManage && <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/30 px-4 py-3 sm:px-5">
              <div><p className="text-sm font-semibold">Publish a stage</p><p className="text-xs text-muted-foreground">{selectedStageId ? `${publicationReadiness.data?.ready ?? "…"} assessments ready across all pages. Search and table filters do not limit this action.` : "Select a stage to publish all its ready assessments."}</p></div>
              <Button variant="outline" size="sm" disabled={!selectedStageId || publicationReadiness.isError || !publicationReadiness.data?.ready || publishStageMutation.isPending} onClick={() => setShowPublishStageDialog(true)}><Send aria-hidden className="size-4" /> Publish all ready</Button>
            </div>}
            {canManage && selectedEvaluations.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-primary/5 px-4 py-2 sm:px-5">
                <span className="text-sm font-medium">{selectedEvaluations.length} selected</span>
                <Button size="sm" onClick={handlePublish} disabled={publishMutation.isPending}>
                  {publishMutation.isPending ? <Loader2 aria-hidden className="motion-safe:animate-spin" /> : <Send aria-hidden />}
                  Publish
                </Button>
              </div>
            )}

            {evaluationsQuery.isError ? (
              <div className="p-4"><PortalPageState title="Could not load evaluation results" retry={() => void evaluationsQuery.refetch()} /></div>
            ) : (
              <EvaluationsTable
                evaluations={evaluations}
                isLoading={evaluationsQuery.isLoading}
                selectedIds={selectedEvaluations}
                onSelectionChange={setSelectedEvaluations}
                emptyAction={queueAction}
              />
            )}
            {!evaluationsQuery.isError && evaluationsQuery.data && <div role="region" aria-label="Evaluation results pagination" className="border-t px-4 py-3 sm:px-5">
              <TablePagination page={evaluationPage} pageSize={pageSize} totalItems={evaluationTotal} totalPages={Math.ceil(evaluationTotal / pageSize)}
                onPageChange={page => { setEvaluationPage(page); setSelectedEvaluations([]); }} onPageSizeChange={changePageSize} className="flex-wrap gap-3 [&>div]:flex-wrap" />
            </div>}
          </TabsContent>

          <TabsContent value="jobs" className="mt-0 border-t focus-visible:ring-inset">
            {canManage && <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-3 sm:px-5">
              <p className="text-xs text-muted-foreground">{selectedStage ? "Re-enqueue failed or cancelled work for this cohort and stage." : "Select a stage to re-enqueue failed or cancelled jobs."}</p>
              <Button variant="outline" size="sm" disabled={!selectedStageId || requeueMutation.isPending} onClick={() => setShowRequeueDialog(true)}><RefreshCw aria-hidden className="size-4" /> Re-enqueue jobs</Button>
            </div>}
            {canManage && requeueMutation.data && requeueMutation.variables?.cohortId === cohortId && requeueMutation.variables.stageId === selectedStageId && (
              <div role="status" aria-label="Re-enqueue results" className="space-y-2 border-b bg-muted/30 px-4 py-3 text-sm sm:px-5">
                <p className="font-medium">{requeueMutation.data.queued ? `${requeueMutation.data.queued} jobs re-enqueued` : "No jobs were re-enqueued"}</p>
                <p className="text-muted-foreground">{requeueMutation.data.skipped} skipped · {requeueMutation.data.failed} could not be re-enqueued. The stage queue activation has not changed.</p>
                {Object.entries(requeueMutation.data.skipReasons ?? {}).length > 0 && <ul className="list-inside list-disc text-muted-foreground">
                  {Object.entries(requeueMutation.data.skipReasons ?? {}).map(([reason, count]) => <li key={reason}>{reason}: {count}</li>)}
                </ul>}
              </div>
            )}
            {jobsQuery.isError ? (
              <div className="p-4"><PortalPageState title="Could not load evaluation jobs" retry={() => void jobsQuery.refetch()} /></div>
            ) : (
              <JobsTable
                jobs={jobs}
                isLoading={jobsQuery.isLoading}
                onRetry={handleRetry}
                onCancel={handleCancel}
                emptyAction={queueAction}
              />
            )}
            {!jobsQuery.isError && jobsQuery.data && <div role="region" aria-label="Evaluation jobs pagination" className="border-t px-4 py-3 sm:px-5">
              <TablePagination page={jobsPage} pageSize={pageSize} totalItems={jobsTotal} totalPages={Math.ceil(jobsTotal / pageSize)}
                onPageChange={setJobsPage} onPageSizeChange={changePageSize} className="flex-wrap gap-3 [&>div]:flex-wrap" />
            </div>}
          </TabsContent>
        </div>
      </Tabs>

      <StaffOnly permission="manage"><Dialog open={showPublishStageDialog} onOpenChange={open => { if (!publishStageMutation.isPending) setShowPublishStageDialog(open); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Publish all ready evaluations</DialogTitle><DialogDescription>Stage {selectedStage?.number}: {selectedStage?.name}. This publishes every current, completed assessment for this cohort and stage, across all pages.</DialogDescription></DialogHeader>
          <p className="text-sm text-muted-foreground">No human score is required. Staff overrides take precedence where provided. Drafts, outdated results, unfinished jobs and already published assessments are skipped. Staff can update scores after publication.</p>
          <DialogFooter><Button variant="outline" disabled={publishStageMutation.isPending} onClick={() => setShowPublishStageDialog(false)}>Cancel</Button><Button disabled={publishStageMutation.isPending || !selectedStageId} onClick={async () => {
            try { await publishStageMutation.mutateAsync({ cohortId, stageId: selectedStageId }); setShowPublishStageDialog(false); setSelectedEvaluations([]); } catch { /* Mutation reports errors. */ }
          }}>{publishStageMutation.isPending && <Loader2 aria-hidden className="size-4 animate-spin" />} Publish entire stage</Button></DialogFooter>
        </DialogContent>
      </Dialog></StaffOnly>

      <StaffOnly permission="manage"><Dialog open={showRequeueDialog} onOpenChange={open => { if (!requeueMutation.isPending) setShowRequeueDialog(open); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Re-enqueue evaluation jobs</DialogTitle>
            <DialogDescription>For the selected cohort only · Stage {selectedStage?.number}: {selectedStage?.name}</DialogDescription></DialogHeader>
          <div className="space-y-4 py-3">
            <div className="space-y-2"><Label htmlFor="requeue-status">Jobs to re-enqueue</Label>
              <Select value={requeueStatus} onValueChange={setRequeueStatus} disabled={requeueMutation.isPending}><SelectTrigger id="requeue-status"><SelectValue /></SelectTrigger><SelectContent>
                <SelectItem value="both">Failed and cancelled</SelectItem><SelectItem value="failed">Failed only</SelectItem><SelectItem value="cancelled">Cancelled only</SelectItem>
              </SelectContent></Select></div>
            <p className="text-sm text-muted-foreground">Includes all matching jobs across every page, regardless of team search. Each eligible team gets a fresh job with three automatic attempts. Previous logs and spend are retained.</p>
            <p className="text-sm text-muted-foreground">Newer jobs, completed assessments and obsolete submissions are skipped. This action keeps the queue’s current paused or running state.</p>
          </div>
          <DialogFooter><Button variant="outline" disabled={requeueMutation.isPending} onClick={() => setShowRequeueDialog(false)}>Cancel</Button>
            <Button disabled={!selectedStageId || requeueMutation.isPending} onClick={handleRequeue}>{requeueMutation.isPending && <Loader2 aria-hidden className="motion-safe:animate-spin" />} Re-enqueue matching jobs</Button></DialogFooter>
        </DialogContent>
      </Dialog></StaffOnly>

      {/* Trigger Dialog */}
      <StaffOnly permission="manage"><Dialog open={showTriggerDialog} onOpenChange={setShowTriggerDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Trigger AI Evaluation</DialogTitle>
            <DialogDescription>
              Queue eligible submissions and activate this stage independently
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="trigger-evaluation-stage">Stage</Label>
              <Select value={selectedStageId} onValueChange={changeStage}>
                <SelectTrigger id="trigger-evaluation-stage" className="w-full">
                  <SelectValue placeholder="Select stage" />
                </SelectTrigger>
                <SelectContent>
                  {stages?.map((stage) => (
                    <SelectItem key={stage.id} value={stage.id}>
                      Stage {stage.number}: {stage.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="rounded-lg border bg-muted/50 p-3">
              <div className="flex items-center gap-2 text-sm">
                <Bot className="h-4 w-4 text-primary" />
                <span className="font-medium">{proposalSelected ? "Outstanding proposals" : "Submission evaluation"}</span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {proposalSelected
                  ? selectedStage?.automaticProposalReview
                    ? "Assessments remain private until published. Publishing approves eligible teams scoring at least 3 out of 5 on all six criteria, or releases feedback requesting changes."
                    : "AI reviews the current proposal and readable evidence against the approved brief. Staff make the approval decision."
                  : "The evaluator reviews the submitted evidence using the selected stage’s criteria."}
              </p>
            </div>
            <p className="text-xs text-muted-foreground">Other active stage queues keep running. Paused stages stay held until staff activate them. Any attempt already running can finish. Warmup jobs without a submitted proposal for their current brief are skipped; proposal evaluation is never started as a dependency.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowTriggerDialog(false)}>
              Cancel
            </Button>
            <Button onClick={handleTriggerEvaluation} disabled={triggerBatchMutation.isPending || !selectedStageId}>
              {triggerBatchMutation.isPending && <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />}
              {proposalSelected ? "Evaluate outstanding proposals" : "Start AI evaluation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog></StaffOnly>
    </div>
  );
}


function LoadingTable({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 p-10 text-sm text-muted-foreground">
      <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> {children}
    </div>
  );
}

function EmptyTable({ icon: Icon, title, hint, action }: { icon: LucideIcon; title: string; hint: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-5 py-12 text-center">
      <span className="mb-3 grid size-11 place-items-center rounded-xl border bg-muted/60 text-muted-foreground"><Icon aria-hidden className="size-5" /></span>
      <h2 className="text-sm font-bold">{title}</h2>
      <p className="mt-1 max-w-xs text-sm leading-relaxed text-muted-foreground">{hint}</p>
      {action}
    </div>
  );
}

function EvaluationsTable({
  evaluations,
  isLoading,
  selectedIds,
  onSelectionChange,
  emptyAction,
}: {
  evaluations: Evaluation[];
  isLoading: boolean;
  selectedIds: string[];
  onSelectionChange: (ids: string[]) => void;
  emptyAction?: ReactNode;
}) {
  if (isLoading) return <LoadingTable>Loading evaluation results…</LoadingTable>;
  if (evaluations.length === 0) {
    return <EmptyTable icon={Bot} title="No evaluation results yet" hint="Completed evaluations appear here." action={emptyAction} />;
  }

  const toggleSelection = (id: string) => {
    if (selectedIds.includes(id)) {
      onSelectionChange(selectedIds.filter((i) => i !== id));
    } else {
      onSelectionChange([...selectedIds, id]);
    }
  };

    const publishable = evaluations.filter(evaluation => !evaluation.isPublished && ((evaluation.aiEvaluatedAt && evaluation.aiOverallScore != null) || evaluation.humanEvaluatedAt));
  const allSelected = publishable.length > 0 && publishable.every(evaluation => selectedIds.includes(evaluation.id));
  const toggleAll = () => {
    if (allSelected) {
      onSelectionChange([]);
    } else {
      onSelectionChange(publishable.map((e) => e.id));
    }
  };

  return (
    <Table scrollLabel="Evaluation results" className={resultTableClass}>
      <TableHeader>
        <TableRow>
          <StaffOnly permission="manage"><TableHead className="w-12">
            {publishable.length > 0 && <Checkbox
              aria-label="Select all publishable evaluations"
              checked={allSelected ? true : selectedIds.length > 0 ? "indeterminate" : false}
              disabled={publishable.length === 0}
              onCheckedChange={toggleAll}
            />}
          </TableHead></StaffOnly>
          <TableHead>Team</TableHead>
          <TableHead>Stage</TableHead>
          <TableHead>AI spend (USD)</TableHead>
          <TableHead>AI Score</TableHead>
          <TableHead>Reviewed total</TableHead>
          <TableHead>Final</TableHead>
          <TableHead>Tokens</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="w-12"><span className="sr-only">Actions</span></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {evaluations.map((evaluation) => {
          const legacyWarmup = evaluation.stage?.workflowKey === "warmup" && evaluation.aiScores?.length === 1
            ? evaluation.aiScores.find(score => score.criterionId === "warmup_web_app")
            : undefined;

          const isSelected = selectedIds.includes(evaluation.id);
          const isProposal = isProposalEvaluation(evaluation);
          const teamName = evaluation.team?.name || "Unknown";
          const aiScore = evaluation.aiOverallScore == null ? undefined : Math.round(evaluation.aiOverallScore);

          return <TableRow key={evaluation.id} data-state={isSelected ? "selected" : undefined}>
            <StaffOnly permission="manage"><TableCell>
              <Checkbox
                aria-label={`Select evaluation for ${teamName}`}
                checked={isSelected}
                disabled={!publishable.some(item => item.id === evaluation.id)}
                onCheckedChange={() => toggleSelection(evaluation.id)}
              />
            </TableCell></StaffOnly>
            <TableCell className="min-w-40 font-semibold [overflow-wrap:anywhere]">
              {teamName}
            </TableCell>
            <TableCell>
              {evaluation.stage ? <Badge variant="outline" title={evaluation.stage.name} className="bg-muted/50 text-muted-foreground">Stage {evaluation.stage.number}</Badge> : "—"}
            </TableCell>
            <TableCell><JobSpend spend={evaluation.spend} /></TableCell>
            <TableCell>
              {legacyWarmup ? (
                <Badge variant="outline">{legacyWarmup.score === 1 ? "Passed" : "Needs changes"}</Badge>
              ) : aiScore != null ? (
                <div className="flex items-center gap-2.5 whitespace-nowrap">
                  <span className="w-9 font-bold tabular-nums">{aiScore}%</span>
                  <span aria-hidden className="h-1.5 w-12 overflow-hidden rounded-full bg-muted">
                    <span className="block h-full rounded-full bg-emerald-600 dark:bg-emerald-400" style={{ width: `${Math.max(0, Math.min(aiScore, 100))}%` }} />
                  </span>
                </div>
              ) : (
                <UnscoredEvaluationBadge evaluation={evaluation} />
              )}
            </TableCell>
            <TableCell>
              {evaluation.humanOverallScore != null ? (
                <Badge variant="outline" className="border-sky-500/20 bg-sky-500/10 text-sky-700 dark:text-sky-300">
                  <User className="mr-1 h-3 w-3" />
                  {Math.round(evaluation.humanOverallScore)}%
                </Badge>
              ) : (
                <Badge variant="outline">{aiScore != null ? "AI retained" : "Not scored"}</Badge>
              )}
            </TableCell>
            <TableCell>
              {!legacyWarmup && evaluation.finalScore != null ? (
                <span className="font-bold tabular-nums">{Math.round(evaluation.finalScore)}%</span>
              ) : (
                "-"
              )}
            </TableCell>
            <TableCell>
              {evaluation.spend ? (
                <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                  {((evaluation.spend.inputTokens + evaluation.spend.outputTokens + evaluation.spend.thinkingTokens) / 1000).toFixed(1)}k tokens
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">-</span>
              )}
            </TableCell>
            <TableCell>
              {isProposal && <div className="mb-1"><ProposalDecisionBadge evaluation={evaluation} /></div>}
              {evaluation.isPublished ? (
                <Badge variant="outline" className="border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">Published</Badge>
              ) : (
                <Badge variant="secondary">Draft</Badge>
              )}
            </TableCell>
            <TableCell>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${teamName}`}>
                    <MoreHorizontal aria-hidden className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem asChild>
                    <Link href={`/staff/evaluations/${evaluation.id}`}>
                      <Eye className="mr-2 h-4 w-4" />
                      View Details
                    </Link>
                  </DropdownMenuItem>
                  {isProposal && evaluation.proposalContext?.submissionId && <DropdownMenuItem asChild>
                    <Link href={`/staff/submissions/proposals/${evaluation.proposalContext.submissionId}`}><ClipboardList className="mr-2 h-4 w-4" />Review proposal</Link>
                  </DropdownMenuItem>}
                  {<StaffOnly permission="review"><DropdownMenuItem asChild>
                    <Link href={`/staff/evaluations/${evaluation.id}/score`}>
                      <Edit className="mr-2 h-4 w-4" />
                      Human Score
                    </Link>
                  </DropdownMenuItem></StaffOnly>}
                </DropdownMenuContent>
              </DropdownMenu>
            </TableCell>
          </TableRow>;
        })}
      </TableBody>
    </Table>
  );
}

const stepLabels: Record<string, string> = {
  FETCH_SUBMISSION: "Fetching submission...",
  FETCH_GITHUB: "Analyzing GitHub repo...",
  ANALYZE_CODE: "Running code analysis...",
  ANALYZE_DOCUMENTS: "Processing documents...",
  GENERATE_SCORES: "AI generating scores...",
  SAVE_RESULTS: "Saving results...",
};

function JobsTable({
  jobs,
  isLoading,
  onRetry,
  onCancel,
  emptyAction,
}: {
  jobs: EvaluationJob[];
  isLoading: boolean;
  onRetry: (id: string) => void;
  onCancel: (id: string) => void;
  emptyAction?: ReactNode;
}) {
  const canManageQueue = useStaffPermission("manage");
  const { data: queueStatus } = useQueueStatus(canManageQueue);
  if (isLoading) return <LoadingTable>Loading evaluation jobs…</LoadingTable>;
  if (jobs.length === 0) {
    return <EmptyTable icon={Clock} title="No jobs for this selection" hint="Try another stage, job status or team search. New jobs appear after eligible submissions are queued." action={emptyAction} />;
  }


  return (
    <>
      {jobs.filter(job => job.status === "processing").map(job => (
        <div key={job.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-500/15 bg-sky-500/5 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-sky-500/10 text-sky-700 dark:text-sky-300">
              <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />
            </span>
            <div className="min-w-0">
              <p className="break-words text-sm font-semibold">{job.team?.name ?? "Evaluation in progress"}</p>
              <p className="text-xs text-muted-foreground">{stepLabels[job.currentStep?.toUpperCase().replaceAll("-", "_") || ""] || "Processing…"}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs font-semibold tabular-nums text-sky-700 dark:text-sky-300">
            <span aria-hidden className="h-1.5 w-20 overflow-hidden rounded-full bg-sky-500/15 sm:w-28">
              <span className="block h-full rounded-full bg-sky-500 motion-safe:transition-[width] motion-safe:duration-500" style={{ width: `${job.progress}%` }} />
            </span>
            {job.progress}%
          </div>
        </div>
      ))}

      <Table scrollLabel="Evaluation jobs" className={resultTableClass}>
        <TableHeader>
          <TableRow>
            <TableHead>Team</TableHead>
            <TableHead>Stage</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Progress</TableHead>
            <TableHead>AI spend (USD)</TableHead>
            <TableHead>Duration</TableHead>
            <TableHead>Created</TableHead>
            <TableHead className="w-12"><span className="sr-only">Actions</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {jobs.map((job) => {
            const status = jobStatusConfig[job.status];
            const StatusIcon = status.icon;
            const isProcessing = job.status === "processing";
            const isCompleted = job.status === "completed";
            const isWaitingToRetry = job.status === "pending" && job.attempts > 0;
            const awaitingActivation = job.status === "pending" && queueStatus && !(queueStatus.scopes ? queueStatus.scopes.some(scope => scope.cohortId === job.cohortId && scope.stageId === job.stageId && !scope.paused) : !queueStatus.paused && queueStatus.activeScope?.cohortId === job.cohortId && queueStatus.activeScope?.stageId === job.stageId);
            const teamName = job.team?.name || "Unknown";

            return (
              <TableRow key={job.id}>
                <TableCell className="min-w-40 font-semibold [overflow-wrap:anywhere]">
                  {teamName}
                </TableCell>
                <TableCell>
                  {job.stage ? `Stage ${job.stage.number}` : "-"}
                </TableCell>
                <TableCell>
                  <Badge variant="outline" className={cn("border-transparent", status.color)}>
                    <StatusIcon aria-hidden className={cn("size-3", isProcessing && "motion-safe:animate-spin")} />
                    {awaitingActivation ? "Awaiting stage activation" : isWaitingToRetry ? "Waiting to retry" : status.label}
                  </Badge>
                </TableCell>
                <TableCell>
                  {isProcessing || isCompleted ? (
                    <div className="flex items-center gap-2">
                      <div aria-hidden className="h-1.5 w-14 overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn("h-full rounded-full motion-safe:transition-[width]", isCompleted ? "bg-emerald-500" : "bg-sky-500")}
                          style={{ width: `${job.progress}%` }}
                        />
                      </div>
                      <span className="w-8 text-xs tabular-nums text-muted-foreground">{job.progress}%</span>
                    </div>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {job.status === "failed" && job.progress > 0 ? `Stopped at ${job.progress}%` : "—"}
                    </span>
                  )}
                </TableCell>
                <TableCell><JobSpend spend={job.spend} /></TableCell>
                <TableCell>
                  {isProcessing ? (
                    <span className="text-xs text-muted-foreground">Running...</span>
                  ) : isCompleted && job.processingTimeMs != null ? (
                    <span className="text-xs">{(job.processingTimeMs / 1000).toFixed(1)}s</span>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                  {format(new Date(job.createdAt), "MMM d, h:mm a")}
                </TableCell>
                <TableCell>
                  <div className="flex items-center justify-end gap-1">
                  <EvaluationActivityButton jobId={job.id} failure={job.status === "failed" || !!job.error} />
                  {(["failed", "cancelled", "pending"].includes(job.status)) && (
                    <StaffOnly permission="manage"><DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-8" aria-label={`Job actions for ${teamName}`}>
                          <MoreHorizontal aria-hidden className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {["failed", "cancelled"].includes(job.status) && (
                          <StaffOnly permission="manage"><DropdownMenuItem onClick={() => onRetry(job.id)}>
                            <RefreshCw className="mr-2 h-4 w-4" />
                            Re-enqueue
                          </DropdownMenuItem></StaffOnly>
                        )}
                        {job.status === "pending" && (
                          <StaffOnly permission="manage"><DropdownMenuItem onClick={() => onCancel(job.id)}>
                            <XCircle className="mr-2 h-4 w-4" />
                            Cancel
                          </DropdownMenuItem></StaffOnly>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu></StaffOnly>
                  )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </>
  );
}
