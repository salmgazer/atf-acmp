"use client";
import { StageCountdown } from "./stage-countdown";
import { StageExtensionControl } from "./stage-extension-control";

import Link from "next/link";
import { CheckCircle, ChevronRight, Clock, Lock } from "lucide-react";
import type { TeamWorkflowProgress } from "@/lib/api/hooks/use-team-workflow";
import { formatUtcDeadline } from "@/lib/utc-deadline";
import { cn } from "@/lib/utils";
import { AssignedBriefLink } from "@/components/briefs/assigned-brief-card";

type WorkflowStep = TeamWorkflowProgress["steps"][number];

const unlockMessages: Record<WorkflowStep["key"], string> = {
  team: "Form or join a team to begin.",
  problem: "Form or join a team first.",
  proposal: "Available once your team's problem brief is approved and assigned.",
  warmup: "Opens as soon as your team submits its proposal.",
  evaluation: "Opens after proposal submission and completes when a passing warmup assessment is published.",
  build: "Available after your proposal is approved, the warmup passes its published assessment and all members complete learning.",
};

export function workflowStepState(step: WorkflowStep, progress: TeamWorkflowProgress) {
  const opensLater = !step.completed && !!step.startDate && Date.parse(step.startDate) > Date.now();
  const locked = !step.completed && (step.status === "locked" || step.status === "unavailable" || opensLater);
  const awaitingAssignment = step.status === "awaiting_assignment" && !locked && !step.completed;
  const awaitingRegistration = step.status === "awaiting_registration" && !locked && !step.completed;
  let label = "In progress";
  if (step.completed) label = "Completed";
  else if (step.status === "unavailable") label = "Temporarily unavailable";
  else if (locked) label = "Upcoming · Locked";
  else if (step.status === "changes_requested") label = "Changes requested";
  else if (step.key === "warmup" && step.status === "awaiting_review") label = progress.warmup?.jobStatus === "processing" ? "AI evaluation in progress" : "Awaiting result publication";
  else if (awaitingRegistration) label = "Team registration required";
  else if (awaitingAssignment) label = "Awaiting brief assignment";
  else if (step.key === "proposal" && step.status === "awaiting_review") label = "Awaiting approval";
  else if (step.key === "evaluation") label = "Awaiting evaluation";
  let explanation = unlockMessages[step.key];
  if (step.status === "unavailable") explanation = "ATF has temporarily closed this stage. Contact staff for help.";
  else if (opensLater) explanation = `Opens ${formatUtcDeadline(step.startDate)}`;
  else if (awaitingRegistration) explanation = "Your brief is already assigned. The team lead or co-lead must register the team to move to the proposal stage.";
  else if (step.key === "proposal" && progress.steps.some(item => item.key === "problem" && item.status === "awaiting_registration")) explanation = "Available after your team is registered.";
  return {
    locked,
    label,
    awaitingAssignment,
    awaitingRegistration,
    explanation,
  };
}

export function workflowStepHref(step: WorkflowStep, progress: TeamWorkflowProgress) {
  if (step.key === "team") return "/participant/team";
  if (step.key === "problem") {
    if (step.status === "awaiting_registration") return "/participant/team";
    if (progress.team?.briefId) return `/participant/briefs/${progress.team.briefId}`;
    if (progress.team?.briefPreference === "own") return "/participant/briefs/own";
    return step.status === "awaiting_assignment" ? "/participant/briefs/rank" : "/participant/briefs";
  }
  if ((step.key === "proposal" || step.key === "warmup" || step.key === "build") && step.stageId) return `/participant/submissions/${step.stageId}`;
  return "/participant/submissions#stage-evaluation";
}

export function ProgrammeRoadmap({ progress }: { progress: TeamWorkflowProgress }) {
  return <section aria-label="Programme roadmap" className="space-y-4 rounded-2xl border bg-card p-4 sm:space-y-5 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Programme roadmap</h2>
      </div>
      <Link href="/participant/submissions" className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-sm font-semibold text-foreground motion-safe:transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">View details<ChevronRight aria-hidden="true" className="h-4 w-4 text-muted-foreground" /></Link>
    </div>
    <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {progress.steps.map(step => {
        const state = workflowStepState(step, progress);
        const Icon = step.completed ? CheckCircle : state.locked ? Lock : Clock;
        return <li key={step.key} data-state={state.locked ? "locked" : step.completed ? "completed" : "current"} aria-current={!step.completed && !state.locked ? "step" : undefined} className={cn("flex min-w-0 flex-col gap-2.5 rounded-xl border p-4", state.locked ? "bg-muted/40 text-muted-foreground" : step.completed ? "bg-background" : "border-rose-200 bg-accent/60 dark:border-rose-900/70")}>
          <div className="flex items-center justify-between gap-2">
            <span className={cn("flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold", state.locked ? "bg-muted" : step.completed ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400" : "bg-primary text-primary-foreground")}>{step.number}</span>
            <Icon aria-hidden="true" className={cn("h-4 w-4 shrink-0", step.completed && "text-emerald-600 dark:text-emerald-400")} />
          </div>
          <h3 className="text-base font-semibold">{step.name}</h3>
          <span className="text-[0.8125rem] font-semibold">{state.label}</span>
          {state.awaitingAssignment && <p className="text-xs text-muted-foreground">Your team has rankings on file. This stage completes when ATF assigns a brief.</p>}
          {!state.awaitingRegistration && <StageCountdown workflowKey={step.key} timing={step.timing} deadline={step.deadline} completed={step.completed} locked={state.locked || step.key === "proposal" && step.status === "awaiting_review"} />}
          {step.key === "proposal" && progress.team && (progress.mentorAccess?.unlocked ? <Link href="/participant/mentors" className="text-xs font-medium text-primary hover:underline">Access mentors</Link> : <p className="text-xs text-muted-foreground">Mentors unlock after your proposal is approved.</p>)}
          {progress.team && step.stageId && !step.completed && step.status !== "awaiting_review" && !state.locked && !state.awaitingRegistration && ["problem", "proposal", "warmup", "build"].includes(step.key) && <StageExtensionControl stageId={step.stageId} stageName={step.name} />}
          {(state.locked || state.awaitingRegistration) && <p className="text-xs leading-relaxed">{state.explanation}</p>}
          {state.awaitingRegistration && <Link href="/participant/team" className="text-sm font-medium text-primary underline">Go to team registration</Link>}
          {step.key === "problem" && progress.team?.briefId ? <div className="mt-auto space-y-1 pt-1"><p className="text-xs">{progress.ownBrief?.id === progress.team.briefId ? "Team-created brief · Approved by ATF" : "Assigned brief"}</p><AssignedBriefLink briefId={progress.team.briefId} title={progress.team.briefTitle} /></div> : !state.locked && <Link href={workflowStepHref(step, progress)} className="mt-auto inline-flex items-center gap-1 pt-1 text-sm font-medium text-primary hover:underline">{state.awaitingAssignment ? "View rankings" : step.completed || step.key === "evaluation" ? "View stage" : "Continue"}<ChevronRight aria-hidden="true" className="h-4 w-4" /></Link>}
        </li>;
      })}
    </ol>
  </section>;
}
