"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { format, isValid } from "date-fns";
import {
  ArrowRight,
  ArrowUpRight,
  Calendar,
  ChevronRight,
  Clock,
  ListFilter,
  Loader2,
  Search,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { ParticipantLayout } from "@/components/layouts";
import { MentorAccessNotice } from "@/components/mentors/mentor-access-notice";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  MENTOR_CAPABILITY_LABELS,
  useBrowseMentors,
  useClaimMentor,
  useReleaseClaim,
  useSwapMentor,
  useTeamClaimStatus,
  type MentorBrowseItem,
  type MentorCapability,
  type MentorClaim,
} from "@/lib/api/hooks/use-mentors";
import { useCurrentParticipant } from "@/lib/api/hooks/use-participants";
import { useMyTeam } from "@/lib/api/hooks/use-teams";
import { useDebounce } from "@/lib/hooks/use-debounce";

const CAPABILITIES = Object.entries(MENTOR_CAPABILITY_LABELS) as [MentorCapability, string][];
const SESSIONS_PER_CLAIM = 3;

type MentorSelection = { action: "claim" | "swap"; mentor: MentorBrowseItem };

function MentorCard({ mentor, action, onSelect }: {
  mentor: MentorBrowseItem;
  action: MentorSelection["action"];
  onSelect: (mentor: MentorBrowseItem, trigger: HTMLButtonElement) => void;
}) {
  const titleId = useId();
  const name = `${mentor.firstName} ${mentor.lastName}`;
  const affiliation = [mentor.title, mentor.company].filter(Boolean).join(" · ");
  const capabilities = mentor.capabilities ?? [];
  const expertise = mentor.expertise ?? [];
  const hiddenTags = Math.max(0, capabilities.length - 3) + Math.max(0, expertise.length - 3);

  return (
    <article aria-labelledby={titleId} className="flex h-full min-w-0 flex-col gap-4 rounded-2xl border bg-card p-4 shadow-sm motion-safe:transition-colors hover:border-sidebar-accent-foreground/50 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <Avatar aria-hidden="true" className="size-11 border">
            <AvatarImage src={mentor.profileImageUrl} alt="" className="object-cover" />
            <AvatarFallback className="bg-accent text-sm font-semibold text-sidebar-accent-foreground">{mentor.firstName[0]}{mentor.lastName[0]}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <h3 id={titleId} className="text-base leading-snug font-semibold [overflow-wrap:anywhere]">{name}</h3>
            {affiliation && <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{affiliation}</p>}
          </div>
        </div>
        <Badge variant="outline" className={mentor.isAvailable ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/45 dark:text-emerald-300" : "text-muted-foreground"}>
          {mentor.isAvailable ? `${mentor.availableClaimSlots} team ${mentor.availableClaimSlots === 1 ? "spot" : "spots"}` : "Team capacity reached"}
        </Badge>
      </div>

      {mentor.bio && <p className="line-clamp-3 text-sm leading-relaxed text-sidebar-foreground [overflow-wrap:anywhere]">{mentor.bio}</p>}

      {(capabilities.length > 0 || expertise.length > 0) && <div className="flex flex-wrap gap-1.5">
        {capabilities.slice(0, 3).map(capability => <Badge variant="secondary" key={capability}>{MENTOR_CAPABILITY_LABELS[capability]}</Badge>)}
        {expertise.slice(0, 3).map((item, index) => <Badge variant="outline" className="max-w-full whitespace-normal [overflow-wrap:anywhere]" key={`${index}-${item}`}>{item}</Badge>)}
        {hiddenTags > 0 && <span className="self-center text-xs text-muted-foreground">+{hiddenTags} more</span>}
      </div>}

      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {action === "claim" && <Link href={`/participant/mentors/${mentor.id}`} aria-label={`View profile for ${name}`} className="inline-flex items-center gap-1 rounded text-sm font-semibold text-sidebar-accent-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2">
            View profile <ChevronRight aria-hidden="true" className="size-4" />
          </Link>}
          {mentor.linkedinUrl && <a href={mentor.linkedinUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded text-sm font-medium text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2">
            LinkedIn <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </a>}
        </div>
        <Button type="button" variant="outline" size="sm" participantWrite className="ml-auto" disabled={!mentor.isAvailable} onClick={event => onSelect(mentor, event.currentTarget)}>
          {action === "swap" ? "Swap to" : "Claim Mentor"}
        </Button>
      </div>
    </article>
  );
}

function CurrentClaimCard({ claim, canSwap, onSwap, onRelease }: {
  claim: MentorClaim;
  canSwap: boolean;
  onSwap: () => void;
  onRelease: (trigger: HTMLButtonElement) => void;
}) {
  const mentor = claim.mentor;
  const booked = claim.bookedSessionCount ?? 0;
  const completed = Math.min(SESSIONS_PER_CLAIM, claim.sessionCount ?? 0);
  const mentorName = mentor ? `${mentor.firstName} ${mentor.lastName}` : "Mentor reserved";
  const affiliation = [mentor?.title, mentor?.company].filter(Boolean).join(" · ");
  const expiresAt = new Date(claim.expiresAt);

  return (
    <section aria-label="Your team’s mentor" className="relative isolate overflow-hidden rounded-2xl border border-rose-200/80 bg-card p-5 shadow-sm sm:p-7 dark:border-rose-900/60">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,var(--accent),transparent_72%)]" />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(14rem,19rem)] lg:items-start">
        <div className="min-w-0 space-y-4">
          <div className="flex min-w-0 items-start gap-3">
            <Avatar aria-hidden="true" className="size-12 border sm:size-14">
              <AvatarImage src={mentor?.profileImageUrl} alt="" className="object-cover" />
              <AvatarFallback className="bg-accent font-semibold text-sidebar-accent-foreground">{mentor ? `${mentor.firstName[0]}${mentor.lastName[0]}` : <UserRound className="size-5" />}</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <h2 className="text-xl font-bold tracking-tight [overflow-wrap:anywhere] sm:text-2xl">{mentorName}</h2>
              {affiliation && <p className="mt-1 text-sm text-sidebar-foreground [overflow-wrap:anywhere]">{affiliation}</p>}
            </div>
          </div>
          {!!mentor?.capabilities?.length && <div className="flex flex-wrap gap-1.5">
            {mentor.capabilities.map(capability => <Badge key={capability} variant="secondary">{MENTOR_CAPABILITY_LABELS[capability]}</Badge>)}
          </div>}
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild className="min-h-11 rounded-lg bg-[#cf002d] hover:bg-[#b60027] motion-reduce:transition-none">
              <Link href="/participant/mentors/sessions"><Calendar aria-hidden="true" />{booked === 0 ? "Book First Session" : "Manage Sessions"}<ArrowRight aria-hidden="true" /></Link>
            </Button>
            {canSwap && <Button variant="outline" className="min-h-11" participantWrite onClick={onSwap}>Swap Mentor</Button>}
            <Button variant="ghost" participantWrite onClick={event => onRelease(event.currentTarget)}>Release mentor</Button>
          </div>
        </div>

        <div className="min-w-0 space-y-3 rounded-xl border bg-background/90 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-1">
            <h3 className="font-semibold">Session progress</h3>
            <span className="text-sm tabular-nums text-sidebar-foreground">{completed}/{SESSIONS_PER_CLAIM} completed</span>
          </div>
          <Progress aria-label="Mentoring sessions completed" aria-valuetext={`${completed} of ${SESSIONS_PER_CLAIM} sessions completed`} value={completed * 100 / SESSIONS_PER_CLAIM} className="h-1.5 motion-reduce:[&>div]:transition-none" />
          <p className="text-sm font-medium text-sidebar-foreground">{booked} booked</p>
          {booked === 0 && isValid(expiresAt) && <p className="flex items-start gap-1.5 border-t pt-3 text-sm leading-relaxed text-muted-foreground">
            <Clock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" />
            <span>Book the first session by <time dateTime={claim.expiresAt} className="font-semibold text-foreground">{format(expiresAt, "MMM d, yyyy")}</time> to keep your reservation.</span>
          </p>}
          {claim.swapUsed && <p className="text-sm text-muted-foreground">Your team has used its one mentor swap.</p>}
        </div>
      </div>
    </section>
  );
}

function MentorDirectory({ cohortId, currentMentorId, onSelect, onCancel }: {
  cohortId: string;
  currentMentorId?: string;
  onSelect: (selection: MentorSelection, trigger: HTMLButtonElement) => void;
  onCancel?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [capability, setCapability] = useState<MentorCapability | "all">("all");
  const debouncedSearch = useDebounce(search.trim(), 300);
  const query = useBrowseMentors({
    cohortId,
    search: debouncedSearch || undefined,
    capabilities: capability === "all" ? undefined : [capability],
  });
  const mentors = query.data?.data ?? [];
  const action = currentMentorId ? "swap" : "claim";
  const visibleMentors = currentMentorId ? mentors.filter(mentor => mentor.id !== currentMentorId && mentor.isAvailable) : mentors;
  const searching = query.isFetching || debouncedSearch !== search.trim();
  const hasFilters = !!search || capability !== "all";

  return (
    <section aria-labelledby="mentor-directory-title" className="space-y-4">
      <div className="rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 id="mentor-directory-title" className="text-lg font-semibold tracking-tight sm:text-xl">{action === "swap" ? "Choose a new mentor" : "Browse mentors"}</h2>
          {onCancel && <Button variant="ghost" size="sm" onClick={onCancel}>Cancel swap</Button>}
          {!query.isError && <p role="status" className="text-sm font-medium text-muted-foreground">
            {searching ? "Searching mentors…" : `${visibleMentors.length} ${visibleMentors.length === 1 ? "mentor" : "mentors"} shown`}
          </p>}
        </div>

        <div className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(11rem,15rem)_auto]">
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" aria-label="Search mentors" placeholder="Search by name or company..." className="pl-9" value={search} onChange={event => setSearch(event.target.value)} />
          </div>
          <Select value={capability} onValueChange={value => setCapability(value as MentorCapability | "all")}>
            <SelectTrigger aria-label="Filter by capability" className="min-w-0 gap-2 [&>span]:mr-auto">
              <ListFilter aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /><SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All capabilities</SelectItem>
              {CAPABILITIES.map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
          {hasFilters && <Button variant="ghost" className="h-11 justify-self-start" onClick={() => { setSearch(""); setCapability("all"); }}>Clear filters</Button>}
        </div>
      </div>

      <div aria-busy={searching}>
        {query.isError ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5">
            <p className="text-sm">Could not load the mentor directory.</p>
            <Button variant="outline" onClick={() => void query.refetch()}>Try again</Button>
          </div>
        ) : visibleMentors.length > 0 ? (
          <ul className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {visibleMentors.map(mentor => <li key={mentor.id} className="min-w-0">
              <MentorCard mentor={mentor} action={action} onSelect={(mentor, trigger) => onSelect({ action, mentor }, trigger)} />
            </li>)}
          </ul>
        ) : searching ? (
          <div aria-hidden="true" className="grid gap-4 lg:grid-cols-2">
            {[1, 2].map(index => <div key={index} className="space-y-3 rounded-2xl border bg-card p-5 motion-safe:animate-pulse">
              <div className="size-10 rounded-full bg-muted" /><div className="h-4 w-1/2 rounded bg-muted" /><div className="h-3 w-4/5 rounded bg-muted" />
            </div>)}
          </div>
        ) : (
          <div className="rounded-2xl border bg-card p-6 text-center sm:p-8">
            <UserRound aria-hidden="true" className="mx-auto size-6 text-muted-foreground" />
            <h3 className="mt-3 font-semibold">{hasFilters ? "No mentors match your filters" : "No mentors available"}</h3>
            {hasFilters && <p className="mt-1.5 text-sm text-muted-foreground">Try another name or choose a different capability.</p>}
          </div>
        )}
      </div>
    </section>
  );
}

function MentorBrowseContent() {
  const participantQuery = useCurrentParticipant();
  const participant = participantQuery.data;
  const teamQuery = useMyTeam(participant?.id || "");
  const status = useTeamClaimStatus();
  const [choosingReplacement, setChoosingReplacement] = useState(false);
  const [selection, setSelection] = useState<MentorSelection | null>(null);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const actionTrigger = useRef<HTMLButtonElement | null>(null);

  const claimMutation = useClaimMentor();
  const swapMutation = useSwapMentor();
  const releaseMutation = useReleaseClaim();

  if (participantQuery.isLoading || teamQuery.isLoading || status.isLoading) {
    return <ParticipantLayout><p role="status" className="flex items-center gap-2 rounded-2xl border bg-card p-5 text-sm text-muted-foreground"><Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />Checking mentor access…</p></ParticipantLayout>;
  }

  if (!participant || (teamQuery.isError && teamQuery.data === undefined)) {
    return <ParticipantLayout><MentorAccessNotice error retry={() => participant ? teamQuery.refetch() : participantQuery.refetch()} /></ParticipantLayout>;
  }

  if (!teamQuery.data) {
    return (
      <ParticipantLayout>
        <section className="max-w-2xl space-y-4 rounded-2xl border bg-card p-5 shadow-sm sm:p-7">
          <span className="grid size-10 place-items-center rounded-lg border bg-muted/50 text-muted-foreground"><UserRound aria-hidden="true" className="size-5" /></span>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Join a team to find a mentor</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">Your team can choose a mentor once ATF approves your proposal.</p>
          <Button asChild className="min-h-11 rounded-lg bg-[#cf002d] hover:bg-[#b60027]"><Link href="/participant/team">Go to Team Page <ArrowRight aria-hidden="true" /></Link></Button>
        </section>
      </ParticipantLayout>
    );
  }

  if (status.isError || status.data?.mentorClaimUnlocked !== true) {
    return <ParticipantLayout><MentorAccessNotice reason={status.data?.unlockingStageReason} error={status.isError} retry={status.refetch} /></ParticipantLayout>;
  }

  const currentClaim = status.data.hasClaim ? status.data.claim : undefined;
  const swapping = selection?.action === "swap";
  const selectionMutation = swapping ? swapMutation : claimMutation;

  function selectMentor(nextSelection: MentorSelection, trigger: HTMLButtonElement) {
    actionTrigger.current = trigger;
    if (nextSelection.action === "swap") swapMutation.reset();
    else claimMutation.reset();
    setSelection(nextSelection);
  }

  function restoreActionFocus(event: Event) {
    if (!actionTrigger.current?.isConnected) return;
    event.preventDefault();
    actionTrigger.current.focus();
  }

  function confirmSelection() {
    if (!selection) return;
    const { action, mentor } = selection;
    if (action === "swap") {
      swapMutation.mutate({ newMentorId: mentor.id }, {
        onSuccess: () => {
          toast.success(`Swapped to ${mentor.firstName} ${mentor.lastName}.`);
          setSelection(null);
          setChoosingReplacement(false);
        },
      });
    } else {
      claimMutation.mutate({ mentorId: mentor.id }, {
        onSuccess: () => {
          toast.success(`${mentor.firstName} ${mentor.lastName} is now your team’s mentor.`);
          setSelection(null);
        },
      });
    }
  }

  return (
    <ParticipantLayout>
      <div className="space-y-5 pb-8 sm:space-y-6 sm:pb-10">
        <header className="space-y-1.5 pt-1 sm:pt-3">
          <h1 className="text-2xl font-bold tracking-tight sm:text-4xl">{currentClaim ? "Your Mentor" : "Find a Mentor"}</h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            {currentClaim ? "Book and manage your team’s mentoring sessions." : "Find a mentor with the skills your team needs. Each team can book three sessions."}
          </p>
        </header>

        {currentClaim ? (
          <>
            <CurrentClaimCard claim={currentClaim} canSwap={status.data.canSwap && !choosingReplacement} onSwap={() => setChoosingReplacement(true)} onRelease={trigger => { actionTrigger.current = trigger; releaseMutation.reset(); setReleaseOpen(true); }} />
            {choosingReplacement && status.data.canSwap && <MentorDirectory cohortId={participant.cohortId} currentMentorId={currentClaim.mentorId} onSelect={selectMentor} onCancel={() => { setChoosingReplacement(false); setSelection(null); }} />}
          </>
        ) : <MentorDirectory cohortId={participant.cohortId} onSelect={selectMentor} />}

        <Dialog open={!!selection} onOpenChange={open => { if (!open && !selectionMutation.isPending) setSelection(null); }}>
          <DialogContent onCloseAutoFocus={restoreActionFocus} className="max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-2xl motion-reduce:animate-none">
            <DialogHeader className="text-left">
              <DialogTitle>{swapping ? "Swap Mentor" : "Claim Mentor"}</DialogTitle>
              <DialogDescription>{swapping ? "Switch your team’s mentor to" : "Reserve mentoring sessions for your team with"} <strong>{selection?.mentor.firstName} {selection?.mentor.lastName}</strong>.</DialogDescription>
            </DialogHeader>
            {swapping ? (
              <p className="rounded-xl border bg-muted/50 p-3 text-sm text-sidebar-foreground">Remaining sessions transfer to your new mentor. You can swap mentors once.</p>
            ) : (
              <div className="space-y-3 rounded-xl border bg-muted/50 p-4 text-sm text-sidebar-foreground">
                <p>You can book three mentoring sessions through Google Meet. Calendar invites are included.</p>
                <p>Book your first session within 14 days to keep your reservation.</p>
                <p>Your team can switch mentors once after completing its first session.</p>
              </div>
            )}
            {selectionMutation.isError && <p role="alert" className="text-sm text-destructive">{selectionMutation.error.message || "Could not save your mentor selection. Please try again."}</p>}
            <DialogFooter>
              <Button variant="outline" disabled={selectionMutation.isPending} onClick={() => setSelection(null)}>Cancel</Button>
              <Button participantWrite disabled={selectionMutation.isPending} onClick={confirmSelection}>
                {selectionMutation.isPending && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
                {swapping ? "Confirm Swap" : "Confirm Claim"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={releaseOpen} onOpenChange={open => { if (!releaseMutation.isPending) setReleaseOpen(open); }}>
          <DialogContent onCloseAutoFocus={restoreActionFocus} className="rounded-2xl motion-reduce:animate-none">
            <DialogHeader className="text-left">
              <DialogTitle>Release Mentor</DialogTitle>
              <DialogDescription>Releasing your mentor cancels any scheduled sessions. Your team can then choose another mentor.</DialogDescription>
            </DialogHeader>
            {releaseMutation.isError && <p role="alert" className="text-sm text-destructive">{releaseMutation.error.message || "Could not release your mentor. Please try again."}</p>}
            <DialogFooter>
              <Button variant="outline" disabled={releaseMutation.isPending} onClick={() => setReleaseOpen(false)}>Keep Mentor</Button>
              <Button variant="destructive" disabled={releaseMutation.isPending} onClick={() => releaseMutation.mutate(undefined, {
                onSuccess: () => { toast.success("Mentor released."); setReleaseOpen(false); setChoosingReplacement(false); },
              })}>
                {releaseMutation.isPending && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />} Release Mentor
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </ParticipantLayout>
  );
}

export default function MentorsPage() {
  return <ProtectedRoute portal="participant"><MentorBrowseContent /></ProtectedRoute>;
}
