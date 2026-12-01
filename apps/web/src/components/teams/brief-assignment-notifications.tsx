"use client";

import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { Bell } from "lucide-react";
import { api } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Preview = { cohortId: string; snapshot: string; recipientCount: number; teamCount: number; previouslyRequested: number; pending: number; failed: number; teams: { teamId: string; teamName: string; briefId: string; briefTitle: string; recipients: number }[] };

export function BriefAssignmentNotifications({ cohortId }: { cohortId: string }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ queued: number; teams: number } | null>(null);
  const preview = useMutation({ mutationFn: () => api.get<Preview>(`/admin/cohorts/${cohortId}/matching/notifications/preview`) });
  const send = useMutation({ mutationFn: (snapshot: string) => api.post<{ queued: number; teams: number }>(`/admin/cohorts/${cohortId}/matching/notifications/send`, { snapshot }), onSuccess: data => { setResult(data); setOpen(false); } });
  const previewReset = preview.reset, sendReset = send.reset;
  useEffect(() => { setOpen(false); setResult(null); previewReset(); sendReset(); }, [cohortId, previewReset, sendReset]);
  const current = preview.data;
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4">
      <div><p className="text-sm font-medium">Assignment notifications</p><p className="text-sm text-muted-foreground">New partner-brief assignments notify confirmed members automatically. Review existing assignments to notify members who have not yet had a notice queued.</p>{result && <p role="status" className="mt-2 text-sm">Queued {result.queued} notifications for {result.teams} team{result.teams === 1 ? "" : "s"}. Delivery continues in the background.</p>}</div>
      <Button variant="outline" disabled={!cohortId || send.isPending || preview.isPending} onClick={() => { setOpen(true); send.reset(); preview.mutate(); }}><Bell className="mr-2 h-4 w-4" />Notify assigned teams</Button>
    </div>
    <Dialog open={open} onOpenChange={value => !send.isPending && setOpen(value)}><DialogContent className="max-w-2xl"><DialogHeader><DialogTitle>Notify teams with assigned briefs</DialogTitle><DialogDescription>In-app and push notifications go to current confirmed members. Team-created briefs, opted-out or inactive participants, and notices already requested for the same assignment are excluded.</DialogDescription></DialogHeader>
      {preview.isPending ? <p role="status">Loading the current recipient preview…</p> : preview.isError ? <div role="alert"><p>Could not load notification recipients. {preview.error.message}</p><Button className="mt-3" variant="outline" onClick={() => preview.mutate()}>Retry preview</Button></div> : current && <div className="space-y-3"><p className="font-semibold">{current.recipientCount} participants across {current.teamCount} team{current.teamCount === 1 ? "" : "s"}</p><p className="text-sm text-muted-foreground">{current.previouslyRequested} notice requests already recorded · {current.pending} pending · {current.failed} failed</p>
        {!!current.failed && <p className="text-sm text-destructive">Some earlier deliveries need staff attention. They are kept in the delivery history and are not duplicated by this send.</p>}
        <div className="max-h-72 overflow-y-auto space-y-2">{current.teams.map(team => <div key={team.teamId} className="rounded-md border p-3 text-sm"><Link className="font-medium hover:underline" href={`/staff/teams/${team.teamId}`}>{team.teamName}</Link><p><Link className="text-muted-foreground hover:underline" href={`/staff/briefs/${team.briefId}`}>{team.briefTitle}</Link> · {team.recipients} recipients</p></div>)}</div>
        {!current.recipientCount && <p>No new recipients need an assignment notification.</p>}
      </div>}
      {send.isError && <p role="alert" className="text-sm text-destructive">{send.error.message} Reload the preview before trying again.</p>}
      <DialogFooter><Button variant="outline" disabled={send.isPending} onClick={() => setOpen(false)}>Cancel</Button>{send.isError ? <Button onClick={() => { send.reset(); preview.mutate(); }}>Reload preview</Button> : <Button disabled={!current?.recipientCount || preview.isPending || preview.isError || send.isPending} onClick={() => current && send.mutate(current.snapshot)}>{send.isPending ? "Queuing…" : "Send assignment notifications"}</Button>}</DialogFooter>
    </DialogContent></Dialog>
  </>;
}
