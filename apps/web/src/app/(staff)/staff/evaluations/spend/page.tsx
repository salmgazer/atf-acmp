"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Coins, Cpu, Activity, Info, Search } from "lucide-react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { StaffLayout } from "@/components/layouts";
import { PortalBackLink, PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TablePagination, type PageSize } from "@/components/ui/table-pagination";
import { EvaluationActivityButton, formatSpend } from "@/components/evaluations/evaluation-activity";
import { useEvaluationSpendBreakdown } from "@/lib/api/hooks/use-evaluations";
import { useCohorts } from "@/lib/api/hooks/use-cohorts";
import { useStages } from "@/lib/api/hooks/use-stages";
import { useStaffCohortStore } from "@/lib/stores/staff-cohort-store";
import { useDebounce } from "@/lib/hooks/use-debounce";
const formatDateTime = (value: string) => new Date(value).toISOString().replace("T", " ").slice(0, 16) + " UTC";

function SpendContent() {
  const query = useSearchParams();
  const globalCohortId = useStaffCohortStore(state => state.globalCohortId);
  const [localCohortId, setCohortId] = useState<string | null>(null);
  const cohortId = localCohortId ?? query.get("cohortId") ?? globalCohortId ?? "";
  const [stageId, setStageId] = useState(query.get("stageId") || "all");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(25);
  const debouncedSearch = useDebounce(search.trim(), 300);
  const cohorts = useCohorts({ limit: 100 });
  const stages = useStages(cohortId);
  const spend = useEvaluationSpendBreakdown({ cohortId, stageId: stageId === "all" ? undefined : stageId, search: debouncedSearch || undefined,
    status: status === "all" ? undefined : status, page, limit: pageSize });
  const data = spend.data;
  useEffect(() => {
    if (spend.isSuccess && !spend.isFetching) setPage(value => Math.min(value, Math.max(1, Math.ceil((data?.total ?? 0) / pageSize))));
  }, [data?.total, pageSize, spend.isSuccess, spend.isFetching]);
  return <div className="space-y-5">
    <PortalBackLink href="/staff/evaluations">Back to evaluations</PortalBackLink>
    <PortalPageHeader title="AI spend breakdown" description="Explore estimated provider costs across stages, models and individual requests—including failed attempts and retries." />
    <div className="grid gap-4 rounded-2xl border bg-card p-4 sm:grid-cols-2 xl:grid-cols-4">
      <div className="space-y-2"><Label htmlFor="spend-cohort">Cohort</Label><Select value={cohortId} onValueChange={value => { setCohortId(value); setStageId("all"); setPage(1); }}><SelectTrigger id="spend-cohort"><SelectValue placeholder="Choose a cohort" /></SelectTrigger><SelectContent>{cohorts.data?.data.map(cohort => <SelectItem key={cohort.id} value={cohort.id}>{cohort.name}</SelectItem>)}</SelectContent></Select></div>
      <div className="space-y-2"><Label htmlFor="spend-stage">Stage</Label><Select value={stageId} onValueChange={value => { setStageId(value); setPage(1); }}><SelectTrigger id="spend-stage"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All stages</SelectItem>{stages.data?.map(stage => <SelectItem key={stage.id} value={stage.id}>Stage {stage.number}: {stage.name}</SelectItem>)}</SelectContent></Select></div>
      <div className="space-y-2"><Label htmlFor="spend-status">Provider request status</Label><Select value={status} onValueChange={value => { setStatus(value); setPage(1); }}><SelectTrigger id="spend-status"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All requests</SelectItem><SelectItem value="received">Response received</SelectItem><SelectItem value="failed">Provider failed</SelectItem><SelectItem value="started">In flight / unfinished</SelectItem></SelectContent></Select></div>
      <div className="space-y-2"><Label htmlFor="spend-search">Search teams</Label><div className="relative"><Search aria-hidden className="absolute left-3 top-3 size-4 text-muted-foreground" /><Input id="spend-search" className="pl-9" placeholder="Team name…" value={search} maxLength={200} onChange={event => { setSearch(event.target.value); setPage(1); }} /></div></div>
    </div>
    {!cohortId ? <PortalPageState title="Choose a cohort to explore AI spend" /> : spend.isLoading ? <PortalPageState loading title="Loading spend breakdown…" /> : spend.isError ? <PortalPageState title="Could not load spend breakdown" retry={() => void spend.refetch()} /> : data && <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card><CardContent className="space-y-2 pt-5"><p className="flex items-center gap-2 text-sm text-muted-foreground"><Coins aria-hidden className="size-4" /> Estimated spend · USD</p><p className="text-3xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{formatSpend(data.summary.estimatedUsd)}{data.summary.unpricedRequests > 0 ? " *" : ""}</p></CardContent></Card>
        <Card><CardContent className="space-y-2 pt-5"><p className="flex items-center gap-2 text-sm text-muted-foreground"><Activity aria-hidden className="size-4" /> Provider requests</p><p className="text-3xl font-bold tabular-nums">{data.summary.requests.toLocaleString()}</p></CardContent></Card>
        <Card><CardContent className="space-y-2 pt-5"><p className="flex items-center gap-2 text-sm text-muted-foreground"><Cpu aria-hidden className="size-4" /> Reported tokens</p><p className="text-3xl font-bold tabular-nums">{(data.summary.inputTokens + data.summary.outputTokens + data.summary.thinkingTokens).toLocaleString()}</p><p className="text-xs text-muted-foreground">Includes thinking tokens; cached tokens are part of input.</p></CardContent></Card>
      </div>
      <p className="flex items-start gap-2 rounded-xl border bg-muted/30 p-4 text-sm text-muted-foreground"><Info aria-hidden className="mt-0.5 size-4 shrink-0" /><span>Costs use recorded token usage and the model prices saved with each request. This is an estimate, not a provider invoice. Historical usage without tracking is excluded. {data.summary.unpricedRequests > 0 ? `${data.summary.unpricedRequests} requests have missing pricing or usage; the known subtotal is incomplete.` : ""} Updates every 5 seconds.</span></p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><CardHeader><CardTitle>By stage</CardTitle></CardHeader><CardContent className="space-y-4">{data.stages.length ? data.stages.map(stage => <div key={stage.id} className="space-y-1"><div className="flex flex-wrap justify-between gap-2 text-sm"><span className="font-semibold">{stage.number ? `Stage ${stage.number} · ` : ""}{stage.name}</span><span className="font-semibold tabular-nums">{formatSpend(stage.estimatedUsd)}</span></div><p className="text-xs text-muted-foreground">{stage.requests} requests{stage.unpricedRequests ? ` · ${stage.unpricedRequests} unpriced` : ""}</p></div>) : <p className="text-sm text-muted-foreground">No tracked spend for this selection.</p>}</CardContent></Card>
        <Card><CardHeader><CardTitle>By AI model</CardTitle></CardHeader><CardContent className="space-y-4">{data.models.length ? data.models.map(model => <div key={model.model} className="space-y-1"><div className="flex flex-wrap justify-between gap-2 text-sm"><span className="break-all font-semibold">{model.model}</span><span className="font-semibold tabular-nums">{formatSpend(model.estimatedUsd)}</span></div><p className="text-xs text-muted-foreground">{model.requests} requests · {model.inputTokens.toLocaleString()} input · {(model.outputTokens + model.thinkingTokens).toLocaleString()} output / thinking{model.unpricedRequests ? ` · ${model.unpricedRequests} unpriced` : ""}</p></div>) : <p className="text-sm text-muted-foreground">No provider requests for this selection.</p>}</CardContent></Card>
      </div>
      <Card><CardHeader><CardTitle>Provider request ledger</CardTitle><p className="text-sm text-muted-foreground">Every recorded attempt, including calls from earlier evaluations and resubmissions.</p></CardHeader>
        {data.data.length ? <Table scrollLabel="AI spend provider requests" className="min-w-[64rem]"><TableHeader><TableRow><TableHead>Team / stage</TableHead><TableHead>Model / purpose</TableHead><TableHead>Status</TableHead><TableHead>Reported usage</TableHead><TableHead>Estimated USD</TableHead><TableHead>Started</TableHead><TableHead>Activity</TableHead></TableRow></TableHeader><TableBody>{data.data.map(call => <TableRow key={call.id}>
          <TableCell className="max-w-64"><p className="break-words font-semibold">{call.teamAvailable ? <Link className="hover:underline" href={`/staff/teams/${call.teamId}`}>{call.teamName}</Link> : call.teamName}</p><p className="mt-1 text-xs text-muted-foreground">{call.stageNumber ? `Stage ${call.stageNumber} · ` : ""}{call.stageName}</p></TableCell>
          <TableCell><p className="font-medium">{call.model}</p><p className="mt-1 text-xs text-muted-foreground">{call.purpose} · Attempt {call.attempt}</p></TableCell>
          <TableCell><Badge variant="outline">{call.status === "received" ? "Response received" : call.status === "failed" ? "Provider failed" : "In flight / unfinished"}</Badge></TableCell>
          <TableCell className="whitespace-nowrap text-xs leading-relaxed">Input: {call.inputTokens?.toLocaleString() ?? "—"}<br />Output: {call.outputTokens?.toLocaleString() ?? "—"}<br />Thinking: {call.thinkingTokens?.toLocaleString() ?? "—"}<br />Cached: {call.cachedTokens?.toLocaleString() ?? "—"}</TableCell>
          <TableCell className="font-semibold tabular-nums">{formatSpend(call.estimatedUsd)}</TableCell><TableCell className="whitespace-nowrap text-xs">{formatDateTime(call.startedAt)}</TableCell><TableCell>{call.jobAvailable ? <EvaluationActivityButton jobId={call.jobId} /> : <span className="text-xs text-muted-foreground">Job no longer available</span>}</TableCell>
        </TableRow>)}</TableBody></Table> : <div className="px-6 pb-6"><PortalPageState title="No tracked provider requests" description="Try another stage, team search or request status." /></div>}
        <div role="region" aria-label="AI spend pagination" className="border-t p-4"><TablePagination page={page} pageSize={pageSize} totalItems={data.total} totalPages={Math.ceil(data.total / pageSize)} onPageChange={setPage} onPageSizeChange={value => { setPageSize(value); setPage(1); }} className="flex-wrap gap-3 [&>div]:flex-wrap" /></div>
      </Card>
    </>}
  </div>;
}

export default function EvaluationSpendPage() {
  return <ProtectedRoute portal="staff"><StaffLayout><Suspense fallback={<PortalPageState loading title="Loading spend breakdown…" />}><SpendContent /></Suspense></StaffLayout></ProtectedRoute>;
}
