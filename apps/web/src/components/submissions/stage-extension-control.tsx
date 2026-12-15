"use client";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Clock3 } from "lucide-react";
import { useTeamStageExtensions, useRequestStageExtension } from "@/lib/api/hooks/use-stage-extensions";
import { useAuthStore } from "@/lib/stores/auth-store";
import { formatUtcDeadline } from "@/lib/utc-deadline";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function StageExtensionControl({ stageId, stageName, enabled = true }: { stageId: string; stageName: string; enabled?: boolean }) {
  const { data, isError, refetch } = useTeamStageExtensions(enabled);
  const view = useAuthStore(state => state.user?.impersonation);
  const mutation = useRequestStageExtension();
  const client = useQueryClient();
  const approvalVersion = Array.isArray(data?.requests) ? data.requests.filter(request => request.stageId === stageId && request.status === "approved").map(request => `${request.id}:${request.deadlineAfter}`).join("|") : undefined;
  const previousApproval = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (approvalVersion === undefined) return;
    if (previousApproval.current !== undefined && previousApproval.current !== approvalVersion) {
      for (const queryKey of [["team-workflow"], ["stages"], ["submissions"], ["teams"]]) void client.invalidateQueries({ queryKey });
    }
    previousApproval.current = approvalVersion;
  }, [approvalVersion, client]);
  const [open, setOpen] = useState(false), [reason, setReason] = useState(""), [days, setDays] = useState("3");
  if (!enabled) return null;
  if (isError) return <p className="text-sm text-muted-foreground">Could not load deadline requests. <Button size="sm" variant="link" onClick={() => refetch()}>Retry extension requests</Button></p>;
  if (!data || !Array.isArray(data.stages) || !Array.isArray(data.requests)) return null;
  const stage = data?.stages.find(item => item.stageId === stageId);
  const history = data?.requests.filter(request => request.stageId === stageId) || [];
  const pending = history.find(request => request.timingId === stage?.timingId && request.status === "pending");
  const approved = history.filter(request => request.status === "approved");
  const canRequest = data?.isLead && stage?.canRequest && !pending && !view;
  const count = Number(days), valid = Number.isInteger(count) && count >= 1 && count <= 3650 && reason.trim().length > 0 && reason.length <= 2000;
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!valid || !canRequest) return;
    try { await mutation.mutateAsync({ stageId, reason: reason.trim(), requestedDays: count }); setOpen(false); setReason(""); } catch { /* Keep the form for retry. */ }
  };
  if (!stage?.deadline && !history.length) return null;
  return <div aria-label={`${stageName} deadline requests`} className="space-y-2 border-t pt-3 text-sm">
    {pending && <p role="status">Extension awaiting ATF review: {pending.requestedDays} extra day{pending.requestedDays === 1 ? "" : "s"} requested. Your deadline stays unchanged until approval.</p>}
    {approved.length > 0 && <p className="text-muted-foreground">{approved.length} approved extension{approved.length === 1 ? "" : "s"} for this stage · {approved.reduce((sum, request) => sum + (request.approvedDays || 0), 0)} total extra days.</p>}
    {canRequest && <Button participantWrite variant="outline" size="sm" onClick={() => setOpen(true)}><Clock3 className="h-4 w-4" />Request deadline extension</Button>}
    {data?.isLead && stage?.deadline && !stage.canRequest && !pending && <p className="text-xs text-muted-foreground">Extensions can be requested for an active, unfinished stage during its final 48 hours or after its deadline.</p>}
    {history.length > 0 && <details><summary className="cursor-pointer font-medium">Extension history ({history.length})</summary><ul className="mt-2 space-y-3">{history.map(request => <li key={request.id} className="rounded-lg bg-muted/50 p-3">
      <p className="font-medium capitalize">{request.status} · requested {request.requestedDays} days{request.approvedDays ? ` · granted ${request.approvedDays} days` : ""}</p>
      <p className="text-xs text-muted-foreground">Requested {formatUtcDeadline(request.createdAt)}{request.timingId !== stage?.timingId ? " · Earlier brief or stage clock" : ""}</p>
      <p className="mt-1 whitespace-pre-wrap break-words">{request.reason}</p>
      {request.deadlineAfter && <p className="mt-1 text-xs">Approved deadline: {formatUtcDeadline(request.deadlineAfter)}</p>}
      {request.notes && <p className="mt-1 whitespace-pre-wrap break-words">ATF notes: {request.notes}</p>}
    </li>)}</ul></details>}
    <Dialog open={open} onOpenChange={value => { if (!mutation.isPending) setOpen(value); }}><DialogContent><DialogHeader><DialogTitle>Request deadline extension</DialogTitle><DialogDescription>{stageName}. Current deadline: {formatUtcDeadline(stage?.deadline)}. ATF may approve a different number of days or decline.</DialogDescription></DialogHeader>
      <form onSubmit={send} className="space-y-4"><div className="space-y-2"><Label htmlFor={`extension-days-${stageId}`}>Extra days needed</Label><Input id={`extension-days-${stageId}`} type="number" min={1} max={3650} step={1} required value={days} onChange={event => setDays(event.target.value)} /></div>
        <div className="space-y-2"><Label htmlFor={`extension-reason-${stageId}`}>Reason (required)</Label><Textarea id={`extension-reason-${stageId}`} rows={4} maxLength={2000} required value={reason} onChange={event => setReason(event.target.value)} placeholder="Explain why your team needs more time" /></div>
        {stage?.deadline && valid && <p className="text-sm">Requested deadline: {formatUtcDeadline(new Date(Math.max(Date.parse(stage.deadline), Date.now()) + count * 86400000))}</p>}
        <DialogFooter><Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" disabled={!valid || mutation.isPending}>{mutation.isPending ? "Sending…" : "Send extension request"}</Button></DialogFooter>
      </form></DialogContent></Dialog>
  </div>;
}
