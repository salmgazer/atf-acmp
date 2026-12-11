"use client";

import { StaffOnly } from "@/components/auth/staff-only";
import { useState, type ReactNode } from "react";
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
  AlertCircle,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { QueueStatus } from "./queue-status";
import {
  useEvaluations,
  useEvaluationJobs,
  useEvaluationStats,
  useTriggerBatchEvaluation,
  useRetryJob,
  useCancelJob,
  usePublishEvaluations,
  Evaluation,
  EvaluationJob,
  EvaluationJobStatus,
} from "@/lib/api/hooks/use-evaluations";

interface EvaluationDashboardProps {
  cohortId: string;
  stages?: Array<{ id: string; name: string; number: number; workflowKey?: string | null; automaticProposalReview?: boolean }>;
}

const jobStatusConfig: Record<
  EvaluationJobStatus,
  { label: string; variant: "default" | "secondary" | "destructive" | "outline"; icon: any }
> = {
  pending: { label: "Queued", variant: "outline", icon: Clock },
  processing: { label: "Processing", variant: "secondary", icon: Loader2 },
  completed: { label: "Completed", variant: "default", icon: CheckCircle },
  failed: { label: "Failed", variant: "destructive", icon: XCircle },
  cancelled: { label: "Cancelled", variant: "outline", icon: XCircle },
};

export function EvaluationDashboard({ cohortId, stages }: EvaluationDashboardProps) {
  const queryClient = useQueryClient();
  const [selectedStageId, setSelectedStageId] = useState<string>("");
  const [activeTab, setActiveTab] = useState("evaluations");
  const [showTriggerDialog, setShowTriggerDialog] = useState(false);
  const [selectedEvaluations, setSelectedEvaluations] = useState<string[]>([]);

  const { data: evaluationsData, isLoading: evaluationsLoading } = useEvaluations({
    cohortId,
    stageId: selectedStageId || undefined,
  });
  const { data: jobsData, isLoading: jobsLoading } = useEvaluationJobs({
    cohortId,
    stageId: selectedStageId || undefined,
  });
  const { data: stats } = useEvaluationStats(cohortId, selectedStageId || null);

  const triggerBatchMutation = useTriggerBatchEvaluation();
  const retryJobMutation = useRetryJob();
  const cancelJobMutation = useCancelJob();
  const publishMutation = usePublishEvaluations();

  const evaluations = evaluationsData?.data || [];
  const jobs = jobsData?.data || [];
  const selectedStage = stages?.find(stage => stage.id === selectedStageId);
  const proposalSelected = selectedStage?.workflowKey === "proposal";
  const queueAction = selectedStage && jobsData && jobs.length === 0 ? (
    <StaffOnly permission="manage">
      <Button className="mt-4" variant="outline" onClick={() => setShowTriggerDialog(true)}>
        Queue eligible submissions
      </Button>
    </StaffOnly>
  ) : null;

  const handleTriggerEvaluation = async () => {
    if (!selectedStageId) {
      toast.error("Please select a stage");
      return;
    }

    try {
      const result = await triggerBatchMutation.mutateAsync({ cohortId, stageId: selectedStageId });
      queryClient.invalidateQueries({ queryKey: ["evaluations"] });
      setShowTriggerDialog(false);
      if (result.queued > 0) setActiveTab("jobs");
    } catch (error) {
      // Error handled by mutation
    }
  };

  const handleRetry = async (jobId: string) => {
    try {
      await retryJobMutation.mutateAsync(jobId);
      queryClient.invalidateQueries({ queryKey: ["evaluations", "jobs"] });
    } catch (error) {
      // Error handled by mutation
    }
  };

  const handleCancel = async (jobId: string) => {
    try {
      await cancelJobMutation.mutateAsync(jobId);
      queryClient.invalidateQueries({ queryKey: ["evaluations", "jobs"] });
    } catch (error) {
      // Error handled by mutation
    }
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
    } catch (error) {
      // Error handled by mutation
    }
  };


  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">AI Evaluations</h2>
          <p className="text-muted-foreground">
            Trigger AI evaluations and manage human scoring
          </p>
        </div>
        <StaffOnly permission="manage"><Button onClick={() => setShowTriggerDialog(true)}>
          <Play className="mr-2 h-4 w-4" />
          Trigger Evaluation
        </Button></StaffOnly>
      </div>

      {/* Queue Status */}
      <StaffOnly permission="manage"><QueueStatus /></StaffOnly>

      {/* Stage Filter */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex items-center gap-4">
            <Label>Filter by Stage:</Label>
            <Select value={selectedStageId || "all"} onValueChange={value => setSelectedStageId(value === "all" ? "" : value)}>
              <SelectTrigger className="w-64">
                <SelectValue placeholder="All Stages" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Stages</SelectItem>
                {stages?.map((stage) => (
                  <SelectItem key={stage.id} value={stage.id}>
                    Stage {stage.number}: {stage.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Stats */}
      {stats && selectedStageId && (
        <div className="grid gap-4 md:grid-cols-5">
          <Card>
            <CardContent className="pt-6 text-center">
              <div className="text-2xl font-bold">{stats.totalTeams}</div>
              <div className="text-sm text-muted-foreground">Total Teams</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6 text-center">
              <div className="text-2xl font-bold text-green-600">{stats.evaluated}</div>
              <div className="text-sm text-muted-foreground">Evaluated</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6 text-center">
              <div className="text-2xl font-bold text-amber-600">{stats.pending}</div>
              <div className="text-sm text-muted-foreground">Pending</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6 text-center">
              <div className="text-2xl font-bold text-destructive">{stats.failed}</div>
              <div className="text-sm text-muted-foreground">Failed</div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6 text-center">
              <div className="text-2xl font-bold text-primary">{stats.averageScore}%</div>
              <div className="text-sm text-muted-foreground">Avg Score</div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="evaluations">
            Evaluations ({evaluations.length})
          </TabsTrigger>
          <TabsTrigger value="jobs">
            Jobs ({jobs.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="evaluations" className="mt-6">
          {/* Bulk Actions */}
          {selectedEvaluations.length > 0 && (
            <div className="mb-4 flex items-center gap-2">
              <span className="text-sm text-muted-foreground">
                {selectedEvaluations.length} selected
              </span>
              <StaffOnly permission="manage"><Button size="sm" onClick={handlePublish} disabled={publishMutation.isPending}>
                {publishMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                <Send className="mr-2 h-4 w-4" />
                Publish
              </Button></StaffOnly>
            </div>
          )}

          <EvaluationsTable
            evaluations={evaluations}
            isLoading={evaluationsLoading}
            selectedIds={selectedEvaluations}
            onSelectionChange={setSelectedEvaluations}
            emptyAction={queueAction}
          />
        </TabsContent>

        <TabsContent value="jobs" className="mt-6">
          <JobsTable
            jobs={jobs}
            isLoading={jobsLoading}
            onRetry={handleRetry}
            onCancel={handleCancel}
            emptyAction={queueAction}
          />
        </TabsContent>
      </Tabs>

      {/* Trigger Dialog */}
      <StaffOnly permission="manage"><Dialog open={showTriggerDialog} onOpenChange={setShowTriggerDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Trigger AI Evaluation</DialogTitle>
            <DialogDescription>
              Queue eligible submissions for the selected stage
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Stage (for storing results)</Label>
              <Select value={selectedStageId} onValueChange={setSelectedStageId}>
                <SelectTrigger>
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
              <p className="text-xs text-muted-foreground">
                Results will be saved under this stage
              </p>
            </div>
            <div className="rounded-lg border bg-muted/50 p-3">
              <div className="flex items-center gap-2 text-sm">
                <Bot className="h-4 w-4 text-primary" />
                <span className="font-medium">{proposalSelected ? "Outstanding proposals" : "Submission evaluation"}</span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {proposalSelected
                  ? selectedStage?.automaticProposalReview
                    ? "AI approves eligible teams that score at least 3 out of 5 on all six criteria. Other teams receive feedback and a request to revise."
                    : "AI reviews the current proposal and readable evidence against the approved brief. Staff make the approval decision."
                  : "The evaluator reviews the submitted evidence using the selected stage’s criteria."}
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowTriggerDialog(false)}>
              Cancel
            </Button>
            <Button onClick={handleTriggerEvaluation} disabled={triggerBatchMutation.isPending || !selectedStageId}>
              {triggerBatchMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {proposalSelected ? "Evaluate outstanding proposals" : "Start AI evaluation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog></StaffOnly>
    </div>
  );
}


// Sub-components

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
  if (isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (evaluations.length === 0) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-12">
          <Bot className="h-12 w-12 text-muted-foreground mb-4" />
          <p className="text-muted-foreground">Completed evaluations appear here.</p>
          {emptyAction}
        </CardContent>
      </Card>
    );
  }

  const toggleSelection = (id: string) => {
    if (selectedIds.includes(id)) {
      onSelectionChange(selectedIds.filter((i) => i !== id));
    } else {
      onSelectionChange([...selectedIds, id]);
    }
  };

  const publishable = evaluations.filter(evaluation => !evaluation.proposalContext);
  const allSelected = publishable.length > 0 && publishable.every(evaluation => selectedIds.includes(evaluation.id));
  const toggleAll = () => {
    if (allSelected) {
      onSelectionChange([]);
    } else {
      onSelectionChange(publishable.map((e) => e.id));
    }
  };

  return (
    <Card>
      <Table>
        <TableHeader>
          <TableRow>
            <StaffOnly permission="manage"><TableHead className="w-12">
              <input
                type="checkbox"
                checked={allSelected}
                disabled={publishable.length === 0}
                onChange={toggleAll}
                className="rounded"
              />
            </TableHead></StaffOnly>
            <TableHead>Team</TableHead>
            <TableHead>Stage</TableHead>
            <TableHead>AI Score</TableHead>
            <TableHead>Human Score</TableHead>
            <TableHead>Final</TableHead>
            <TableHead>Tokens</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="w-12"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {evaluations.map((evaluation) => {
            const legacyWarmup = evaluation.stage?.workflowKey === "warmup" && evaluation.aiScores?.length === 1
              ? evaluation.aiScores.find(score => score.criterionId === "warmup_web_app")
              : undefined;

            return <TableRow key={evaluation.id}>
              <StaffOnly permission="manage"><TableCell>
                <input
                  type="checkbox"
                  checked={selectedIds.includes(evaluation.id)}
                  disabled={!!evaluation.proposalContext}
                  onChange={() => toggleSelection(evaluation.id)}
                  className="rounded"
                />
              </TableCell></StaffOnly>
              <TableCell className="font-medium">
                {evaluation.team?.name || "Unknown"}
              </TableCell>
              <TableCell>
                {evaluation.stage ? `Stage ${evaluation.stage.number}` : "-"}
              </TableCell>
              <TableCell>
                {legacyWarmup ? (
                  <Badge variant="outline">{legacyWarmup.score === 1 ? "Passed" : "Needs changes"}</Badge>
                ) : evaluation.aiOverallScore != null ? (
                  <Badge variant="outline" className="text-purple-600">
                    <Bot className="mr-1 h-3 w-3" />
                    {Math.round(evaluation.aiOverallScore)}%
                  </Badge>
                ) : (
                  <Badge variant="secondary">Pending</Badge>
                )}
              </TableCell>
              <TableCell>
                {evaluation.humanOverallScore != null ? (
                  <Badge variant="outline" className="text-blue-600">
                    <User className="mr-1 h-3 w-3" />
                    {Math.round(evaluation.humanOverallScore)}%
                  </Badge>
                ) : (
                  <Badge variant="secondary">Pending</Badge>
                )}
              </TableCell>
              <TableCell>
                {!legacyWarmup && !evaluation.proposalContext && evaluation.finalScore != null ? (
                  <span className="font-bold">{Math.round(evaluation.finalScore)}%</span>
                ) : (
                  "-"
                )}
              </TableCell>
              <TableCell>
                {evaluation.metrics?.tokensUsed ? (
                  <span className="text-xs text-muted-foreground">
                    {(evaluation.metrics.tokensUsed / 1000).toFixed(1)}k tokens
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">-</span>
                )}
              </TableCell>
              <TableCell>
                {evaluation.proposalContext ? <Badge variant="outline">AI assessment</Badge> : evaluation.isPublished ? (
                  <Badge variant="default">Published</Badge>
                ) : (
                  <Badge variant="outline">Draft</Badge>
                )}
              </TableCell>
              <TableCell>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon">
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem asChild>
                      <Link href={evaluation.proposalContext ? `/staff/submissions/proposals/${evaluation.proposalContext.submissionId}` : `/staff/evaluations/${evaluation.id}`}>
                        <Eye className="mr-2 h-4 w-4" />
                        View Details
                      </Link>
                    </DropdownMenuItem>
                    {!evaluation.proposalContext && <StaffOnly permission="review"><DropdownMenuItem asChild>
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
    </Card>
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
  if (isLoading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (jobs.length === 0) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-12">
          <Clock className="h-12 w-12 text-muted-foreground mb-4" />
          <p className="text-muted-foreground">Jobs appear here after staff queue submissions for evaluation.</p>
          {emptyAction}
        </CardContent>
      </Card>
    );
  }

  // Sort: processing first, then pending, then others by date
  const sortedJobs = [...jobs].sort((a, b) => {
    const order: Record<EvaluationJobStatus, number> = { processing: 0, pending: 1, failed: 2, completed: 3, cancelled: 4 };
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  return (
    <div className="space-y-4">
      {/* Live Processing Cards */}
      {sortedJobs.filter(j => j.status === "processing").map((job) => (
        <Card key={job.id} className="border-blue-200 bg-blue-50/50 dark:border-blue-900 dark:bg-blue-950/20">
          <CardContent className="pt-6">
            <div className="flex items-start justify-between mb-4">
              <div>
                <div className="flex items-center gap-2">
                  <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
                  <span className="font-semibold text-lg">{job.team?.name}</span>
                  <Badge variant="secondary">Stage {job.stage?.number}</Badge>
                </div>
                <p className="text-sm text-blue-600 mt-1">
                  {job.currentStep ? stepLabels[job.currentStep] || job.currentStep : "Processing..."}
                </p>
              </div>
              <div className="text-right">
                <div className="text-2xl font-bold text-blue-600">{job.progress}%</div>
                <div className="text-xs text-muted-foreground">Progress</div>
              </div>
            </div>
            <div className="w-full bg-blue-200 dark:bg-blue-900 rounded-full h-3">
              <div
                className="bg-blue-600 h-3 rounded-full transition-all duration-500"
                style={{ width: `${job.progress}%` }}
              />
            </div>
          </CardContent>
        </Card>
      ))}

      {/* Jobs Table */}
      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Team</TableHead>
              <TableHead>Stage</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Progress</TableHead>
              <TableHead>Duration</TableHead>
              <TableHead>Created</TableHead>
              <TableHead className="w-12"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedJobs.map((job) => {
              const status = jobStatusConfig[job.status];
              const StatusIcon = status.icon;
              const isProcessing = job.status === "processing";
              const isCompleted = job.status === "completed";
              const isWaitingToRetry = job.status === "pending" && job.attempts > 0;

              return (
                <TableRow key={job.id} className={isProcessing ? "bg-blue-50/50 dark:bg-blue-950/20" : ""}>
                  <TableCell className="font-medium">
                    {job.team?.name || "Unknown"}
                  </TableCell>
                  <TableCell>
                    {job.stage ? `Stage ${job.stage.number}` : "-"}
                  </TableCell>
                  <TableCell>
                    <Badge variant={status.variant}>
                      <StatusIcon className={`mr-1 h-3 w-3 ${isProcessing ? "animate-spin" : ""}`} />
                      {isWaitingToRetry ? "Waiting to retry" : status.label}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {isProcessing || isCompleted ? (
                      <div className="flex items-center gap-2">
                        <div className="w-20 bg-secondary rounded-full h-2">
                          <div
                            className={`h-2 rounded-full transition-all ${isCompleted ? "bg-green-600" : "bg-primary"}`}
                            style={{ width: `${job.progress}%` }}
                          />
                        </div>
                        <span className="text-xs text-muted-foreground w-8">{job.progress}%</span>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {job.status === "failed" && job.progress > 0 ? `Stopped at ${job.progress}%` : "—"}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    {isProcessing ? (
                      <span className="text-xs text-muted-foreground">Running...</span>
                    ) : isCompleted && job.processingTimeMs != null ? (
                      <span className="text-xs">{(job.processingTimeMs / 1000).toFixed(1)}s</span>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {format(new Date(job.createdAt), "MMM d, h:mm a")}
                  </TableCell>
                  <TableCell>
                    {(job.status === "failed" || job.status === "pending") && (
                      <StaffOnly permission="manage"><DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon">
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {job.status === "failed" && job.attempts < job.maxAttempts && (
                            <StaffOnly permission="manage"><DropdownMenuItem onClick={() => onRetry(job.id)}>
                              <RefreshCw className="mr-2 h-4 w-4" />
                              Retry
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
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
