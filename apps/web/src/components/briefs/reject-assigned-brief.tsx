"use client";

import { useState } from "react";
import Link from "next/link";
import { useRejectAssignedBrief, useTeamBriefRejections } from "@/lib/api/hooks/use-teams";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatUtcDeadline } from "@/lib/utc-deadline";

export function RejectAssignedBrief({ teamId, briefId, title }: { teamId: string; briefId: string; title?: string }) {
  const policy = useTeamBriefRejections(teamId);
  const reject = useRejectAssignedBrief();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!policy.data?.isTeamLead || policy.data.assignedBriefId !== briefId) return null;
  if (!policy.data.canReject) return <p className="text-sm text-muted-foreground">{policy.data.unavailableReason}</p>;
  return <>
    <Button type="button" variant="outline" className="text-destructive hover:text-destructive" onClick={() => { reject.reset(); setReason(""); setOpen(true); }}>Reject assigned brief</Button>
    <Dialog open={open} onOpenChange={value => { if (!reject.isPending) setOpen(value); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Reject assigned brief?</DialogTitle><DialogDescription>Your team will give up {title ? `“${title}”` : "its current brief"}. ATF can assign a different brief, or your team can choose to create its own. This does not extend your problem-selection deadline.</DialogDescription></DialogHeader>
        <form className="space-y-4" onSubmit={async event => {
          event.preventDefault();
          try { await reject.mutateAsync({ teamId, briefId, reason: reason.trim() }); setOpen(false); } catch { /* Display the server's error below and retain the note. */ }
        }}>
          <div className="space-y-2"><Label htmlFor="brief-rejection-reason">Why is this brief unsuitable for your team?</Label><Textarea id="brief-rejection-reason" required minLength={10} maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} disabled={reject.isPending} aria-describedby="brief-rejection-guidance" /><p id="brief-rejection-guidance" className="text-xs text-muted-foreground">Required: 10–2000 characters. ATF and your teammates can read this reason.</p></div>
          <p className="text-sm text-muted-foreground">Existing drafts will be kept. Your team must review and update them for any replacement brief.</p>
          {reject.isError && <p role="alert" className="text-sm text-destructive">{reject.error.message || "Could not reject this brief. Please retry."}</p>}
          <DialogFooter><Button type="button" variant="outline" disabled={reject.isPending} onClick={() => setOpen(false)}>Keep brief</Button><Button type="submit" variant="destructive" disabled={reject.isPending || reason.trim().length < 10 || reason.trim().length > 2000}>{reject.isPending ? "Rejecting…" : "Confirm rejection"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}

export function TeamBriefRejectionHistory({ teamId, portal }: { teamId: string; portal: "staff" | "participant" }) {
  const { data, isError, refetch } = useTeamBriefRejections(teamId);
  if (isError) return <p role="alert" className="text-sm">Could not load brief rejection history. <button type="button" className="underline" onClick={() => refetch()}>Retry</button></p>;
  if (!data?.items?.length) return null;
  return <section aria-label="Brief rejection history" className="space-y-3 rounded-lg border bg-card p-4">
    {!data.assignedBriefId && portal === "participant" && <p className="text-sm">Your team is waiting for another brief. <Link href="/participant/briefs/rank" className="underline">Rank alternatives</Link> or choose to create your own brief on the <Link href="/participant/team" className="underline">team page</Link>.</p>}
    <details><summary className="cursor-pointer text-sm font-medium">Rejected briefs ({data.items.length})</summary><ol className="mt-3 space-y-4">{data.items.map(item => <li key={item.id} className="space-y-1 border-t pt-3 text-sm">
      <Link href={`/${portal}/briefs/${item.briefId}`} className="font-medium underline">{item.briefTitle}</Link>
      <p className="whitespace-pre-wrap break-words">{item.reason}</p>
      <p className="text-xs text-muted-foreground">Rejected by {portal === "staff" && item.rejectedBy ? <Link href={`/staff/participants/${item.rejectedBy}`} className="underline">{item.rejectedByName}</Link> : item.rejectedByName} · {formatUtcDeadline(item.createdAt)}</p>
    </li>)}</ol></details>
  </section>;
}
