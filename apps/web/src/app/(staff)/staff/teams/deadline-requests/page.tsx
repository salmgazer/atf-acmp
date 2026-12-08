"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Clock3 } from "lucide-react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { useStaffPermission } from "@/components/auth/staff-only";
import { StaffLayout } from "@/components/layouts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useStaffCohortStore } from "@/lib/stores/staff-cohort-store";
import { useAdminStageExtensions, useReviewStageExtension, type StageExtensionRequest, type ExtensionStatus } from "@/lib/api/hooks/use-stage-extensions";
import { formatUtcDeadline } from "@/lib/utc-deadline";

function DeadlineRequestsContent() {
  const canManage = useStaffPermission("manage");
  const cohortId = useStaffCohortStore(state => state.globalCohortId) || undefined;
  const [status, setStatus] = useState<ExtensionStatus | "all">("pending"), [page, setPage] = useState(1);
  const [history, setHistory] = useState<{ teamId: string; stageId: string; label: string } | null>(null);
  const [selected, setSelected] = useState<StageExtensionRequest | null>(null), [decision, setDecision] = useState<"approved" | "declined">("approved");
  const [days, setDays] = useState(""), [notes, setNotes] = useState("");
  useEffect(() => { setPage(1); setHistory(null); setSelected(null); }, [cohortId]);
  const query = useAdminStageExtensions({ cohortId, status: status === "all" ? undefined : status, page, limit: 20, teamId: history?.teamId, stageId: history?.stageId });
  const mutation = useReviewStageExtension();
  const open = (request: StageExtensionRequest, choice: "approved" | "declined") => { setSelected(request); setDecision(choice); setDays(String(request.requestedDays)); setNotes(""); };
  const count = Number(days), valid = decision === "declined" || (Number.isInteger(count) && count >= 1 && count <= 3650);
  const due = selected?.currentDeadline || selected?.deadlineBefore;
  const newDeadline = due && valid && decision === "approved" ? new Date(Date.parse(due) + count * 86400000) : null;
  const submit = async (event: React.FormEvent) => { event.preventDefault(); if (!selected || !valid) return;
    try { await mutation.mutateAsync({ id: selected.id, decision, ...(decision === "approved" ? { approvedDays: count } : {}), notes }); setSelected(null); } catch { /* Preserve the decision draft. */ }
  };
  return <StaffLayout><div className="space-y-5">
    <Link href="/staff/teams" className="inline-flex items-center gap-2 text-sm hover:underline"><ArrowLeft className="h-4 w-4" />Back to teams</Link>
    <div><h1 className="text-2xl font-semibold">Deadline extension requests</h1><p className="mt-1 text-sm text-muted-foreground">Review team requests and their previous extensions. Approved days extend only the requesting team’s stage deadline.</p></div>
    {!canManage ? <p role="alert">Only super admins and programme managers can review deadline requests.</p> : <>
      <div className="flex flex-wrap items-center gap-3"><Label htmlFor="extension-status">Status</Label><Select value={status} onValueChange={value => { setStatus(value as typeof status); setPage(1); }}><SelectTrigger id="extension-status" className="w-44"><SelectValue /></SelectTrigger><SelectContent>{["pending", "approved", "declined", "all"].map(value => <SelectItem key={value} value={value}>{value === "all" ? "All decisions" : value.charAt(0).toUpperCase() + value.slice(1)}</SelectItem>)}</SelectContent></Select>
        {history && <><p className="text-sm">History: {history.label}</p><Button variant="outline" size="sm" onClick={() => { setHistory(null); setPage(1); }}>Clear history filter</Button></>}
        <span className="text-sm text-muted-foreground">{query.data?.total ?? "…"} requests</span>
      </div>
      {query.isLoading ? <p role="status">Loading deadline requests…</p> : query.isError ? <div role="alert">Could not load deadline requests. <Button variant="outline" onClick={() => query.refetch()}>Retry</Button></div> : !query.data?.data.length ? <p className="rounded-xl border p-6">No {status === "all" ? "" : `${status} `}deadline extension requests.</p> : <div className="space-y-4">{query.data.data.map(request => <article key={request.id} className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><Link href={`/staff/teams/${request.teamId}`} className="font-semibold hover:underline">{request.team?.name || "View team"}</Link><p className="text-sm">{request.stage?.name || "Stage"} · <span className="capitalize">{request.status}</span></p></div><span className="inline-flex items-center gap-1 text-sm"><Clock3 className="h-4 w-4" />{request.requestedDays} days requested</span></div>
        <p className="text-sm">Requested by <Link href={`/staff/participants/${request.requestedBy}`} className="underline">{request.requester ? `${request.requester.firstName || ""} ${request.requester.lastName || ""}` : "View lead"}</Link> · {formatUtcDeadline(request.createdAt)}</p>
        <div className="rounded-lg bg-muted/50 p-3"><p className="text-xs font-medium text-muted-foreground">Reason for extension</p><p className="mt-1 whitespace-pre-wrap break-words text-sm">{request.reason}</p></div>
        <p className="text-sm">{request.priorApprovals > 0 ? `${request.priorApprovals} other approved extension${request.priorApprovals === 1 ? "" : "s"} for this team and stage · ${request.priorDays} extra days previously granted.` : "No other approved extensions for this team and stage."}</p>
        <div className="space-y-1 text-sm"><p>Deadline when requested: {formatUtcDeadline(request.deadlineBefore)}</p>{request.status === "pending" && <p>Current clock deadline: {formatUtcDeadline(request.currentDeadline)}</p>}{request.deadlineAfter && <p className="font-medium">Granted {request.approvedDays} days · new deadline: {formatUtcDeadline(request.deadlineAfter)}</p>}{request.resolvedAt && <p className="text-muted-foreground">Reviewed {formatUtcDeadline(request.resolvedAt)}{request.reviewer ? ` by ${request.reviewer.firstName || ""} ${request.reviewer.lastName || ""}` : ""}</p>}{request.notes && <p className="whitespace-pre-wrap break-words">Staff notes: {request.notes}</p>}</div>
        <div className="flex flex-wrap gap-2">{request.status === "pending" && <><Button size="sm" onClick={() => open(request, "approved")}>Approve or adjust days</Button><Button size="sm" variant="outline" onClick={() => open(request, "declined")}>Decline</Button></>}<Button size="sm" variant="ghost" onClick={() => { setHistory({ teamId: request.teamId, stageId: request.stageId, label: `${request.team?.name || "Team"} · ${request.stage?.name || "Stage"}` }); setStatus("all"); setPage(1); }}>View stage history</Button></div>
      </article>)}</div>}
      {!!query.data?.totalPages && query.data.totalPages > 1 && <nav aria-label="Deadline request pages" className="flex items-center justify-end gap-3"><Button variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => setPage(value => value - 1)}>Previous</Button><span className="text-sm">Page {page} of {query.data.totalPages}</span><Button variant="outline" disabled={page >= query.data.totalPages || query.isFetching} onClick={() => setPage(value => value + 1)}>Next</Button></nav>}
    </>}
    <Dialog open={!!selected} onOpenChange={value => { if (!value && !mutation.isPending) setSelected(null); }}><DialogContent><DialogHeader><DialogTitle>{decision === "approved" ? "Approve deadline extension" : "Decline deadline extension"}</DialogTitle><DialogDescription>{selected?.team?.name} · {selected?.stage?.name}. Requested {selected?.requestedDays} days. {selected?.priorApprovals || 0} other approved extensions for this stage.</DialogDescription></DialogHeader>
      <form onSubmit={submit} className="space-y-4">{decision === "approved" && <><div className="space-y-2"><Label htmlFor="approved-extension-days">Days to grant</Label><Input id="approved-extension-days" type="number" min={1} max={3650} step={1} required value={days} onChange={event => setDays(event.target.value)} /><p className="text-xs text-muted-foreground">Increase or decrease the requested number. Days are added to the current deadline, not today’s date.</p></div><p className="text-sm">New deadline: {newDeadline ? formatUtcDeadline(newDeadline) : "Enter a valid number of days"}</p>{newDeadline && newDeadline.getTime() < Date.now() && <p className="text-sm text-amber-600">This deadline is still in the past. Grant more days if the stage needs to reopen.</p>}</>}
        <div className="space-y-2"><Label htmlFor="extension-decision-notes">Notes for the team (optional)</Label><Textarea id="extension-decision-notes" maxLength={2000} rows={3} value={notes} onChange={event => setNotes(event.target.value)} /></div>
        <DialogFooter><Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => setSelected(null)}>Cancel</Button><Button type="submit" disabled={!valid || mutation.isPending}>{mutation.isPending ? "Saving…" : decision === "approved" ? "Approve extension" : "Decline request"}</Button></DialogFooter>
      </form></DialogContent></Dialog>
  </div></StaffLayout>;
}
export default function DeadlineRequestsPage() { return <ProtectedRoute portal="staff"><DeadlineRequestsContent /></ProtectedRoute>; }
