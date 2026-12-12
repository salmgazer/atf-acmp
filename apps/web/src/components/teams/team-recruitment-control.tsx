"use client";

import { useState } from "react";
import { useUpdateTeamRecruitment, type Team } from "@/lib/api/hooks/use-teams";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function TeamRecruitmentControl({ team, isLead }: { team: Team; isLead: boolean }) {
  const update = useUpdateTeamRecruitment();
  const [confirmClose, setConfirmClose] = useState(false);
  const open = team.recruitmentOpen !== false;
  const pending = team.members.filter(member => member.status === "pending").length;
  const change = async (recruitmentOpen: boolean) => {
    try { await update.mutateAsync({ id: team.id, recruitmentOpen }); setConfirmClose(false); } catch { /* Retain the controls and show the server error below. */ }
  };
  return <section aria-label="Team recruitment" className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Team recruitment</h2><Badge variant={open ? "secondary" : "outline"}>{open ? "Open to new members" : "Team complete"}</Badge></div>
    <p className="text-sm text-muted-foreground">{open ? "If your roster is ready, mark your team complete to stop new join requests and automatic backfill suggestions." : "Your team is closed to new join requests and automatic backfills. Your lead can reopen recruitment whenever you need another member."}</p>
    {pending > 0 && <p className="text-sm">{pending} join request{pending === 1 ? " is" : "s are"} pending. Marking the team complete will remove these requests so the applicants can find another team.</p>}
    <p className="text-xs text-muted-foreground">Recruitment status is separate from team registration and eligibility. Reopen recruitment before sending or accepting new invitations.</p>
    {isLead && team.status !== "disqualified" ? <Button participantWrite type="button" variant="outline" disabled={update.isPending} onClick={() => { update.reset(); if (open) setConfirmClose(true); else void change(true); }}>{update.isPending ? "Saving…" : open ? "Mark team complete" : "Reopen recruitment"}</Button> : <p className="text-xs text-muted-foreground">Only the confirmed team lead can change recruitment.</p>}
    {update.isError && !confirmClose && <p role="alert" className="text-sm text-destructive">{update.error.message || "Could not update recruitment. Please retry."}</p>}
    <Dialog open={confirmClose} onOpenChange={value => { if (!update.isPending) setConfirmClose(value); }}>
      <DialogContent><DialogHeader><DialogTitle>Mark your team complete?</DialogTitle><DialogDescription>Your team will leave the Find a Team list and stop receiving new join requests and automatic backfill suggestions. {pending > 0 ? `This will remove ${pending} pending join request${pending === 1 ? "" : "s"}, freeing those applicants to find another team. ` : ""}Your confirmed roster will be kept. You can reopen recruitment later.</DialogDescription></DialogHeader>
        {update.isError && <p role="alert" className="text-sm text-destructive">{update.error.message || "Could not update recruitment. Please retry."}</p>}
        <DialogFooter><Button participantWrite type="button" variant="outline" disabled={update.isPending} onClick={() => setConfirmClose(false)}>Keep recruitment open</Button><Button participantWrite type="button" disabled={update.isPending} onClick={() => change(false)}>{update.isPending ? "Saving…" : "Mark team complete"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}
