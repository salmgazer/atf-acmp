"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../client";
import { toast } from "sonner";
import type { EvaluationFailureGuidance, ProposalEvaluationContext } from "@acmp/shared";

// ============ Types ============

export interface AIScoreResult {
  criterionId: string;
  criterionName: string;
  score: number;
  maxScore: number;
  explanation: string;
  confidence: number;
}

export interface HumanScoreResult {
  criterionId: string;
  criterionName: string;
  score: number;
  maxScore: number;
  comment?: string;
}

export interface EvaluationMetrics {
  codeQuality?: {
    score: number;
    issues: string[];
    strengths: string[];
  };
  commitHistory?: {
    totalCommits: number;
    contributors: number;
    commitFrequency: string;
    score: number;
  };
  documentation?: {
    hasReadme: boolean;
    readmeQuality: number;
    codeComments: number;
  };
  tokensUsed?: number;
  estimatedCost?: number;
}

export interface Evaluation {
  warmupContext?: { submissionId: string; submissionVersion: number; briefId: string; briefAssignmentId: string; configHash: string; deploymentUrl: string; repositoryUrl: string };
  scoringError?: string;
  scoringRubric?: Array<{ id: string; name: string; maxScore: number; weight: number }>;
  effectiveScores?: Array<(AIScoreResult | HumanScoreResult) & { source: "human" | "ai"; weight: number }>;
  brief?: { id: string; title: string } | null;
  submission?: { id: string; status?: string; fileUrls: Array<{ name: string; url: string; type?: string }>;
    githubUrl?: string; videoUrl?: string; deploymentUrl?: string } | null;
  spend?: EvaluationSpend | null;
  latestJobId?: string | null;
  latestJob?: Pick<EvaluationJob, "id" | "status" | "progress" | "currentStep" | "error"> | null;
  proposalContext?: ProposalEvaluationContext;
  proposalDecision?: { submissionId: string; status: string } | null;
  evidenceLimitations?: string[];
  id: string;
  teamId: string;
  stageId: string;
  cohortId: string;
  aiScores?: AIScoreResult[];
  aiOverallScore?: number;
  aiFeedback?: string;
  aiStrengths?: string[];
  aiImprovements?: string[];
  humanScores?: HumanScoreResult[];
  humanOverallScore?: number;
  humanFeedback?: string;
  finalScore?: number;
  aiWeight: number;
  metrics?: EvaluationMetrics;
  aiEvaluatedAt?: string;
  humanEvaluatedAt?: string;
  humanEvaluatorId?: string;
  isPublished: boolean;
  publishedAt?: string;
  createdAt: string;
  updatedAt: string;
  team?: {
    id: string;
    name: string;
    projectName?: string;
  };
  stage?: {
    id: string;
    name: string;
    number: number;
    workflowKey?: string;
  };
}

export type EvaluationJobStatus = "pending" | "processing" | "completed" | "failed" | "cancelled";

export interface EvaluationJob {
  failureGuidance?: EvaluationFailureGuidance | null;
  spend?: EvaluationSpend | null;
  id: string;
  teamId: string;
  stageId: string;
  cohortId: string;
  status: EvaluationJobStatus;
  progress: number;
  currentStep?: string;
  attempts: number;
  maxAttempts: number;
  error?: string;
  errorStack?: string;
  bullJobId?: string;
  startedAt?: string;
  completedAt?: string;
  processingTimeMs?: number;
  createdAt: string;
  team?: {
    id: string;
    name: string;
  };
  stage?: {
    id: string;
    name: string;
    number: number;
  };
}

export interface QueueStatus {
  scopes?: Array<{ cohortId: string; stageId: string; stageName: string; stageNumber: number; paused: boolean; waiting: number; active: number; completed: number; failed: number }>;
  activeScope?: { cohortId: string; stageId: string; stageName: string; stageNumber: number } | null;
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  paused: boolean;
}

export interface EvaluationStats {
  totalTeams: number;
  evaluated: number;
  pending: number;
  failed: number;
  averageScore: number;
  averageProcessingTime: number;
}

// ============ Query Keys ============

export const evaluationKeys = {
  all: ["evaluations"] as const,
  lists: () => [...evaluationKeys.all, "list"] as const,
  list: (params?: Record<string, unknown>) => [...evaluationKeys.lists(), params] as const,
  details: () => [...evaluationKeys.all, "detail"] as const,
  detail: (id: string) => [...evaluationKeys.details(), id] as const,
  jobs: () => [...evaluationKeys.all, "jobs"] as const,
  jobList: (params?: Record<string, unknown>) => [...evaluationKeys.jobs(), params] as const,
  queueStatus: () => [...evaluationKeys.all, "queue-status"] as const,
  stats: (cohortId: string, stageId: string) => [...evaluationKeys.all, "stats", cohortId, stageId] as const,
  my: (stageId: string) => [...evaluationKeys.all, "my", stageId] as const,
};

// ============ Admin Hooks ============

export function useEvaluations(params?: {
  search?: string;
  cohortId?: string;
  stageId?: string;
  needsHumanReview?: boolean;
  isPublished?: boolean;
  page?: number;
  limit?: number;
}) {
  return useQuery({
    queryKey: evaluationKeys.list(params),
    queryFn: async () => {
      const searchParams = new URLSearchParams();
      if (params?.search) searchParams.set("search", params.search);
      if (params?.cohortId) searchParams.set("cohortId", params.cohortId);
      if (params?.stageId) searchParams.set("stageId", params.stageId);
      if (params?.needsHumanReview !== undefined) searchParams.set("needsHumanReview", String(params.needsHumanReview));
      if (params?.isPublished !== undefined) searchParams.set("isPublished", String(params.isPublished));
      if (params?.page) searchParams.set("page", params.page.toString());
      if (params?.limit) searchParams.set("limit", params.limit.toString());
      const query = searchParams.toString();
      return api.get<{ data: Evaluation[]; total: number; page: number; limit: number }>(
        `/admin/evaluations${query ? `?${query}` : ""}`
      );
    },
    refetchInterval: 5000,
  });
}

export function useEvaluation(id: string | null) {
  return useQuery({
    queryKey: evaluationKeys.detail(id || ""),
    queryFn: async () => {
      return api.get<Evaluation>(`/admin/evaluations/${id}`);
    },
    enabled: !!id,
    refetchInterval: 5000,
  });
}

export function useEvaluationJobs(params?: {
  latestOnly?: boolean;
  search?: string;
  cohortId?: string;
  stageId?: string;
  status?: EvaluationJobStatus;
  page?: number;
  limit?: number;
}) {
  return useQuery({
    queryKey: evaluationKeys.jobList(params),
    queryFn: async () => {
      const searchParams = new URLSearchParams();
      if (params?.search) searchParams.set("search", params.search);
      if (params?.cohortId) searchParams.set("cohortId", params.cohortId);
      if (params?.stageId) searchParams.set("stageId", params.stageId);
      if (params?.status) searchParams.set("status", params.status);
      if (params?.latestOnly !== undefined) searchParams.set("latestOnly", String(params.latestOnly));
      if (params?.page) searchParams.set("page", params.page.toString());
      if (params?.limit) searchParams.set("limit", params.limit.toString());
      const query = searchParams.toString();
      return api.get<{ data: EvaluationJob[]; total: number; page: number; limit: number }>(
        `/admin/evaluations/jobs${query ? `?${query}` : ""}`
      );
    },
    refetchInterval: 2000, // Refresh every 2 seconds for live updates
  });
}

export function useQueueStatus(enabled = true) {
  return useQuery({
    queryKey: evaluationKeys.queueStatus(),
    enabled,
    queryFn: async () => {
      return api.get<QueueStatus>("/admin/evaluations/queue/status");
    },
    refetchInterval: 5000, // Refresh every 5 seconds
  });
}

export function useEvaluationStats(cohortId: string | null, stageId: string | null) {
  return useQuery({
    queryKey: evaluationKeys.stats(cohortId || "", stageId || ""),
    queryFn: async () => {
      return api.get<EvaluationStats>(`/admin/evaluations/stats/${cohortId}/${stageId}`);
    },
    enabled: !!cohortId && !!stageId,
  });
}

// ============ Mutation Hooks ============

export function useTriggerBatchEvaluation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { cohortId: string; stageId: string; teamIds?: string[]; activate?: boolean }) => {
      return api.post<{ queued: number; skipped: number }>("/admin/evaluations/trigger", data);
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: evaluationKeys.jobs() });
      queryClient.invalidateQueries({ queryKey: evaluationKeys.queueStatus() });
      toast.success(`${result.queued} queued · ${result.skipped} skipped`);
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to trigger evaluation");
    },
  });
}

export function useTriggerSingleEvaluation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { teamId: string; stageId: string }) => {
      return api.post("/admin/evaluations/trigger/single", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: evaluationKeys.jobs() });
      queryClient.invalidateQueries({ queryKey: evaluationKeys.queueStatus() });
      toast.success("Evaluation triggered");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to trigger evaluation");
    },
  });
}

export function useRetryJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: string) => {
      return api.post(`/admin/evaluations/jobs/${jobId}/retry`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: evaluationKeys.all });
      toast.success("Job re-enqueued with fresh attempts");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to retry job");
    },
  });
}

export function useRequeueEvaluationJobs() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { cohortId: string; stageId: string; statuses: Array<"failed" | "cancelled"> }) =>
      api.post<{ queued: number; skipped: number; failed: number; skipReasons?: Record<string, number> }>("/admin/evaluations/jobs/requeue", data),
    onSuccess: result => {
      queryClient.invalidateQueries({ queryKey: evaluationKeys.all });
      const message = `${result.queued} re-enqueued · ${result.skipped} skipped · ${result.failed} could not be re-enqueued`;
      if (result.failed || !result.queued) toast.warning(message); else toast.success(message);
    },
    onError: (error: Error) => toast.error(error.message || "Could not re-enqueue jobs"),
  });
}

export function useCancelJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (jobId: string) => {
      return api.post(`/admin/evaluations/jobs/${jobId}/cancel`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: evaluationKeys.jobs() });
      toast.success("Job cancelled");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to cancel job");
    },
  });
}

export function usePauseQueue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (scope: { cohortId: string; stageId: string }) => {
      return api.post("/admin/evaluations/queue/pause", scope);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: evaluationKeys.queueStatus() });
      toast.success("Queue paused");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to pause queue");
    },
  });
}

export function useResumeQueue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (scope: { cohortId: string; stageId: string }) => {
      return api.post("/admin/evaluations/queue/resume", scope);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: evaluationKeys.queueStatus() });
      toast.success("Selected stage activated");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to resume queue");
    },
  });
}

export function useSubmitHumanScore() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: {
      evaluationId: string;
      scores: Array<{
        criterionId: string;
        criterionName: string;
        score: number;
        maxScore: number;
        comment?: string;
      }>;
      feedback?: string;
    }) => {
      return api.post(`/admin/evaluations/${data.evaluationId}/human-score`, {
        scores: data.scores,
        feedback: data.feedback,
      });
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: evaluationKeys.detail(variables.evaluationId) });
      queryClient.invalidateQueries({ queryKey: evaluationKeys.lists() });
      queryClient.invalidateQueries({ queryKey: ["evaluations"] });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to submit score");
    },
  });
}

export function usePrepareWarmupHumanReview() {
  return useMutation({ mutationFn: (submissionId: string) => api.post<Evaluation>(`/admin/evaluations/warmup/${submissionId}/human-review`, {}),
    onError: (error: Error) => toast.error(error.message || "Could not start warmup scoring") });
}

export function useUpdateAIWeight() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: { evaluationId: string; aiWeight: number }) => {
      return api.patch(`/admin/evaluations/${data.evaluationId}/ai-weight`, {
        aiWeight: data.aiWeight,
      });
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: evaluationKeys.detail(variables.evaluationId) });
      toast.success("AI weight updated");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to update AI weight");
    },
  });
}

export function usePublishEvaluations() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (evaluationIds: string[]) => {
      return api.post<{ published: number }>("/admin/evaluations/publish", { evaluationIds });
    },
    onSuccess: result => {
      queryClient.invalidateQueries({ queryKey: evaluationKeys.all });
      if (result.published) toast.success(`${result.published} evaluations published`);
      else toast.warning("No new evaluations were ready to publish");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to publish evaluations");
    },
  });
}

export function usePublicationReadiness(cohortId: string, stageId: string) {
  return useQuery({
    queryKey: [...evaluationKeys.all, "publication-readiness", cohortId, stageId],
    queryFn: () => api.get<{ ready: number }>(`/admin/evaluations/publication/readiness?cohortId=${cohortId}&stageId=${stageId}`),
    enabled: !!cohortId && !!stageId,
    refetchInterval: 15000,
  });
}

export function usePublishStageEvaluations() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (scope: { cohortId: string; stageId: string }) => api.post<{ published: number }>("/admin/evaluations/publish/stage", scope),
    onSuccess: result => {
      queryClient.invalidateQueries({ queryKey: evaluationKeys.all });
      if (result.published) toast.success(`${result.published} evaluations published`);
      else toast.warning("No new evaluations were ready to publish");
    },
    onError: (error: Error) => toast.error(error.message || "Could not publish this stage"),
  });
}

export function useUnpublishEvaluations() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (evaluationIds: string[]) => {
      return api.post("/admin/evaluations/unpublish", { evaluationIds });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: evaluationKeys.lists() });
      toast.success("Evaluations unpublished");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to unpublish evaluations");
    },
  });
}

// ============ Participant Hook ============

export interface ParticipantEvaluation {
  id: string; stageId: string; teamId: string; isPublished: boolean; publishedAt?: string;
  overallScore?: number; feedback?: string;
  criteria: { criterionId: string; criterionName: string; score: number; maxScore: number; feedback?: string }[];
}

export function useMyEvaluation(stageId: string | null) {
  return useQuery({
    queryKey: evaluationKeys.my(stageId || ""),
    queryFn: async () => {
      return api.get<ParticipantEvaluation | null>(`/evaluations/my/${stageId}`);
    },
    enabled: !!stageId,
  });
}


export interface EvaluationSpend {
  estimatedUsd: number | null;
  requests: number;
  unpricedRequests: number;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedTokens: number;
}

export interface EvaluationActivity {
  job: Pick<EvaluationJob, "id" | "status" | "progress" | "currentStep" | "attempts" | "maxAttempts" | "error" | "errorStack" | "failureGuidance" | "startedAt" | "completedAt" | "team" | "stage" | "createdAt">;
  spend: EvaluationSpend | null;
  events: Array<{ id: string; createdAt: string; kind: string; message: string }>;
  calls: Array<{ id: string; model: string; purpose: string; attempt: number; status: string;
    startedAt: string; finishedAt: string | null; inputTokens: number | null; outputTokens: number | null;
    thinkingTokens: number | null; cachedTokens: number | null; estimatedUsd: number | null }>;
}

export function useEvaluationActivity(jobId: string | null) {
  return useQuery({
    queryKey: [...evaluationKeys.jobs(), "activity", jobId],
    queryFn: () => api.get<EvaluationActivity>(`/admin/evaluations/jobs/${jobId}/activity`),
    enabled: !!jobId,
    refetchInterval: query => ["pending", "processing"].includes(query.state.data?.job.status || "") ? 2000 : false,
  });
}

export function useEvaluationSpend(cohortId: string, stageId?: string) {
  return useQuery({
    queryKey: [...evaluationKeys.all, "spend", cohortId, stageId],
    queryFn: () => api.get<EvaluationSpend>(`/admin/evaluations/spend?${new URLSearchParams({ cohortId, ...(stageId ? { stageId } : {}) })}`),
    enabled: !!cohortId,
    refetchInterval: 5000,
  });
}

export interface EvaluationSpendBreakdown {
  summary: EvaluationSpend;
  stages: Array<EvaluationSpend & { id: string; name: string; number: number | null }>;
  models: Array<EvaluationSpend & { model: string }>;
  data: Array<EvaluationActivity["calls"][number] & { jobId: string; teamId: string; teamName: string; teamAvailable: boolean;
    stageId: string; stageName: string; stageNumber: number | null; jobAvailable: boolean }>;
  total: number; page: number; limit: number;
}

export function useEvaluationSpendBreakdown(params: { cohortId: string; stageId?: string; search?: string; status?: string; page: number; limit: number }) {
  return useQuery({
    queryKey: [...evaluationKeys.all, "spend-breakdown", params],
    queryFn: () => {
      const query = new URLSearchParams({ cohortId: params.cohortId, page: String(params.page), limit: String(params.limit) });
      if (params.stageId) query.set("stageId", params.stageId);
      if (params.search) query.set("search", params.search);
      if (params.status) query.set("status", params.status);
      return api.get<EvaluationSpendBreakdown>(`/admin/evaluations/spend/breakdown?${query}`);
    },
    enabled: !!params.cohortId,
    refetchInterval: 5000,
  });
}
