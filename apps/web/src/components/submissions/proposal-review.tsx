"use client";

import { PortalBackLink, PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PROPOSAL_FIELDS, PROPOSAL_REVIEW_CRITERIA } from "@acmp/shared";
import { api } from "@/lib/api/client";
import { evaluationKeys, useTriggerSingleEvaluation, type Evaluation, type EvaluationJob } from "@/lib/api/hooks/use-evaluations";
import { adminSubmissionKeys, useAdminSubmission, useApproveSubmission, useRejectSubmission } from "@/lib/api/hooks/use-submissions";
import { ProgrammeFields } from "./programme-fields";
import { ProgrammeAttachments } from "./programme-attachments";
import { StaffOnly } from "@/components/auth/staff-only";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface ProposalAiReview {
  evaluation: Evaluation | null;
  job: Pick<EvaluationJob, "status" | "progress"> | null;
  canQueue: boolean;
}

export function ProposalReview({ submissionId }: { submissionId: string }) {
  const { data, isLoading, isError, refetch } = useAdminSubmission(submissionId);
  const client = useQueryClient();
  const [scores, setScores] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState("");
  const [decisionError, setDecisionError] = useState("");
  const approve = useApproveSubmission();
  const reject = useRejectSubmission();
  const trigger = useTriggerSingleEvaluation();
  const aiKey = [...evaluationKeys.all, "proposal-review", submissionId, data?.version];
  const aiReview = useQuery({
    queryKey: aiKey,
    enabled: data?.stage?.workflowKey === "proposal" && data.stage.requiresAiEvaluation,
    queryFn: () => api.get<ProposalAiReview>(`/admin/evaluations/proposal/${submissionId}`),
    refetchInterval: query => ["pending", "processing"].includes(query.state.data?.job?.status || "") ? 4000 : false,
  });

  useEffect(() => {
    if (data?.stage?.requirements?.proposalAiAutoApproval && aiReview.data?.job?.status === "completed") {
      void client.invalidateQueries({ queryKey: adminSubmissionKeys.detail(submissionId) });
    }
  }, [client, submissionId, data?.stage?.requirements?.proposalAiAutoApproval, aiReview.data?.job?.status]);

  useEffect(() => {
    if (!data) return;
    setScores(data.feedback?.proposalScores || {});
    setNotes(data.evaluationNotes || "");
  }, [data]);

  const evaluate = useMutation({
    mutationFn: () => api.post(`/admin/submissions/${submissionId}/evaluate`, {
      criterionScores: scores, evaluationNotes: notes, expectedVersion: data?.version,
    }),
    onSuccess: () => client.invalidateQueries({ queryKey: adminSubmissionKeys.all }),
  });

  const backToReview = <PortalBackLink href="/staff/submissions/review">Back to submissions review</PortalBackLink>;

  if (isLoading || isError || !data || data.stage?.workflowKey !== "proposal") {
    return <div className="space-y-4">
      {backToReview}
      {isLoading ? <PortalPageState loading title="Loading proposal…" /> :
        isError ? <PortalPageState title="Could not load the proposal" retry={refetch} /> :
        <PortalPageState title="Proposal submission unavailable" />}
    </div>;
  }

  const canReview = ["submitted", "approved", "pending_approval", "evaluated", "late"].includes(data.status);
  const automatic = !!data.stage.requirements?.proposalAiAutoApproval;
  const aiDecided = data.feedback?.proposalDecisionSource === "ai";
  const busy = evaluate.isPending || approve.isPending || reject.isPending;
  const assessment = aiReview.data?.evaluation;
  const jobStatus = aiReview.data?.job?.status;
  const aiScores = assessment?.aiScores || [];
  const reviewerScores = data.feedback?.proposalScores;
  const allScoresSaved = !!reviewerScores && PROPOSAL_REVIEW_CRITERIA.every(({ id }) => reviewerScores[id] === scores[id]);

  async function decide(action: "approve" | "reject") {
    if (!data) return;
    setDecisionError("");
    try {
      const review = { id: submissionId, expectedVersion: data.version };
      if (action === "approve") await approve.mutateAsync({ ...review, approvalNotes: notes });
      else await reject.mutateAsync({ ...review, rejectionReason: notes });
      await aiReview.refetch();
    } catch (error) {
      setDecisionError(error instanceof Error ? error.message : "Could not save the review decision");
    }
  }

  return <div className="mx-auto max-w-5xl space-y-5">
    {backToReview}
    <PortalPageHeader
      title={data.team?.name ? `Proposal review — ${data.team.name}` : "Proposal review"}
      action={<Button variant="outline" asChild><Link href={`/staff/teams/${data.teamId}`}>View team profile and members</Link></Button>}
    />
    <div className="space-y-2 rounded-2xl border bg-card p-4 sm:p-5">
      <p className="text-sm font-semibold">Status: {aiDecided ? data.status === "approved" ? "Approved by AI" : "AI requested changes" : data.status.replace(/_/g, " ")}</p>
      {aiDecided && data.rejectionReason && <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{data.rejectionReason}</p>}
    </div>

    {data.stage.requiresAiEvaluation && <section className="space-y-4 rounded-2xl border bg-card p-4 sm:p-6">
      <h2 className="text-lg font-semibold">AI assessment</h2>
      {aiReview.isLoading && <p className="text-sm">Loading assessment…</p>}
      {aiReview.isError && <p role="alert" className="text-sm">Could not load the AI assessment. <Button variant="outline" onClick={() => aiReview.refetch()}>Retry</Button></p>}
      {assessment ? <>
        <Button asChild variant="outline"><Link href={`/staff/evaluations/${assessment.id}`}>View full evaluation</Link></Button>
        <p className="font-medium">{Number(assessment.aiOverallScore).toFixed(1)}% · Proposal version {assessment.proposalContext?.submissionVersion}</p>
        <p className="whitespace-pre-wrap text-sm">{assessment.aiFeedback}</p>
        <dl className="divide-y">
          {PROPOSAL_REVIEW_CRITERIA.map(criterion => {
            const score = aiScores.find(item => item.criterionId === criterion.id);
            return score && <div key={criterion.id} className="py-3 text-sm">
              <dt className="font-medium">{criterion.name} · {score.score}/5</dt>
              <dd className="mt-1 whitespace-pre-wrap text-muted-foreground">{score.explanation}</dd>
            </div>;
          })}
        </dl>
        {!!assessment.evidenceLimitations?.length && <ul className="list-disc space-y-1 pl-5 text-sm">{assessment.evidenceLimitations.map(item => <li key={item}>{item}</li>)}</ul>}
        {!!assessment.aiImprovements?.length && <div className="text-sm"><p className="font-medium">Suggested improvements</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">{assessment.aiImprovements.map((item, index) => <li key={index}>{item}</li>)}</ul>
        </div>}
        {!automatic && <StaffOnly permission="review"><Button variant="outline" disabled={!canReview || busy} onClick={() => {
          setScores(Object.fromEntries(aiScores.map(item => [item.criterionId, item.score])));
          setNotes((assessment.aiFeedback || "").slice(0, 2000));
        }}>Use AI scores as a draft</Button></StaffOnly>}
      </> : aiReview.data && <p className="text-sm text-muted-foreground" role="status">
        {jobStatus === "pending" ? "AI review queued." : jobStatus === "processing" ? `AI review in progress (${aiReview.data.job?.progress ?? 0}%).`
          : jobStatus === "failed" ? automatic ? "AI review could not finish. Queue it again to get a decision." : "AI review could not finish. Staff can review the proposal or queue it again."
            : "No AI assessment for this proposal version."}
      </p>}
      {aiReview.data?.canQueue && <StaffOnly permission="manage"><Button variant="outline" disabled={trigger.isPending} onClick={async () => {
        try { await trigger.mutateAsync({ teamId: data.teamId, stageId: data.stageId }); }
        catch { /* The mutation reports the error. */ }
        finally { await aiReview.refetch(); }
      }}>{jobStatus === "failed" ? "Queue AI review again" : "Queue AI review"}</Button></StaffOnly>}
    </section>}

    <ProgrammeFields fields={PROPOSAL_FIELDS} answers={data.content} readOnly />
    <ProgrammeAttachments files={data.fileUrls || []} change={() => {}} readOnly />
    {!automatic && <StaffOnly permission="review"><section className="space-y-4 rounded-2xl border bg-card p-4 sm:p-6">
      <h2 className="text-lg font-semibold">Reviewer assessment</h2>
      <p className="text-sm text-muted-foreground">Save the six criterion scores, then approve the proposal or request changes.</p>
      <fieldset disabled={!canReview || busy} className="space-y-4">
        {PROPOSAL_REVIEW_CRITERIA.map(item => <div key={item.id}>
          <Label htmlFor={`score-${item.id}`}>{item.name}</Label>
          <Input id={`score-${item.id}`} type="number" min={0} max={5} step="any" value={scores[item.id] ?? ""} onChange={event => {
            const next = { ...scores };
            if (event.target.value === "") delete next[item.id];
            else next[item.id] = Number(event.target.value);
            setScores(next);
          }} />
        </div>)}
        <Label htmlFor="proposal-review-notes">Feedback to the team</Label>
        <Textarea id="proposal-review-notes" value={notes} maxLength={5000} onChange={event => setNotes(event.target.value)} />
        <div className="flex flex-wrap gap-3">
          <Button variant="outline" disabled={PROPOSAL_REVIEW_CRITERIA.some(item => !Number.isFinite(scores[item.id]) || scores[item.id] < 0 || scores[item.id] > 5)} onClick={() => evaluate.mutate()}>Save criterion scores</Button>
          <Button disabled={!data.evaluatedAt || !allScoresSaved || !notes.trim() || notes.length > 2000 || !!data.approvedAt} onClick={() => decide("approve")}>Approve proposal</Button>
          <Button variant="destructive" disabled={!notes.trim() || notes.length > 2000} onClick={() => decide("reject")}>Request changes</Button>
        </div>
        {notes.length > 2000 && <p className="text-sm text-muted-foreground">Decision feedback can be up to 2,000 characters.</p>}
      </fieldset>
      {(evaluate.isError || decisionError) && <p role="alert" className="text-sm text-destructive">{decisionError || evaluate.error?.message}</p>}
      {evaluate.isSuccess && <p role="status" className="text-sm">Criterion scores saved.</p>}
    </section></StaffOnly>}
  </div>;
}
