"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, Check, CircleCheck, Clock3, Loader2, Search, UserMinus, Users } from "lucide-react";
import { StaffLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PortalBackLink, PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAdminRemovalRequests, useApproveRemovalRequest, useRejectRemovalRequest, type AdminMemberRemovalRequest } from "@/lib/api/hooks/use-teams";
import { useCohorts } from "@/lib/api/hooks/use-cohorts";
import { useStaffCohortStore } from "@/lib/stores/staff-cohort-store";
import { useAuthStore } from "@/lib/stores/auth-store";
import { formatUtcDeadline } from "@/lib/utc-deadline";

type Decision = "approve" | "reject";
const allCohorts = "all";
const profileLink = "font-semibold text-foreground underline decoration-border underline-offset-4 hover:text-primary hover:decoration-current focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function personName(person?: { firstName: string; lastName: string }) {
  return [person?.firstName, person?.lastName].filter(Boolean).join(" ").trim();
}

function RemovalReason({ reason }: { reason?: string }) {
  return (
    <div className="rounded-xl border bg-muted/40 px-4 py-3.5">
      <p className="text-xs font-semibold text-muted-foreground">Reason for removal</p>
      <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed">
        {reason?.trim() || "No reason provided for this earlier request."}
      </p>
    </div>
  );
}

function RemovalRequestCard({ request, onReview }: {
  request: AdminMemberRemovalRequest;
  onReview: (request: AdminMemberRemovalRequest, action: Decision, trigger: HTMLButtonElement) => void;
}) {
  const memberName = personName(request.participant);
  const teamName = request.team?.name || "View team";

  return (
    <article aria-labelledby={`removal-${request.id}-team`} className="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-3.5 sm:px-5">
        <h3 id={`removal-${request.id}-team`} className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
            <Users aria-hidden className="size-4" />
          </span>
          <Link href={`/staff/teams/${request.teamId}`} className={`${profileLink} min-w-0 break-words text-sm`}>
            {teamName}
          </Link>
        </h3>
        <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <Clock3 aria-hidden className="size-3.5" />
          <time dateTime={request.requestedAt}>{formatUtcDeadline(request.requestedAt)}</time>
        </div>
      </header>

      <div className="grid min-w-0 items-start gap-4 px-4 py-4 sm:px-5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <dl className="min-w-0 space-y-3.5">
          <div>
            <dt className="text-xs font-semibold text-muted-foreground">Member requested for removal</dt>
            <dd className="mt-1 break-words text-sm">
              <Link href={`/staff/participants/${request.participantId}`} className={profileLink}>
                {memberName || "View member profile"}
              </Link>
              {request.participant?.email && <p className="mt-0.5 break-all text-xs text-muted-foreground">{request.participant.email}</p>}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-muted-foreground">Requested by</dt>
            <dd className="mt-1 break-words text-sm">
              <Link href={`/staff/participants/${request.requestedBy}`} className={profileLink}>
                {personName(request.requester) || "View requester profile"}
              </Link>
            </dd>
          </div>
        </dl>
        <RemovalReason reason={request.reason} />
      </div>

      <footer className="flex flex-wrap justify-end gap-2 border-t bg-muted/20 px-4 py-3 sm:px-5">
        <Button size="sm" variant="outline" onClick={(event) => onReview(request, "reject", event.currentTarget)}>
          Reject
        </Button>
        <Button size="sm" variant="secondary" onClick={(event) => onReview(request, "approve", event.currentTarget)}>
          <Check aria-hidden /> Approve
        </Button>
      </footer>
    </article>
  );
}

function RemovalRequestsContent() {
  const userId = useAuthStore((state) => state.user?.id);
  const globalCohortId = useStaffCohortStore((state) => state.globalCohortId);
  const [selectedCohortId, setSelectedCohortId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [review, setReview] = useState<{ request: AdminMemberRemovalRequest; action: Decision } | null>(null);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const reviewTrigger = useRef<HTMLButtonElement | null>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);

  const selectedCohort = selectedCohortId ?? globalCohortId ?? allCohorts;
  const cohorts = useCohorts({ limit: 100 });
  const requests = useAdminRemovalRequests(selectedCohort === allCohorts ? undefined : selectedCohort);
  const approveMutation = useApproveRemovalRequest();
  const rejectMutation = useRejectRemovalRequest();
  const busy = approveMutation.isPending || rejectMutation.isPending;
  const pending = requests.data ?? [];
  const term = search.trim().toLowerCase();
  const visibleRequests = term ? pending.filter((request) => [
    request.team?.name,
    personName(request.participant),
    request.participant?.email,
    personName(request.requester),
  ].some((value) => value?.toLowerCase().includes(term))) : pending;

  function openReview(request: AdminMemberRemovalRequest, action: Decision, trigger: HTMLButtonElement) {
    reviewTrigger.current = trigger;
    setNotes("");
    setError("");
    setReview({ request, action });
  }

  async function confirmReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review || !userId || busy) return;
    const mutation = review.action === "approve" ? approveMutation : rejectMutation;
    setError("");
    try {
      await mutation.mutateAsync({ requestId: review.request.id, resolvedBy: userId, notes: notes.trim() || undefined });
      reviewTrigger.current = null;
      setReview(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the decision. Try again.");
    }
  }

  const isApproval = review?.action === "approve";
  const memberName = personName(review?.request.participant) || "the member";
  const teamName = review?.request.team?.name || "the team";

  return (
    <StaffLayout>
      <div className="mx-auto w-full max-w-6xl space-y-5">
        <div className="space-y-3">
          <nav aria-label="Team requests navigation" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <PortalBackLink href="/staff/teams">Back to teams</PortalBackLink>
            <Button asChild variant="outline" size="sm">
              <Link href="/staff/teams/deadline-requests">Deadline extensions <ArrowRight aria-hidden /></Link>
            </Button>
          </nav>
          <PortalPageHeader title="Member removal requests" />
        </div>

        <div className="grid items-end gap-4 rounded-2xl border bg-card px-4 py-3.5 sm:grid-cols-[minmax(11rem,1fr)_minmax(0,2fr)] sm:px-5">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="removal-cohort">Cohort</Label>
            <Select value={selectedCohort} onValueChange={(value) => { setSelectedCohortId(value); setSearch(""); }}>
              <SelectTrigger id="removal-cohort" disabled={cohorts.isLoading}>
                <SelectValue placeholder="Select cohort" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={allCohorts}>All cohorts</SelectItem>
                {cohorts.data?.data.map((cohort) => <SelectItem key={cohort.id} value={cohort.id}>{cohort.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {cohorts.isError && (
              <Button variant="link" size="sm" className="h-auto p-0" onClick={() => void cohorts.refetch()}>Retry loading cohorts</Button>
            )}
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="removal-search">Search requests</Label>
            <div className="relative">
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input id="removal-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Team, name, or member email" className="pl-9" />
            </div>
          </div>
        </div>

        <section aria-labelledby="pending-removal-requests" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="pending-removal-requests" ref={listHeading} tabIndex={-1} className="rounded-sm text-base font-bold tracking-tight focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              Pending requests
            </h2>
            {requests.isSuccess && (
              <p aria-live="polite" className="text-xs tabular-nums text-muted-foreground">
                {term ? `${visibleRequests.length} of ${pending.length}` : pending.length}
                {" "}{pending.length === 1 ? "request" : "requests"}
              </p>
            )}
          </div>
          {requests.isLoading ? (
            <PortalPageState loading title="Loading removal requests…" />
          ) : requests.isError ? (
            <PortalPageState icon={UserMinus} title="Could not load removal requests" retry={() => void requests.refetch()} />
          ) : !pending.length ? (
            <PortalPageState icon={CircleCheck} title="No pending requests" />
          ) : !visibleRequests.length ? (
            <PortalPageState icon={Search} title="No matching requests" action={<Button variant="outline" size="sm" onClick={() => setSearch("")}>Clear search</Button>} />
          ) : (
            <ul className="space-y-3">
              {visibleRequests.map((request) => <li key={request.id}><RemovalRequestCard request={request} onReview={openReview} /></li>)}
            </ul>
          )}
        </section>
      </div>

      <Dialog open={!!review} onOpenChange={(open) => { if (!open && !busy) setReview(null); }}>
        <DialogContent
          className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl sm:p-6"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (reviewTrigger.current?.isConnected ? reviewTrigger.current : listHeading.current)?.focus();
          }}
        >
          <DialogHeader className="text-left">
            <DialogTitle>{isApproval ? "Approve removal request" : "Reject removal request"}</DialogTitle>
            <DialogDescription>
              {isApproval
                ? `${memberName} will be removed from ${teamName} and notified.`
                : `${memberName} will remain on ${teamName}.`}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={confirmReview} className="min-w-0 space-y-4">
            <RemovalReason reason={review?.request.reason} />
            <div className="space-y-1.5">
              <Label htmlFor="removal-decision-notes">{isApproval ? "Decision notes (optional)" : "Reason for rejection (optional)"}</Label>
              <Textarea id="removal-decision-notes" rows={3} maxLength={500} value={notes} onChange={(event) => setNotes(event.target.value)} disabled={busy} />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setReview(null)}>Cancel</Button>
              <Button type="submit" variant={isApproval ? "destructive" : "default"} disabled={busy || !userId}>
                {busy && <Loader2 aria-hidden className="motion-safe:animate-spin" />}
                {busy ? "Saving…" : isApproval ? "Approve removal" : "Reject request"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </StaffLayout>
  );
}

export default function RemovalRequestsPage() {
  return (
    <ProtectedRoute portal="staff">
      <RemovalRequestsContent />
    </ProtectedRoute>
  );
}
