"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@/lib/stores/auth-store";
import { ParticipantBackLink, ParticipantPageHeader } from "@/components/participants/participant-page";
import { useTeamWorkflow, workflowKey } from "@/lib/api/hooks/use-team-workflow";
import { useStage } from "@/lib/api/hooks/use-stages";
import { useMySubmissionForStage, useSaveDraft, useSubmitSubmission } from "@/lib/api/hooks/use-submissions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StageCountdown } from "./stage-countdown";
import { ReevaluationRequestControl } from "./reevaluation-request";
import { PublishedEvaluation } from "./published-evaluation";

export function WarmupSubmissionForm({ stageId }: { stageId: string }) {
  const view = useAuthStore(state => state.user?.impersonation);
  const workflow = useTeamWorkflow();
  const stage = useStage(stageId, true);
  const submission = useMySubmissionForStage(stageId, true);
  const save = useSaveDraft();
  const submit = useSubmitSubmission();
  const cache = useQueryClient();
  const [deploymentUrl, setDeploymentUrl] = useState("");
  const [repositoryUrl, setRepositoryUrl] = useState("");
  const [testAccountShared, setTestAccountShared] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [version, setVersion] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const current = submission.data;
    if (!current || editing) return;
    setVersion(current.version || 0);
    setDeploymentUrl(current.content.deploymentUrl || "");
    setRepositoryUrl(current.content.repositoryUrl || current.githubUrl || "");
    setTestAccountShared(current.content.testAccountShared === true);
  }, [submission.data, editing]);
  useEffect(() => {
    if (submission.data?.status === "evaluated" || submission.data?.status === "rejected") {
      void cache.invalidateQueries({ queryKey: workflowKey });
    }
  }, [submission.data?.status, cache]);

  if (workflow.isLoading || stage.isLoading || submission.isLoading) return <p role="status">Loading team warmup…</p>;
  if (workflow.isError || stage.isError || submission.isError || !stage.data) return (
    <p role="alert">Could not load the warmup. <Button onClick={() => { void workflow.refetch(); void stage.refetch(); void submission.refetch(); }}>Retry</Button></p>
  );

  const team = workflow.data?.team;
  const step = workflow.data?.steps.find(step => step.key === "warmup");
  if (!team || step?.status === "locked") return <p>Submit your proposal for the current brief to start team warmup. <Link href="/participant/submissions" className="underline">View programme progress</Link></p>;

  const carriedOver = !!workflow.data?.warmup?.carriedOver && workflow.data.warmup.id === submission.data?.id;
  const current = submission.data?.content.briefId === team.briefId || carriedOver ? submission.data : null;
  const result = current?.feedback?.warmup;
  const status = current?.status;
  const submitted = !!status && !["draft", "rejected"].includes(status);
  const closed = !!stage.data.deadline && new Date(stage.data.deadline).getTime() < now && !stage.data.allowLateSubmissions;
  const notOpen = !!stage.data.startDate && Date.parse(stage.data.startDate) > now;
  const windowOpen = stage.data.isActive && !closed && !notOpen && !!stage.data.requirements.exerciseUrl;
  const evaluating = current?.evaluationStatus === "processing" || workflow.data?.warmup?.jobStatus === "processing";
  const canRevise = !view && !!workflow.data?.canEdit && windowOpen && !evaluating && !carriedOver;
  const readOnly = !canRevise || (submitted && !editing);
  const busy = save.isPending || submit.isPending;

  async function persist(final: boolean) {
    if (final && !testAccountShared) {
      setError("Share the disposable test account with ATF and confirm it below.");
      return;
    }
    setError("");
    try {
      await (final ? submit : save).mutateAsync({
        stageId, expectedVersion: version,
        content: { deploymentUrl: deploymentUrl.trim(), repositoryUrl: repositoryUrl.trim(), testAccountShared, briefId: team!.briefId },
        fileUrls: [],
      });
      setEditing(false);
      await cache.invalidateQueries({ queryKey: workflowKey });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the warmup. Please retry.");
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-6">
      <ParticipantBackLink href="/participant/submissions">Back to submissions</ParticipantBackLink>
      <div className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
        <ParticipantPageHeader title="Team warmup" description="Build and deploy the ATF to-do list web app with user accounts." />
        <StageCountdown timing={stage.data.teamTiming} deadline={stage.data.deadline} completed={step?.completed} awaitingReview={submitted || step?.status === "awaiting_review"} locked={notOpen} />
      </div>
      <PublishedEvaluation stageId={stageId} /><ReevaluationRequestControl stageId={stageId} eligible={!!submission.data?.submittedAt} />
      {carriedOver && <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-sm">Your completed warmup and its published assessment have been retained after the brief change. You do not need to repeat this exercise.</p>}
      <section className="space-y-3 rounded-xl border p-5">
        {stage.data.requirements.exerciseUrl ? (
          <a href={stage.data.requirements.exerciseUrl} target="_blank" rel="noopener noreferrer" className="font-medium underline">Open the ATF warmup exercise</a>
        ) : <p role="status">ATF will share the exercise link here. Submissions open once it is configured.</p>}
        {stage.data.instructions && <p className="whitespace-pre-wrap text-sm">{stage.data.instructions}</p>}
        <p className="text-sm text-muted-foreground">Submit a public HTTPS app and a repository that ATF can access. Include a README with what you built, the stack, hosting, local setup and any known issues.</p>
        <p className="text-sm text-muted-foreground">Your submission is assessed against the seven warmup criteria. Your team passes when every published criterion scores at least 2/3. A separate live review is optional.</p>
      </section>
      {status && (
        <p role="status">
          {status === "pending_approval" ? "Awaiting result publication" :
            ["submitted", "late"].includes(status) ? "Submitted — awaiting evaluation. You can leave this page and return later." :
            status === "rejected" ? "Changes requested" : status === "evaluated" ? "Evaluation complete" : "Draft"}
        </p>
      )}
      {result && (
        <section className="space-y-2 rounded-lg bg-muted p-4" aria-label="Warmup evaluation">
          {result.passed && <p className="font-medium">Passed</p>}
          {result.qualityScore != null && <p>Assessment score {Math.round(result.qualityScore)}%</p>}
          {result.summary && <p>{result.summary}</p>}
        </section>
      )}
      {current?.rejectionReason && current.rejectionReason !== result?.summary && (
        <p role="alert" className="rounded-lg bg-muted p-4">{current.rejectionReason}</p>
      )}
      {submitted && ["failed", "cancelled"].includes(workflow.data?.warmup?.jobStatus || "") && (
        <p role="alert" className="rounded-lg border border-amber-500 p-4 text-sm">Your evaluation is awaiting review. Your submission is saved. Contact staff to retry the evaluation.</p>
      )}
      {evaluating && <p role="status" className="text-sm">Evaluation is in progress. Editing is locked until it finishes. Your unsaved changes are preserved.</p>}
      {submitted && canRevise && !editing && (
        <Button type="button" variant="outline" onClick={() => { setError(""); setEditing(true); }}>Edit warmup submission</Button>
      )}
      {submitted && editing && <p className="text-sm text-muted-foreground">Saving changes returns this warmup to draft. Resubmitting starts a new review.</p>}
      {closed && <p className="text-sm">The submission window is closed. Contact staff if changes are needed.</p>}
      {notOpen && <p>The warmup submission window has not opened yet.</p>}
      <form className="space-y-5" onSubmit={event => { event.preventDefault(); void persist(true); }}>
        <fieldset disabled={readOnly || busy} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="warmup-deployment">Public deployment URL</Label>
            <Input id="warmup-deployment" type="url" maxLength={2000} placeholder="https://your-warmup.example.com" value={deploymentUrl} onChange={event => { setEditing(true); setDeploymentUrl(event.target.value); }} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="warmup-repository">Warmup source repository</Label>
            <Input id="warmup-repository" type="url" maxLength={500} placeholder="https://github.com/team/warmup" value={repositoryUrl} onChange={event => { setEditing(true); setRepositoryUrl(event.target.value); }} />
          </div>
          <label className="flex items-start gap-3 text-sm">
            <Checkbox className="mt-0.5" checked={testAccountShared} onCheckedChange={checked => { setEditing(true); setTestAccountShared(checked === true); }} />
            I shared a disposable test account privately with ATF. It has a list with at least one completed item and one open item.
          </label>
        </fieldset>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!readOnly && (
          <div className="flex flex-wrap gap-3">
            <Button type="button" variant="outline" disabled={busy} onClick={() => persist(false)}>Save draft</Button>
            <Button type="submit" disabled={busy}>{busy ? "Saving…" : submitted ? "Resubmit warmup for evaluation" : "Submit warmup for evaluation"}</Button>
            {editing && current && <Button type="button" variant="ghost" disabled={busy} onClick={() => { setError(""); setEditing(false); }}>Cancel changes</Button>}
          </div>
        )}
      </form>
    </div>
  );
}
