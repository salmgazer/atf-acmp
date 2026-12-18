"use client";

import { useState } from "react";
import Link from "next/link";
import { format, isToday, isTomorrow, parseISO } from "date-fns";
import { ArrowRight, CalendarDays, Check, ChevronDown, Clock3, ExternalLink, Video } from "lucide-react";
import { toast } from "sonner";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { MentorLayout } from "@/components/layouts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import { Textarea } from "@/components/ui/textarea";
import { useCompleteSession, useConfirmSession, useDeclineSession, useMyScheduledSessions, type ScheduledSession } from "@/lib/api/hooks/use-mentors";

const statusLabels: Record<ScheduledSession["status"], string> = {
  scheduled: "Awaiting response",
  confirmed: "Confirmed",
  declined: "Declined",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "No show",
  rescheduled: "Rescheduled",
};

function SessionStatus({ status }: { status: ScheduledSession["status"] }) {
  const color = status === "scheduled" ? "bg-amber-500/10 text-amber-800 dark:text-amber-200" :
    status === "confirmed" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : undefined;
  return <Badge variant="secondary" className={color}>{statusLabels[status]}</Badge>;
}

function CalendarContent() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [completing, setCompleting] = useState(false);
  const completeSession = useCompleteSession();
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const sessions = useMyScheduledSessions();
  const confirmSession = useConfirmSession();
  const declineSession = useDeclineSession();
  const busy = confirmSession.isPending || declineSession.isPending || completeSession.isPending;
  const now = new Date();
  const byTime = [...(sessions.data ?? [])].sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt));
  const pending = byTime.filter((session) => session.status === "scheduled");
  const upcoming = byTime.filter((session) => session.status === "confirmed" && new Date(session.scheduledAt) >= now);
  const history = byTime.filter((session) => session.status !== "scheduled" && (session.status !== "confirmed" || new Date(session.scheduledAt) < now)).reverse();
  const selected = sessions.data?.find((session) => session.id === selectedId);

  const days = new Map<string, ScheduledSession[]>();
  for (const session of upcoming) {
    const key = format(new Date(session.scheduledAt), "yyyy-MM-dd");
    const day = days.get(key) ?? [];
    day.push(session);
    days.set(key, day);
  }

  function openSession(id: string, showDecline = false) {
    setSelectedId(id);
    setDeclining(showDecline);
    setReason("");
    setCompleting(false);
  }

  function closeSession() {
    setSelectedId(null);
    setDeclining(false);
    setReason("");
    setCompleting(false);
  }

  async function accept(id: string) {
    try {
      await confirmSession.mutateAsync(id);
      toast.success("Session confirmed");
      closeSession();
    } catch {
      toast.error("Failed to confirm session. Please try again.");
    }
  }

  async function finish(id: string) {
    try {
      await completeSession.mutateAsync({ sessionId: id });
      toast.success("Booked call completed. Earnings have been updated.");
      closeSession();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not complete this call"); }
  }

  async function decline(id: string) {
    try {
      await declineSession.mutateAsync({ sessionId: id, reason: reason.trim() || undefined });
      toast.success("Session declined");
      closeSession();
    } catch {
      toast.error("Failed to decline session. Please try again.");
    }
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <PortalPageHeader title="Session Calendar" description="Manage requests, upcoming sessions, and past bookings. Times are shown in your local time zone." action={
        <Button variant="outline" asChild><Link href="/mentor/availability"><Clock3 aria-hidden className="size-4" /> Manage availability</Link></Button>
      } />

      {sessions.isPending ? <PortalPageState loading title="Loading your calendar…" /> :
        sessions.isError ? <PortalPageState icon={CalendarDays} title="Couldn’t load your calendar" retry={() => void sessions.refetch()} /> :
        <>
          {pending.length > 0 && (
            <section aria-labelledby="booking-requests" className="overflow-hidden rounded-2xl border border-amber-500/25 bg-card shadow-sm">
              <div className="border-b border-amber-500/20 bg-amber-500/10 px-4 py-3.5 sm:px-5">
                <h2 id="booking-requests" className="font-bold tracking-tight text-amber-900 dark:text-amber-200">Booking requests ({pending.length})</h2>
              </div>
              <ul className="divide-y">
                {pending.map((session) => (
                  <li key={session.id} className="flex min-w-0 flex-wrap items-start justify-between gap-3 p-4 sm:p-5">
                    <div className="min-w-0 flex-1 basis-64 space-y-1">
                      <h3 className="break-words font-semibold">{session.team?.name || "Mentoring session"}</h3>
                      <p className="text-sm text-muted-foreground">{format(new Date(session.scheduledAt), "EEE, MMM d · h:mm a O")} · {session.durationMinutes} min</p>
                      {session.question && <p className="line-clamp-2 break-words text-sm text-muted-foreground">{session.question}</p>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => void accept(session.id)} disabled={busy}>{confirmSession.isPending && confirmSession.variables === session.id ? "Accepting…" : "Accept"}</Button>
                      <Button size="sm" variant="outline" onClick={() => openSession(session.id, true)} disabled={busy}>Decline</Button>
                      <Button size="sm" variant="ghost" onClick={() => openSession(session.id)} disabled={busy}>View details</Button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby="confirmed-sessions" className="space-y-3">
            <h2 id="confirmed-sessions" className="text-lg font-bold tracking-tight">Confirmed Sessions</h2>
            {upcoming.length === 0 ? <PortalPageState icon={CalendarDays} title="No upcoming sessions" description="Confirmed bookings will appear here." /> :
              Array.from(days, ([key, day]) => {
                const date = parseISO(key);
                const label = isToday(date) ? "Today" : isTomorrow(date) ? "Tomorrow" : format(date, "EEEE, MMMM d");
                return (
                  <div key={key} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
                    <h3 className="border-b bg-muted/40 px-4 py-2.5 text-sm font-semibold text-muted-foreground sm:px-5">{label}</h3>
                    <ul className="divide-y">
                      {day.map((session) => (
                        <li key={session.id}>
                          <button type="button" onClick={() => openSession(session.id)} className="flex w-full min-w-0 items-start gap-3 p-4 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring motion-safe:transition-colors sm:px-5">
                            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><CalendarDays aria-hidden className="size-4" /></span>
                            <span className="min-w-0 flex-1">
                              <span className="block break-words font-semibold">{session.team?.name || "Mentoring session"}</span>
                              <span className="mt-1 block text-sm text-muted-foreground">{format(new Date(session.scheduledAt), "h:mm a O")} · {session.durationMinutes} min · Session {session.sessionNumber}</span>
                            </span>
                            <ArrowRight aria-hidden className="mt-1 size-4 shrink-0 text-muted-foreground" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
          </section>

          {history.length > 0 && (
            <details className="group rounded-2xl border bg-card shadow-sm">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 font-bold tracking-tight sm:px-5 [&::-webkit-details-marker]:hidden">
                Past and closed bookings ({history.length}) <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground motion-safe:transition-transform group-open:rotate-180" />
              </summary>
              <ul className="divide-y border-t">
                {history.map((session) => (
                  <li key={session.id}>
                    <button type="button" onClick={() => openSession(session.id)} className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-muted/50 sm:px-5">
                      <span className="min-w-0 break-words text-sm font-semibold">{session.team?.name || "Mentoring session"}</span>
                      <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><SessionStatus status={session.status} /> {format(new Date(session.scheduledAt), "MMM d, yyyy")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>}

      <Dialog open={Boolean(selected)} onOpenChange={(open) => { if (!open && !busy) closeSession(); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle className="break-words">{completing ? "Confirm this call took place" : declining ? "Decline Session Request" : `Session with ${selected.team?.name || "your team"}`}</DialogTitle>
                <DialogDescription>
                  {completing ? "Confirm only if this booked call actually happened. This adds it to completed calls for earnings; it does not transfer payment." : declining ? "The team will be notified and can book a different time." : `Session ${selected.sessionNumber} · ${selected.durationMinutes} minutes`}
                </DialogDescription>
              </DialogHeader>

              {declining ? (
                <div className="space-y-2">
                  <Label htmlFor="decline-session-reason">Reason (optional)</Label>
                  <Textarea id="decline-session-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={3} />
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-2 rounded-xl bg-muted/60 p-4">
                    <SessionStatus status={selected.status} />
                    <p className="text-sm font-semibold">{format(new Date(selected.scheduledAt), "EEE, MMM d, yyyy · h:mm a O")}</p>
                  </div>
                  {selected.question && <div className="space-y-1"><h3 className="text-sm font-bold">Question or topic</h3><p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{selected.question}</p></div>}
                  {selected.notes && <div className="space-y-1"><h3 className="text-sm font-bold">Session notes</h3><p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{selected.notes}</p></div>}
                  {selected.actionItems?.length > 0 && <div className="space-y-1"><h3 className="text-sm font-bold">Action items</h3><ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{selected.actionItems.map((item, index) => <li key={index} className="break-words">{item}</li>)}</ul></div>}
                </div>
              )}

              <DialogFooter className="flex-wrap gap-2">
                {completing ? <><Button variant="outline" disabled={busy} onClick={() => setCompleting(false)}>Back</Button><Button disabled={busy} onClick={() => void finish(selected.id)}>{busy ? "Saving…" : "Confirm completion"}</Button></> : declining ? (
                  <>
                    <Button variant="outline" disabled={busy} onClick={closeSession}>Cancel</Button>
                    <Button variant="destructive" disabled={busy} onClick={() => void decline(selected.id)}>{busy ? "Declining…" : "Decline Session"}</Button>
                  </>
                ) : (
                  <>
                    <Button asChild variant="outline"><Link href={`/mentor/teams/${selected.teamId}`}>View Team</Link></Button>
                    {selected.status === "scheduled" && (
                      <>
                        <Button variant="outline" disabled={busy} onClick={() => setDeclining(true)}>Decline</Button>
                        <Button disabled={busy} onClick={() => void accept(selected.id)}><Check aria-hidden className="size-4" /> {busy ? "Accepting…" : "Accept Session"}</Button>
                      </>
                    )}
                    {selected.status === "confirmed" && Date.parse(selected.scheduledAt) + selected.durationMinutes * 60000 <= now.getTime() && <Button disabled={busy} onClick={() => setCompleting(true)}>Complete call</Button>}
                    {selected.googleMeetLink && selected.status === "confirmed" && new Date(selected.scheduledAt) >= now && (
                      <Button asChild><a href={selected.googleMeetLink} target="_blank" rel="noopener noreferrer"><Video aria-hidden className="size-4" /> Join Google Meet <ExternalLink aria-hidden className="size-3" /></a></Button>
                    )}
                  </>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function MentorCalendarPage() {
  return <ProtectedRoute portal="mentor"><MentorLayout><CalendarContent /></MentorLayout></ProtectedRoute>;
}
