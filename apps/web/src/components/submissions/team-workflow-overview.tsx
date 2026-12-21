"use client";

import Link from "next/link";
import { ArrowDown, ArrowRight, Check, Clock3, Loader2, Lock, Users } from "lucide-react";
import { AssignedBriefLink } from "@/components/briefs/assigned-brief-card";
import { RejectAssignedBrief } from "@/components/briefs/reject-assigned-brief";
import { Button } from "@/components/ui/button";
import { useTeamWorkflow, type TeamWorkflowProgress } from "@/lib/api/hooks/use-team-workflow";
import { cn } from "@/lib/utils";
import { ProgrammeRoadmap, workflowStepState } from "./programme-roadmap";
import { StageCountdown } from "./stage-countdown";
import { StageExtensionControl } from "./stage-extension-control";

type WorkflowStep = TeamWorkflowProgress["steps"][number];

const proposalAiStatus: Record<string, string> = {
  pending: "AI assessment queued.",
  processing: "AI assessment in progress.",
  completed: "AI assessment complete. ATF will review your proposal.",
  failed: "Your proposal is saved and awaiting staff review.",
  cancelled: "Your proposal is awaiting staff review.",
};

const submissionLabels = {
  proposal: "Open proposal",
  warmup: "Open team warmup",
  build: "Open final submission",
};

const stageMarker = {
  completed: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  current: "bg-[#cf002d] text-white",
  locked: "bg-muted text-muted-foreground",
};

export function TeamWorkflowOverview({ compact = false }: { compact?: boolean }) {
  const { data, isLoading, isError, refetch } = useTeamWorkflow();

  if (isLoading) {
    return (
      <p role="status" className="flex items-center gap-2 rounded-2xl border bg-card p-5 text-sm text-muted-foreground">
        <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> Loading your team’s progress…
      </p>
    );
  }

  if (isError || !data || !data.steps.length) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5 text-sm">
        <p>Could not load your team’s progress.</p>
        <Button variant="outline" onClick={() => void refetch()}>Retry</Button>
      </div>
    );
  }

  if (compact) return <ProgrammeRoadmap progress={data} />;

  const steps = data.steps.map(step => ({ step, state: workflowStepState(step, data) }));
  const completed = steps.filter(({ step }) => step.completed).length;
  const current = steps.find(({ step, state }) => !step.completed && !state.locked);
  const allComplete = completed === steps.length;

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(13.5rem,0.85fr)_minmax(0,2.5fr)] xl:gap-7">
      <aside className="min-w-0 space-y-4 lg:sticky lg:top-4" aria-label="Team progress">
        <div className="rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
          {data.team ? (
            <Link href="/participant/team" className="flex items-center gap-2.5 rounded-lg text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring hover:underline">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-sidebar-accent text-sidebar-accent-foreground">
                <Users aria-hidden className="size-4" />
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{data.team.name}</span>
            </Link>
          ) : <p className="text-sm font-bold">Team progress</p>}
          <div className="mt-4 flex items-center justify-between gap-2 text-sm">
            <p className="font-semibold">{completed} of {steps.length} stages complete</p>
            {allComplete && <Check aria-hidden className="size-4 shrink-0 text-emerald-700 dark:text-emerald-300" />}
          </div>
          <div aria-hidden className="mt-2 flex gap-1">
            {steps.map(({ step }) => (
              <span key={step.key} className={cn("h-1.5 min-w-0 flex-1 rounded-full", step.completed ? "bg-emerald-600 dark:bg-emerald-400" : step.key === current?.step.key ? "bg-primary" : "bg-muted")} />
            ))}
          </div>
          {current && (
            <a href={`#stage-${current.step.key}`} className="mt-3 inline-flex min-h-9 items-center gap-1.5 rounded-md text-sm font-semibold text-sidebar-accent-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:hidden">
              Jump to current stage <ArrowDown aria-hidden className="size-4" />
            </a>
          )}
        </div>

        <nav aria-label="Programme stages" className="hidden rounded-2xl border bg-card p-2.5 shadow-sm lg:block">
          <ol className="space-y-1">
            {steps.map(({ step, state }) => {
              const isCurrent = step.key === current?.step.key;
              const Icon = step.completed ? Check : state.locked ? Lock : Clock3;
              return (
                <li key={step.key}>
                  <a
                    href={`#stage-${step.key}`}
                    aria-current={isCurrent ? "step" : undefined}
                    className={cn(
                      "flex min-h-10 items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-semibold motion-safe:transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                      isCurrent ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                  >
                    <Icon aria-hidden className={cn("size-3.5 shrink-0", step.completed && "text-emerald-700 dark:text-emerald-300")} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{step.name}</span>
                  </a>
                </li>
              );
            })}
          </ol>
        </nav>
      </aside>

      <div className="min-w-0 space-y-3">
        {data.inactiveFor14Days && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-sm">
            <Clock3 aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" />
            <p>Your team has no recorded build activity for 14 days. <Link href="/participant/journals" className="font-semibold underline">Post a journal update</Link> or save your final submission draft.</p>
          </div>
        )}

        <ol className="space-y-3">
          {steps.map(({ step, state }) => (
            <li key={step.key}>
              <StageCard step={step} state={state} progress={data} />
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function StageCard({ step, state, progress }: {
  step: WorkflowStep;
  state: ReturnType<typeof workflowStepState>;
  progress: TeamWorkflowProgress;
}) {
  const { team, proposal, mentorAccess, ownBrief, warmup } = progress;
  const appearance = step.completed ? "completed" : state.locked ? "locked" : "current";
  const isCurrent = appearance === "current";
  const isOwnBrief = !!ownBrief && ownBrief.id === team?.briefId;
  const waitingForProposal = step.key === "proposal" && step.status === "awaiting_review";
  const submissionLabel = step.key === "proposal" || step.key === "warmup" || step.key === "build"
    ? submissionLabels[step.key]
    : undefined;

  return (
    <section
      id={`stage-${step.key}`}
      aria-labelledby={`stage-${step.key}-title`}
      data-state={appearance}
      tabIndex={-1}
      className={cn(
        "scroll-mt-4 rounded-2xl border p-4 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5",
        isCurrent ? "border-primary/30 bg-sidebar-accent/35 shadow-sm" : state.locked ? "bg-muted/40" : "bg-card"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
        <h2 id={`stage-${step.key}-title`} className="flex min-w-0 items-center gap-2.5 text-base font-bold tracking-tight sm:text-lg">
          <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-lg text-sm font-bold tabular-nums", stageMarker[appearance])}>{step.number}</span>
          <span className="sr-only">{step.number}. </span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{step.name}</span>
        </h2>
        <span className={cn(
          "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold",
          step.completed ? stageMarker.completed : state.locked ? "bg-muted text-muted-foreground" : "bg-sidebar-accent text-sidebar-accent-foreground"
        )}>
          {step.completed ? <Check aria-hidden className="size-3.5" /> : state.locked ? <Lock aria-hidden className="size-3.5" /> : <Clock3 aria-hidden className="size-3.5" />}
          {state.label}
        </span>
      </div>
      <div className="mt-2.5 space-y-2.5 text-sm leading-relaxed text-muted-foreground sm:ml-[2.625rem]">
        {state.locked && <p>{state.explanation}</p>}
        {!state.awaitingRegistration && (
          <StageCountdown workflowKey={step.key} timing={step.timing} deadline={step.deadline} completed={step.completed} locked={state.locked || waitingForProposal} />
        )}

        {step.key === "team" && (team ? (
          <Link href="/participant/team" className="inline-flex items-center gap-1.5 font-semibold text-foreground hover:underline">
            View team <ArrowRight aria-hidden className="size-4" />
          </Link>
        ) : (
          <>
            {!state.locked && <p>Join or create a team to begin.</p>}
            <StageAction href="/participant/team" secondary={state.locked}>Go to teams</StageAction>
          </>
        ))}

        {step.key === "problem" && team && (
          <>
            {team.briefId ? (
              <div className="space-y-2 [overflow-wrap:anywhere]">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <p className="text-xs font-medium">{isOwnBrief ? "Team-created brief · Approved by ATF" : "Assigned brief"}</p>
                  <AssignedBriefLink briefId={team.briefId} title={team.briefTitle} />
                </div>
                {!isOwnBrief && <RejectAssignedBrief key={team.briefId} teamId={team.id} briefId={team.briefId} title={team.briefTitle} />}
              </div>
            ) : !state.locked && (
              <p>
                {state.awaitingAssignment
                  ? "Your team has rankings on file. This stage completes when ATF assigns a brief."
                  : team.briefPreference === "own"
                    ? "Submit your own problem for ATF review."
                    : "Rank the available briefs. ATF will allocate your team’s brief."}
              </p>
            )}
            {!state.locked && !state.awaitingRegistration && team.briefPreference === "own" && !isOwnBrief && (
              <StageAction href="/participant/briefs/own">
                {ownBrief ? `View team brief (${ownBrief.status.replace(/_/g, " ")})` : "Create your team brief"}
              </StageAction>
            )}
            {!state.locked && !step.completed && !team.briefId && team.briefPreference !== "own" && (
              <StageAction href="/participant/briefs/rank">{state.awaitingAssignment ? "View rankings" : "Rank briefs"}</StageAction>
            )}
            {state.awaitingRegistration && (
              <>
                <p>{state.explanation}</p>
                <StageAction href="/participant/team">Go to team registration</StageAction>
              </>
            )}
            {step.completed && <p>Arrange a context call with your brief partner or real-world contact before preparing the proposal.</p>}
            {ownBrief?.reviewFeedback && <Feedback label="ATF feedback">{ownBrief.reviewFeedback}</Feedback>}
          </>
        )}

        {step.key === "proposal" && (
          <>
            {isCurrent && <p>Team warmup opens when you submit your proposal for review.</p>}
            {!state.locked && proposal && !progress.learningComplete && proposal.status !== "draft" && (
              <p className="text-amber-800 dark:text-amber-300">Your proposal is recorded. Every member must complete learning and hold their certificate before the final build stage.</p>
            )}
            {proposal?.status && !state.locked && (
              <p className="font-semibold text-foreground">
                {proposal.decisionSource === "ai" && proposal.status === "approved"
                  ? "Proposal approved by AI"
                  : proposal.decisionSource === "ai" && proposal.status === "rejected"
                    ? "AI requested changes"
                    : `Proposal ${proposal.status === "pending_approval" ? "submitted for review" : proposal.status.replace(/_/g, " ")}`}
              </p>
            )}
            {proposal?.rejectionReason && <Feedback label="Changes requested">{proposal.rejectionReason}</Feedback>}
            {proposal?.aiReviewStatus && !proposal.decisionSource && (
              <p role="status">
                {progress.automaticProposalReview && ["failed", "cancelled"].includes(proposal.aiReviewStatus)
                  ? "AI could not complete the review. Your proposal is saved. ATF can retry the evaluation."
                  : progress.automaticProposalReview && proposal.aiReviewStatus === "completed"
                    ? "Your proposal is saved and awaiting an automatic decision."
                    : proposalAiStatus[proposal.aiReviewStatus]}
              </p>
            )}
          </>
        )}

        {step.key === "warmup" && (
          <>
            {!state.locked && !step.completed && <p>Build and deploy ATF’s to-do-list exercise. Submit the web app URL and its public repository for AI evaluation.</p>}
            {warmup?.status === "pending_approval" && <p>Awaiting result publication.</p>}
            {warmup?.result && <Feedback label="Evaluation feedback">{warmup.result.summary}</Feedback>}
            {warmup?.rejectionReason && <Feedback label="Changes needed">{warmup.rejectionReason}</Feedback>}
          </>
        )}

        {step.key === "evaluation" && (
          <>
            <p>No separate form is required.{!state.locked && " This stage completes when your passing warmup assessment is published. The build stage also requires an approved proposal."}</p>
            {proposal?.approvalNotes && <Feedback label="Feedback">{proposal.approvalNotes}</Feedback>}
          </>
        )}

        {step.key === "build" && isCurrent && (
          <p>Build with mentor support and test with users. Submit your MVP using your existing repository, MP4 video, PowerPoint slides and supporting documents.</p>
        )}

        {!state.locked && step.stageId && submissionLabel && (
          <StageAction href={`/participant/submissions/${step.stageId}`} secondary={step.completed}>
            {waitingForProposal ? "View proposal" : submissionLabel}
          </StageAction>
        )}

        {step.key === "proposal" && !state.locked && (
          mentorAccess?.unlocked ? (
            <p><Link href="/participant/mentors" className="font-semibold text-foreground underline underline-offset-4">Browse mentors and book your first call</Link></p>
          ) : <p>{mentorAccess?.reason || "Mentors become available after the proposal for your current brief is approved."}</p>
        )}

        {team && step.stageId && step.status !== "awaiting_review" && !state.awaitingRegistration && ["problem", "proposal", "warmup", "build"].includes(step.key) && (
          <StageExtensionControl stageId={step.stageId} stageName={step.name} />
        )}
      </div>
    </section>
  );
}

function StageAction({ href, children, secondary = false }: { href: string; children: string; secondary?: boolean }) {
  return (
    <div>
      <Button
        asChild
        variant={secondary ? "outline" : "default"}
        className={cn("h-auto min-h-10 max-w-full whitespace-normal rounded-lg px-3.5 text-left", !secondary && "bg-[#cf002d] hover:bg-[#b60027]")}
      >
        <Link href={href}>{children}<ArrowRight aria-hidden /></Link>
      </Button>
    </div>
  );
}

function Feedback({ label, children }: { label: string; children: string }) {
  return (
    <div className="space-y-1 rounded-xl border bg-background/75 p-3">
      <p className="font-semibold text-foreground">{label}</p>
      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{children}</p>
    </div>
  );
}
