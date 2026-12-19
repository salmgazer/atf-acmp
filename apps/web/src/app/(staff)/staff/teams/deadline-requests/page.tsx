"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, Clock3, History, Users } from "lucide-react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { useStaffPermission } from "@/components/auth/staff-only";
import { StaffLayout } from "@/components/layouts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { PortalBackLink, PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useStaffCohortStore } from "@/lib/stores/staff-cohort-store";
import { useAdminStageExtensions, useReviewStageExtension, type StageExtensionRequest, type ExtensionStatus } from "@/lib/api/hooks/use-stage-extensions";
import { formatUtcDeadline } from "@/lib/utc-deadline";

const statusLabels: Record<ExtensionStatus | "all", string> = {
  pending: "Pending", approved: "Approved", declined: "Declined", all: "All decisions",
};
const statusClasses: Record<ExtensionStatus, string> = {
  pending: "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  approved: "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
  declined: "border-border bg-muted text-muted-foreground",
};

function DeadlineRequestCard({ request, onReview, onHistory }: {
  request: StageExtensionRequest;
  onReview: (request: StageExtensionRequest, decision: "approved" | "declined") => void;
  onHistory: (request: StageExtensionRequest) => void;
}) {
  const requesterName = [request.requester?.firstName, request.requester?.lastName].filter(Boolean).join(" ");
  const reviewerName = [request.reviewer?.firstName, request.reviewer?.lastName].filter(Boolean).join(" ");
  const current = request.currentDeadline || request.deadlineBefore;
  const previous = request.priorApprovals > 0
    ? `${request.priorApprovals} other approved extension${request.priorApprovals === 1 ? "" : "s"} for this team and stage · ${request.priorDays} extra days previously granted.`
    : "No other approved extensions for this team and stage.";

  return (
    <article className="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><Users aria-hidden className="size-4" /></span>
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <h2 className="text-sm font-semibold"><Link href={`/staff/teams/${request.teamId}`} className="underline decoration-border underline-offset-4 hover:decoration-current">{request.team?.name || "View team"}</Link></h2>
            <p className="text-xs text-muted-foreground">{request.stage?.name || "Stage"}</p>
          </div>
        </div>
        <Badge variant="outline" className={statusClasses[request.status]}>{statusLabels[request.status]}</Badge>
      </div>
      <div className="grid items-start gap-4 px-4 py-4 sm:px-5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <dl className="grid gap-3 text-sm">
          <div><dt className="text-xs font-semibold text-muted-foreground">Requested by</dt><dd className="mt-0.5 [overflow-wrap:anywhere]"><Link href={`/staff/participants/${request.requestedBy}`} className="font-medium underline decoration-border underline-offset-4 hover:decoration-current">{requesterName || "View lead"}</Link></dd><dd className="text-xs text-muted-foreground"><time dateTime={request.createdAt}>{formatUtcDeadline(request.createdAt)}</time></dd></div>
          <div><dt className="text-xs font-semibold text-muted-foreground">Deadline when requested</dt><dd className="mt-0.5 tabular-nums"><time dateTime={request.deadlineBefore}>{formatUtcDeadline(request.deadlineBefore)}</time></dd></div>
          {request.status === "pending" && current !== request.deadlineBefore && (
            <div><dt className="text-xs font-semibold text-muted-foreground">Current deadline</dt><dd className="mt-0.5 tabular-nums"><time dateTime={current}>{formatUtcDeadline(current)}</time></dd></div>
          )}
          {request.deadlineAfter && (
            <div><dt className="text-xs font-semibold text-muted-foreground">Granted {request.approvedDays} days</dt><dd className="mt-0.5 tabular-nums"><time dateTime={request.deadlineAfter}>{formatUtcDeadline(request.deadlineAfter)}</time></dd></div>
          )}
        </dl>
        <div className="min-w-0 space-y-3">
          <div className="rounded-xl border bg-muted/40 px-4 py-3.5">
            <p className="text-xs font-semibold text-muted-foreground">Reason for requesting {request.requestedDays} extra {request.requestedDays === 1 ? "day" : "days"}</p>
            <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed">{request.reason}</p>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">{previous}</p>
          {request.resolvedAt && <p className="break-words text-xs text-muted-foreground">Reviewed {formatUtcDeadline(request.resolvedAt)}{reviewerName && ` by ${reviewerName}`}</p>}
          {request.notes && <p className="whitespace-pre-wrap break-words text-sm"><span className="font-semibold">Staff notes</span><br />{request.notes}</p>}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/20 px-4 py-3 sm:px-5">
        <Button size="sm" variant="ghost" onClick={() => onHistory(request)}><History aria-hidden /> View stage history</Button>
        {request.status === "pending" && <div className="ml-auto flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => onReview(request, "declined")}>Decline</Button>
          <Button size="sm" variant="secondary" onClick={() => onReview(request, "approved")}>Approve or adjust days</Button>
        </div>}
      </div>
    </article>
  );
}

function DeadlineRequestsContent() {
  const canManage = useStaffPermission("manage");
  const cohortId = useStaffCohortStore(state => state.globalCohortId) || undefined;
  const [status, setStatus] = useState<ExtensionStatus | "all">("pending");
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<{ teamId: string; stageId: string; label: string } | null>(null);
  const [selected, setSelected] = useState<StageExtensionRequest | null>(null);
  const [decision, setDecision] = useState<"approved" | "declined">("approved");
  const [days, setDays] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { setPage(1); setHistory(null); setSelected(null); }, [cohortId]);
  const query = useAdminStageExtensions({ cohortId, status: status === "all" ? undefined : status, page, limit: 20, teamId: history?.teamId, stageId: history?.stageId });
  const mutation = useReviewStageExtension();
  const approving = decision === "approved";
  const count = Number(days);
  const valid = !approving || (Number.isInteger(count) && count >= 1 && count <= 3650);
  const due = selected?.currentDeadline || selected?.deadlineBefore;
  const newDeadline = due && valid && approving ? new Date(Math.max(Date.parse(due), Date.now()) + count * 86400000) : null;

  function openReview(request: StageExtensionRequest, choice: "approved" | "declined") {
    setSelected(request);
    setDecision(choice);
    setDays(String(request.requestedDays));
    setNotes("");
    setError("");
  }

  function showHistory(request: StageExtensionRequest) {
    setHistory({ teamId: request.teamId, stageId: request.stageId, label: `${request.team?.name || "Team"} · ${request.stage?.name || "Stage"}` });
    setStatus("all");
    setPage(1);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected || !valid || mutation.isPending) return;
    setError("");
    try {
      await mutation.mutateAsync({ id: selected.id, decision, ...(approving ? { approvedDays: count } : {}), notes });
      setSelected(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the extension decision. Try again.");
    }
  }

  return (
    <StaffLayout>
      <div className="mx-auto w-full max-w-6xl space-y-5">
        <div className="space-y-3">
          <nav aria-label="Team requests navigation" className="flex flex-wrap items-center justify-between gap-2">
            <PortalBackLink href="/staff/teams">Back to teams</PortalBackLink>
            <Button asChild variant="outline" size="sm"><Link href="/staff/teams/removal-requests">Member removals <ArrowRight aria-hidden /></Link></Button>
          </nav>
          <PortalPageHeader title="Deadline extension requests" />
        </div>
        {!canManage ? <div role="alert" className="rounded-2xl border bg-card p-5 text-sm">Only super admins and programme managers can review deadline requests.</div> : <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4 sm:px-5">
            <div className="flex items-center gap-3">
              <Label htmlFor="extension-status">Status</Label>
              <Select value={status} onValueChange={value => { setStatus(value as typeof status); setPage(1); }}>
                <SelectTrigger id="extension-status" className="w-44"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(statusLabels).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {query.isSuccess && <p aria-live="polite" className="text-xs tabular-nums text-muted-foreground">{query.data.total} {query.data.total === 1 ? "request" : "requests"}</p>}
            {history && <div className="flex w-full flex-wrap items-center justify-between gap-2 border-t pt-3">
              <p className="min-w-0 break-words text-sm">History: {history.label}</p>
              <Button variant="outline" size="sm" onClick={() => { setHistory(null); setPage(1); }}>Clear history filter</Button>
            </div>}
          </div>
          {query.isLoading ? <PortalPageState loading title="Loading deadline requests…" /> :
            query.isError ? <PortalPageState icon={Clock3} title="Could not load deadline requests" retry={() => void query.refetch()} /> :
            !query.data?.data.length ? <PortalPageState icon={Clock3} title={`No ${status === "all" ? "" : `${status} `}deadline extension requests`} /> :
            <ul className="space-y-3">{query.data.data.map(request => <li key={request.id}><DeadlineRequestCard request={request} onReview={openReview} onHistory={showHistory} /></li>)}</ul>}
          {!!query.data?.totalPages && query.data.totalPages > 1 && (
            <nav aria-label="Deadline request pages" className="flex flex-wrap items-center justify-end gap-3">
              <Button variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => setPage(value => value - 1)}>Previous</Button>
              <span className="text-sm">Page {page} of {query.data.totalPages}</span>
              <Button variant="outline" disabled={page >= query.data.totalPages || query.isFetching} onClick={() => setPage(value => value + 1)}>Next</Button>
            </nav>
          )}
        </>}
      </div>

      <Dialog open={!!selected} onOpenChange={open => { if (!open && !mutation.isPending) setSelected(null); }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl">
          <DialogHeader className="text-left">
            <DialogTitle>{approving ? "Approve deadline extension" : "Decline deadline extension"}</DialogTitle>
            <DialogDescription>{selected?.team?.name} · {selected?.stage?.name}. Requested {selected?.requestedDays} days.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="min-w-0 space-y-4">
            {approving && <>
              <div className="space-y-1.5">
                <Label htmlFor="approved-extension-days">Days to grant</Label>
                <Input id="approved-extension-days" type="number" min={1} max={3650} step={1} required value={days} onChange={event => setDays(event.target.value)} disabled={mutation.isPending} />
              </div>
              <div className="space-y-1 rounded-xl border bg-muted/40 px-4 py-3 text-sm">
                <p className="text-muted-foreground">Current deadline: {formatUtcDeadline(due)}</p>
                <p className="font-semibold">New deadline: {newDeadline ? formatUtcDeadline(newDeadline) : "Enter a valid number of days"}</p>
              </div>
              {newDeadline && newDeadline.getTime() < Date.now() && <p className="text-sm text-amber-800 dark:text-amber-300">This deadline is still in the past. Grant more days if the stage needs to reopen.</p>}
            </>}
            <div className="rounded-xl border px-4 py-3 text-sm">
              <p className="font-semibold">Reason for extension</p>
              <p className="mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap break-words text-muted-foreground">{selected?.reason}</p>
              <p className="mt-2 text-xs text-muted-foreground">{selected?.priorApprovals || 0} prior {selected?.priorApprovals === 1 ? "approval" : "approvals"} for this stage · {selected?.priorDays || 0} {selected?.priorDays === 1 ? "day" : "days"} granted</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="extension-decision-notes">Notes for the team (optional)</Label>
              <Textarea id="extension-decision-notes" maxLength={2000} rows={3} value={notes} onChange={event => setNotes(event.target.value)} disabled={mutation.isPending} />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => setSelected(null)}>Cancel</Button>
              <Button type="submit" disabled={!valid || mutation.isPending}>{mutation.isPending ? "Saving…" : approving ? "Approve extension" : "Decline request"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </StaffLayout>
  );
}

export default function DeadlineRequestsPage() {
  return <ProtectedRoute portal="staff"><DeadlineRequestsContent /></ProtectedRoute>;
}
