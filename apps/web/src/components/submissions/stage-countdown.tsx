"use client";
import { useEffect, useState } from "react";
import type { TeamWorkflowStep } from "@acmp/shared";
import { formatUtcDeadline } from "@/lib/utc-deadline";
export interface StageClock {
  mode: "rolling"; startedAt: string | null; dueAt: string | null; completedAt: string | null;
  allowedDays: number | null; previousStageId: string | null; previousStageName: string | null; unlocked: boolean;
}
export function StageCountdown({ timing, deadline, completed = false, locked = false, awaitingReview = false, workflowKey }: { timing?: StageClock; deadline?: string | null; completed?: boolean; locked?: boolean; awaitingReview?: boolean; workflowKey?: TeamWorkflowStep }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(timer); }, []);
  const due = timing ? timing.dueAt : deadline;
  if (completed && !due) return null;
  if (timing && !due && timing.allowedDays) {
    const start = workflowKey === "warmup" ? "you submit the proposal"
      : workflowKey === "build" ? "your proposal is approved, your warmup passes and your team completes learning"
        : `${timing.previousStageName || "the previous step"} is completed`;
    return <p className="text-xs text-muted-foreground">{timing.allowedDays} days after {start}. The countdown has not started.</p>;
  }
  if (timing && !due) return <p className="text-xs text-muted-foreground">{timing.previousStageId ? "Completed automatically when the review requirements pass." : timing.unlocked ? "Team formation is open" : "Team formation is closed"}</p>;
  if (!due) return null;
  const difference = now === null || completed || locked || awaitingReview || timing?.unlocked === false ? null : Date.parse(due) - now;
  const hours = difference === null ? null : Math.ceil(Math.abs(difference) / 3600000);
  const remaining = hours === null ? "" : hours >= 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${hours}h`;
  return <div className="space-y-1 text-xs"><p className="text-muted-foreground">{timing ? "Your team’s deadline" : "Deadline"}: <time dateTime={due} className="font-semibold tabular-nums text-foreground">{formatUtcDeadline(due)}</time></p>{awaitingReview && !completed && <p className="text-muted-foreground">Submission received — awaiting review.</p>}{difference !== null && <p role="timer" className={difference < 0 ? "font-medium text-amber-600 dark:text-amber-400" : "font-medium"}>{difference < 0 ? `${remaining} overdue` : difference === 0 ? "Due now" : `${remaining} remaining`}</p>}</div>;
}
