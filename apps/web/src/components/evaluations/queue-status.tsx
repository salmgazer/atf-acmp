"use client";

import { Play, Pause, RefreshCw, Clock, CheckCircle2, XCircle, Loader2, Timer, Activity } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PortalPageState } from "@/components/ui/portal-page";
import { useQueueStatus, usePauseQueue, useResumeQueue } from "@/lib/api/hooks/use-evaluations";
import { cn } from "@/lib/utils";

const queueMetrics = [
  { key: "waiting", label: "Waiting", icon: Clock, color: "text-amber-700 dark:text-amber-300" },
  { key: "active", label: "Processing", icon: Activity, color: "text-sky-700 dark:text-sky-300" },
  { key: "completed", label: "Completed", icon: CheckCircle2, color: "text-emerald-700 dark:text-emerald-300" },
  { key: "failed", label: "Failed", icon: XCircle, color: "text-destructive dark:text-rose-300" },
  { key: "delayed", label: "Delayed", icon: Timer, color: "text-orange-700 dark:text-orange-300" },
] as const;

export function QueueStatus({ cohortId, stageId, stageNumber }: { cohortId: string; stageId?: string; stageNumber?: number }) {
  const { data: status, isLoading, isError, isFetching, refetch } = useQueueStatus();
  const pause = usePauseQueue();
  const resume = useResumeQueue();

  if (isLoading) return <PortalPageState loading title="Loading queue status…" />;
  if (isError || !status) return <PortalPageState title="Queue status unavailable" retry={() => void refetch()} />;

  const isChanging = pause.isPending || resume.isPending;
  const selectedIsActive = !status.paused && status.activeScope?.cohortId === cohortId && status.activeScope?.stageId === stageId;

  return (
    <section aria-labelledby="evaluation-queue-title" className="min-w-0 rounded-2xl border border-border/80 bg-background/65 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="evaluation-queue-title" className="text-sm font-bold tracking-tight">Evaluation queue</h2>
            <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold",
              status.paused ? "bg-amber-500/10 text-amber-700 dark:text-amber-300" : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            )}>
              <span aria-hidden className="size-1.5 rounded-full bg-current" />
              {status.paused ? "Paused" : "Active"}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">{status.activeScope ? `${status.paused ? "Last active" : "Running"}: Stage ${status.activeScope.stageNumber} · ${status.activeScope.stageName}${status.activeScope.cohortId !== cohortId ? " (another cohort)" : ""}` : "No stage activated. Select a stage to start processing."}</p>
          <p className="mt-1 text-[0.6875rem] text-muted-foreground">Across all stages: failed counts unresolved latest jobs; completed includes queue history. Other stages wait for manual activation.</p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button type="button" variant="ghost" size="icon" aria-label="Refresh queue status" disabled={isFetching} onClick={() => void refetch()} className="size-8">
            <RefreshCw aria-hidden className={cn("size-3.5", isFetching && "motion-safe:animate-spin")} />
          </Button>
          {!status.paused && <Button type="button" size="sm" variant="outline" onClick={() => pause.mutate()} disabled={isChanging} className="h-8"><Pause aria-hidden /> Pause active stage</Button>}
          <Button type="button" size="sm" variant="outline" onClick={() => stageId && resume.mutate({ cohortId, stageId })} disabled={isChanging || !stageId || selectedIsActive} className="h-8">
            {resume.isPending ? <Loader2 aria-hidden className="motion-safe:animate-spin" /> : <Play aria-hidden />}
            {selectedIsActive ? `Stage ${stageNumber} active` : stageId ? `Activate Stage ${stageNumber}` : "Select a stage"}
          </Button>
        </div>
      </div>

      <dl className="grid grid-cols-3 border-t border-border/70 sm:grid-cols-5 sm:divide-x sm:divide-border/70">
        {queueMetrics.map(({ key, label, icon: Icon, color }) => (
          <div key={key} className="flex min-w-0 flex-col items-start gap-1.5 px-3 py-3 sm:px-2.5 2xl:px-4">
            <dt className="order-2 text-[0.6875rem] font-semibold leading-none text-muted-foreground">{label}</dt>
            <dd className="flex items-center gap-1.5 text-lg font-bold tabular-nums leading-none sm:text-xl">
              <Icon aria-hidden className={cn("size-3.5 shrink-0", color)} />
              {status[key]?.toLocaleString() ?? "—"}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
