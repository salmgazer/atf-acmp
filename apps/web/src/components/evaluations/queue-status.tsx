"use client";

import { Play, Pause, RefreshCw, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PortalPageState } from "@/components/ui/portal-page";
import { useQueueStatus, usePauseQueue, useResumeQueue } from "@/lib/api/hooks/use-evaluations";
import { cn } from "@/lib/utils";

export function QueueStatus({ cohortId }: { cohortId: string; stageId?: string; stageNumber?: number }) {
  const { data: status, isLoading, isError, isFetching, refetch } = useQueueStatus();
  const pause = usePauseQueue();
  const resume = useResumeQueue();
  if (isLoading) return <PortalPageState loading title="Loading queue status…" />;
  if (isError || !status) return <PortalPageState title="Queue status unavailable" retry={() => void refetch()} />;
  const queues = status.scopes?.filter(scope => scope.cohortId === cohortId) || [];
  const busy = pause.isPending || resume.isPending;
  return (
    <section aria-labelledby="evaluation-queues-title" className="min-w-0 rounded-2xl border border-border/80 bg-background/65 shadow-sm">
      <div className="flex items-start justify-between gap-3 px-4 py-4 sm:px-5">
        <div>
          <h2 id="evaluation-queues-title" className="text-sm font-bold">Stage queues</h2>
          <p className="mt-1 text-xs text-muted-foreground">Run multiple stages together. Each queue has its own controls. Pausing allows attempts already processing to finish.</p>
        </div>
        <Button type="button" variant="ghost" size="icon" aria-label="Refresh queue status" disabled={isFetching} onClick={() => void refetch()} className="size-8 shrink-0">
          <RefreshCw aria-hidden className={cn("size-3.5", isFetching && "motion-safe:animate-spin")} />
        </Button>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3 border-t border-border/70 p-4">
        {queues.map(queue => <article key={queue.stageId} aria-label={`Stage ${queue.stageNumber} queue`} className="min-w-0 rounded-xl border bg-card p-4">
          <div className="flex items-start justify-between gap-2">
            <div><p className="text-xs font-semibold text-muted-foreground">Stage {queue.stageNumber}</p><h3 className="mt-1 text-sm font-semibold">{queue.stageName}</h3></div>
            <span className={cn("rounded-full px-2 py-1 text-xs font-semibold", queue.paused ? "bg-muted text-muted-foreground" : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300")}>{queue.paused ? "Paused" : "Active"}</span>
          </div>
          <dl className="my-4 grid grid-cols-2 gap-3 text-xs">
            {([['waiting', 'Waiting'], ['active', 'Processing'], ['completed', 'Completed'], ['failed', 'Failed']] as const).map(([key, label]) => <div key={key}><dt className="text-muted-foreground">{label}</dt><dd className={cn("mt-1 text-lg font-bold tabular-nums", key === "failed" && queue.failed > 0 && "text-destructive")}>{queue[key].toLocaleString()}</dd></div>)}
          </dl>
          <Button type="button" size="sm" variant="outline" className="w-full" disabled={busy} aria-label={`${queue.paused ? "Start" : "Pause"} Stage ${queue.stageNumber} queue`} onClick={() => (queue.paused ? resume : pause).mutate({ cohortId, stageId: queue.stageId })}>
            {busy && (pause.variables?.stageId === queue.stageId || resume.variables?.stageId === queue.stageId) ? <Loader2 aria-hidden className="motion-safe:animate-spin" /> : queue.paused ? <Play aria-hidden /> : <Pause aria-hidden />}
            {queue.paused ? "Start queue" : "Pause queue"}
          </Button>
        </article>)}
        {!queues.length && <p className="text-sm text-muted-foreground">No active stages configured for AI evaluation in this cohort.</p>}
      </div>
      <p className="px-4 pb-4 text-xs text-muted-foreground">Counts show the current attempt per team and stage. Jobs share the worker’s concurrency limit; activating queues does not increase that limit.</p>
    </section>
  );
}
