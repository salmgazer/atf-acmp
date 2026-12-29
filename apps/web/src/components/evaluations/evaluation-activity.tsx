"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Activity, FileWarning, CheckCircle2, Clock3, Coins, Loader2, RefreshCw } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useEvaluationActivity, useEvaluationSpend, type EvaluationSpend } from "@/lib/api/hooks/use-evaluations";
import { cn } from "@/lib/utils";

export function formatSpend(amount: number | null | undefined) {
  if (amount == null) return "Not tracked";
  if (amount > 0 && amount < 0.0001) return "< $0.0001";
  return `$${amount.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`;
}

export function JobSpend({ spend }: { spend?: EvaluationSpend | null }) {
  return <span className="whitespace-nowrap text-xs tabular-nums" title={spend?.unpricedRequests ? `${spend.unpricedRequests} requests have unpriced or missing usage. Known subtotal only.` : "Estimated USD from provider token usage"}>
    {formatSpend(spend?.estimatedUsd)}{spend && spend.unpricedRequests > 0 && <span aria-label="Incomplete estimate"> *</span>}
  </span>;
}

export function EvaluationSpendSummary({ cohortId, stageId }: { cohortId: string; stageId?: string }) {
  const query = useEvaluationSpend(cohortId, stageId);
  const spend = query.data;
  return <section aria-label="Evaluation AI spend" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-card px-5 py-4 shadow-sm">
    <div className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-sky-500/10 text-sky-600"><Coins className="size-5" aria-hidden /></span>
      <div><p className="text-sm font-semibold">AI spend · {stageId ? "Selected stage" : "All stages in this cohort"}</p>
        <p className="mt-1 max-w-2xl text-xs text-muted-foreground">Estimated USD across all matching jobs and retries. Updates every 5 seconds. Historical jobs without usage are excluded.</p></div></div>
    {query.isError ? <Button variant="outline" size="sm" onClick={() => void query.refetch()}>Retry spend</Button> : <div className="text-right">
      <p className="text-2xl font-bold tabular-nums text-sky-700 dark:text-sky-300">{query.isLoading ? "…" : formatSpend(spend?.estimatedUsd)}{spend && spend.unpricedRequests > 0 ? " *" : ""}</p>
      <p className="mt-1 text-xs text-muted-foreground">{spend?.requests ?? 0} AI requests{spend?.unpricedRequests ? ` · ${spend.unpricedRequests} unpriced / in flight` : ""}</p>
    </div>}
    <Button variant="outline" size="sm" asChild><Link href={`/staff/evaluations/spend?${new URLSearchParams({ cohortId, ...(stageId ? { stageId } : {}) })}`}>View spend breakdown <ArrowUpRight aria-hidden className="size-4" /></Link></Button>
  </section>;
}

export function EvaluationActivityButton({ jobId, failure = false }: { jobId?: string | null; failure?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!jobId) return null;
  return <><Button variant="outline" size="sm" onClick={() => setOpen(true)}>{failure ? <FileWarning className="size-4 text-amber-600" aria-hidden /> : <Activity className="size-4" aria-hidden />} {failure ? "View failure log" : "View activity"}</Button>
    <EvaluationActivityDialog jobId={open ? jobId : null} onClose={() => setOpen(false)} /></>;
}

export function EvaluationActivityDialog({ jobId, onClose }: { jobId: string | null; onClose: () => void }) {
  const query = useEvaluationActivity(jobId);
  const data = query.data;
  const running = data?.job.status === "processing";
  const entries = data && [
    ...data.events.map(event => ({ id: `event-${event.id}`, date: event.createdAt, title: event.message,
      detail: "", active: false, error: event.kind === "error", completed: event.kind === "completed" })),
    ...data.calls.map(call => ({ id: call.id, date: call.startedAt, title: `${call.purpose} · ${call.model}`,
      detail: `Request attempt ${call.attempt} · ${call.status === "started" ? "Waiting for provider response" : call.status === "failed" ? "Provider request failed" : "Provider response received"}`
        + (call.inputTokens != null ? ` · ${call.inputTokens.toLocaleString()} input + ${((call.outputTokens ?? 0) + (call.thinkingTokens ?? 0)).toLocaleString()} output tokens` : " · Usage not reported yet")
        + ` · ${formatSpend(call.estimatedUsd)}`,
      active: call.status === "started" && !!running, error: call.status === "failed", completed: false })),
  ].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));

  return <Dialog open={!!jobId} onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] max-w-3xl grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0">
      <DialogHeader className="border-b px-6 py-5 text-left">
        <DialogTitle className="flex items-center gap-2 pr-5"><Activity aria-hidden className="size-5 text-sky-600" /> Evaluation activity</DialogTitle>
        <DialogDescription>{data?.job.team?.name || "Loading job"}{data?.job.stage ? ` · ${data.job.stage.name}` : ""}</DialogDescription>
      </DialogHeader>
      <div className="overflow-y-auto px-6 py-5">
        {query.isLoading && <p role="status" className="flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading activity…</p>}
        {query.isError && <div role="alert"><p>Could not load this job’s activity.</p><Button variant="outline" className="mt-3" onClick={() => void query.refetch()}>Try again</Button></div>}
        {data && <>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/40 p-4">
            <div><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{data.job.status === "pending" ? "Queued / waiting to retry" : data.job.status}</p>
              <p className="mt-1 text-xl font-bold tabular-nums">{formatSpend(data.spend?.estimatedUsd)} <span className="text-xs font-normal text-muted-foreground">estimated AI spend</span></p>
              <p className="mt-1 text-xs text-muted-foreground">{data.spend?.requests ?? 0} requests across all attempts of this job{data.spend?.unpricedRequests ? ` · ${data.spend.unpricedRequests} unpriced / in flight` : ""}</p></div>
            <Button aria-label="Refresh evaluation activity" size="icon" variant="outline" onClick={() => void query.refetch()}><RefreshCw className={cn("size-4", query.isFetching && "animate-spin")} /></Button>
    </div>
          {(data.job.status === "failed" || data.job.error) && <section aria-label="Latest recorded failure" className="mb-5 space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-sm font-semibold"><FileWarning aria-hidden className="size-4 text-amber-600" /> Latest recorded failure</h3>
              <span className="text-xs text-muted-foreground">Attempts: {data.job.attempts}{data.job.maxAttempts ? ` / ${data.job.maxAttempts}` : ""}</span></div>
            {data.job.failureGuidance && <div aria-label="What happened and next steps" className="space-y-3">
              <h4 className="font-semibold">{data.job.failureGuidance.title}</h4>
              <p className="text-sm leading-relaxed">{data.job.failureGuidance.summary}</p>
              <div><p className="text-xs font-semibold">What to do next</p><ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm">{data.job.failureGuidance.actions.map(action => <li key={action}>{action}</li>)}</ul></div>
              {data.job.failureGuidance.retry === "automatic" && <p className="text-xs font-medium">An automatic retry is queued. The team does not need to submit again while it retries.</p>}
            </div>}
            <p className="text-xs font-semibold">Recorded error</p>
            <p className="whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">{data.job.error || "No failure message was recorded for this job."}</p>
            {data.job.currentStep && <p className="text-xs text-muted-foreground">Last recorded step: {data.job.currentStep}</p>}
            {data.job.errorStack ? <details className="rounded-lg border bg-background p-3"><summary className="cursor-pointer text-xs font-semibold">Technical error log</summary>
              <pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap break-words text-xs leading-relaxed [overflow-wrap:anywhere]">{data.job.errorStack}</pre>
            </details> : <p className="text-xs text-muted-foreground">No technical stack trace was recorded.</p>}
            <p className="text-xs text-muted-foreground">This is the latest saved error. Recorded actions and provider attempts appear below. Credentials are redacted.</p>
          </section>}
          <p className="mb-5 text-xs leading-relaxed text-muted-foreground">Activity records actual operations and provider requests. Spend uses reported tokens, including thinking tokens, and the pricing saved with each request. It is an estimate rather than an invoice. {running ? "Live updates every 2 seconds." : ""}</p>
          {!entries?.length && <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{["pending", "processing"].includes(data.job.status) ? "Waiting for recorded activity. Queued jobs start when a worker is available and the queue is running." : "This job predates activity tracking. No detailed history or reliable spend is available."}</p>}
          <ol className="space-y-0" aria-label="Recorded evaluation actions">{entries?.map(entry => <li key={entry.id} className="relative flex gap-3 pb-6 last:pb-0">
            <span className="absolute bottom-0 left-[13px] top-7 w-px bg-border last:hidden" aria-hidden />
            <span className={cn("relative mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border bg-background", entry.error ? "text-amber-600" : "text-sky-600")}>
              {entry.active ? <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" /> : entry.completed ? <CheckCircle2 aria-hidden className="size-3.5 text-emerald-600" /> : <Clock3 aria-hidden className="size-3.5" />}</span>
            <div className="min-w-0 flex-1"><div className="flex flex-wrap items-start justify-between gap-1"><p className="text-sm font-semibold">{entry.title}</p>
              <time dateTime={entry.date} className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{new Date(entry.date).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time></div>
              {entry.detail && <p className="mt-1 break-words text-xs leading-relaxed text-muted-foreground">{entry.detail}</p>}</div>
          </li>)}</ol>
        </>}
      </div>
    </DialogContent>
  </Dialog>;
}
