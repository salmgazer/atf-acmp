"use client";
import { StageCountdown } from "./stage-countdown";
import Link from "next/link";
import { useTeamWorkflow } from "@/lib/api/hooks/use-team-workflow";
import { Button } from "@/components/ui/button";
import { ProgrammeRoadmap, workflowStepState } from "./programme-roadmap";
import { Lock } from "lucide-react";
import { AssignedBriefLink } from "@/components/briefs/assigned-brief-card";
import { RejectAssignedBrief } from "@/components/briefs/reject-assigned-brief";
import { StageExtensionControl } from "./stage-extension-control";

const proposalAiStatus: Record<string, string> = {
  pending: "AI assessment queued.",
  processing: "AI assessment in progress.",
  completed: "AI assessment complete. ATF will review your proposal.",
  failed: "Your proposal is saved and awaiting staff review.",
  cancelled: "Your proposal is awaiting staff review.",
};
export function TeamWorkflowOverview({ compact = false }: { compact?: boolean }) {
  const { data, isLoading, isError, refetch } = useTeamWorkflow();
  if (isLoading) return <p role="status">Loading your team&apos;s progress…</p>;
  if (isError || !data || !Array.isArray(data.steps)) return <div role="alert">Could not load your team&apos;s progress. <Button variant="outline" onClick={() => refetch()}>Retry</Button></div>;
  if (compact) return <ProgrammeRoadmap progress={data} />;
  const ownBrief = !!data.ownBrief && data.ownBrief.id === data.team?.briefId;
  return <div className="space-y-5">{!data.team && <p className="rounded-xl border p-5">Join or create a team to begin. <Link href="/participant/team" className="underline">Go to teams</Link></p>}{data.inactiveFor14Days && <p className="rounded-xl border border-amber-500 p-4">Your team has no recorded build activity for 14 days. Post a journal update or save your final submission draft.</p>}
    {data.steps.map(step => { const state = workflowStepState(step, data); return <section key={step.key} data-state={state.locked ? "locked" : step.completed ? "completed" : "current"} className={`space-y-3 rounded-xl border p-5 ${state.locked ? "bg-muted/50 text-muted-foreground" : "bg-card"}`}><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">{step.number}. {step.name}</h2><span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">{state.locked && <Lock aria-hidden="true" className="h-3.5 w-3.5" />}{state.label}</span></div>{!state.awaitingRegistration && <StageCountdown timing={step.timing} deadline={step.deadline} completed={step.completed} locked={state.locked} />}
      {state.locked && <p className="text-sm">{state.explanation}</p>}
      {step.key === "team" && !state.locked && <Link href="/participant/team" className="text-sm underline">{data.team?.name || "Form or join a team"}</Link>}
      {step.key === "problem" && data.team && <>
        <div className="space-y-1 text-sm">
          {data.team.briefId ? <>
            <p>{ownBrief ? "Team-created brief · Approved by ATF" : "Assigned brief"}</p>
            <AssignedBriefLink briefId={data.team.briefId} title={data.team.briefTitle} />
            {!ownBrief && <div><RejectAssignedBrief key={data.team.briefId} teamId={data.team.id} briefId={data.team.briefId} title={data.team.briefTitle} /></div>}
          </> : <p>{state.awaitingAssignment ? "Your team has rankings on file. This stage completes when ATF assigns a brief." : data.team.briefPreference === "own" ? "Submit your own problem for ATF review." : "Rank the available briefs. ATF will allocate your team's brief."}</p>}
        </div>
        {!state.locked && data.team.briefPreference === "own" && <Link href="/participant/briefs/own" className="text-sm underline">{data.ownBrief ? `View team brief (${data.ownBrief.status.replace(/_/g, " ")})` : "Create your team brief"}</Link>}
        {!state.locked && !step.completed && !data.team.briefId && data.team.briefPreference !== "own" && <Link href="/participant/briefs/rank" className="text-sm underline">{state.awaitingAssignment ? "View rankings" : "Rank briefs"}</Link>}
        {state.awaitingRegistration && <div className="space-y-2 text-sm"><p>{state.explanation}</p><Link href="/participant/team" className="font-medium text-primary underline">Go to team registration</Link></div>}
        {!state.awaitingRegistration && !state.locked && data.team.briefId && data.team.registered === false && <p className="text-sm">Register your team on the <Link href="/participant/team" className="underline">team page</Link> to complete this step.</p>}
        {step.completed && <p className="text-sm">Arrange a context call with your brief partner or real-world contact before preparing the proposal. Mentors become accessible after your proposal is approved.</p>}
        {data.ownBrief?.reviewFeedback && <p className="rounded-lg bg-muted p-3 text-sm">ATF feedback: {data.ownBrief.reviewFeedback}</p>}
      </>}
      {step.key === "proposal" && <><p className="text-sm text-muted-foreground">Every team submits a proposal. All members must finish all 40 lessons and hold their learning certificate by this deadline before the team can advance.</p>{data.proposal && !data.learningComplete && <p className="text-sm text-amber-600">The proposal is recorded, but the team cannot advance until every member completes learning and holds their certificate.</p>}{data.mentorAccess?.unlocked ? <p className="text-sm"><Link href="/participant/mentors" className="underline">Browse mentors and book your first call</Link></p> : <p className="text-sm text-muted-foreground">{data.mentorAccess?.reason || "Mentors become available after the proposal for your current brief is approved."}</p>}{data.proposal?.status && <p className="text-sm">Proposal status: {data.proposal.decisionSource === "ai" ? data.proposal.status === "approved" ? "approved by AI" : "AI requested changes" : data.proposal.status.replace(/_/g, " ")}</p>}{data.proposal?.rejectionReason && <p className="whitespace-pre-wrap text-sm">Changes requested: {data.proposal.rejectionReason}</p>}{!state.locked && step.stageId && <Link href={`/participant/submissions/${step.stageId}`} className="text-sm underline">Open proposal</Link>}</>}
      {step.key === "warmup" && <><p className="text-sm">Build and deploy ATF&apos;s to-do-list exercise as a web app, then submit its public URL and repository for AI evaluation.</p>{data.warmup?.result && <p className="rounded-lg bg-muted p-3 text-sm">AI feedback: {data.warmup.result.summary}</p>}{data.warmup?.rejectionReason && <p className="text-sm">Changes needed: {data.warmup.rejectionReason}</p>}{!state.locked && step.stageId && <Link href={`/participant/submissions/${step.stageId}`} className="text-sm underline">Open team warmup</Link>}</>}
      {step.key === "evaluation" && <p className="text-sm text-muted-foreground">No separate form is required. A submitted proposal and a successfully deployed warmup that passes AI evaluation unlock building. API credits and compute can then be issued by ATF.{data.proposal?.approvalNotes ? ` Feedback: ${data.proposal.approvalNotes}` : ""}</p>}
      {step.key === "build" && <><p className="text-sm text-muted-foreground">Build with mentor support, test with users and submit your MVP: existing GitHub repository, MP4 video, PowerPoint slides and accompanying documents.</p>{!state.locked && step.stageId && <Link href={`/participant/submissions/${step.stageId}`} className="text-sm underline">Open final submission</Link>}</>}
      {data.team && step.stageId && !state.awaitingRegistration && ["problem", "proposal", "warmup", "build"].includes(step.key) && <StageExtensionControl stageId={step.stageId} stageName={step.name} />}
      {step.key === "proposal" && data.proposal?.aiReviewStatus && !data.proposal.decisionSource && <p role="status" className="text-sm text-muted-foreground">
        {data.automaticProposalReview && ["failed", "cancelled"].includes(data.proposal.aiReviewStatus)
          ? "AI could not complete the review. Your proposal is saved. ATF can retry the evaluation."
          : data.automaticProposalReview && data.proposal.aiReviewStatus === "completed"
            ? "Your proposal is saved and awaiting an automatic decision."
            : proposalAiStatus[data.proposal.aiReviewStatus]}
      </p>}
    </section>; })}
  </div>;
}
