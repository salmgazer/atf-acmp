"use client";
import { TeamRecruitmentControl } from "@/components/teams/team-recruitment-control";
import { useTeamWorkflow } from "@/lib/api/hooks/use-team-workflow";

import { TeamEligibility } from "@/components/teams/team-eligibility";
import { TeamBriefPreferenceControl } from "@/components/teams/team-brief-preference";
import { ParticipantProfileButton } from "@/components/teams/participant-profile-button";
import { useState } from "react";
import Link from "next/link";
import { ParticipantLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  useMyTeam,
  useCreateTeam,
  useUpdateTeam,
  useLeaveTeam,
  useSendInvitation,
  useTeamInvitations,
  useCancelInvitation,
  useSearchAvailableParticipants,
  useMyInvitations,
  useAcceptInvitation,
  useDeclineInvitation,
  useJoinTeamByCode,
  useOpenTeams,
  useConfirmPendingMember,
  useDeclinePendingMember,
  useRequestMemberRemoval,
  type Team,
  type TeamMember,
  type TeamInvitation,
  type TeamRole,
} from "@/lib/api/hooks/use-teams";
import { useCurrentParticipant } from "@/lib/api/hooks/use-participants";
import {
  Users,
  ArrowUpRight,
  Plus,
  Crown,
  Star,
  User,
  Search,
  Send,
  X,
  Check,
  Clock,
  Loader2,
  Settings,
  LogOut,
  Copy,
  FileText,
  Building2,
  MapPin,
  Hash,
  UserPlus,
  ChevronRight,
  UserMinus,
  AlertCircle,
  Github,
  Info,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { useDebounce } from "@/lib/hooks/use-debounce";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const roleConfig: Record<TeamRole, { label: string; icon: typeof Crown; color: string }> = {
  lead: { label: "Lead", icon: Crown, color: "text-yellow-600" },
  co_lead: { label: "Co-Lead", icon: Star, color: "text-blue-600" },
  member: { label: "Member", icon: User, color: "text-muted-foreground" },
};

function MemberCard({ 
  member, 
  isCurrentUser,
  canRemove,
  onRemove,
  isRemoving,
}: { 
  member: TeamMember; 
  isCurrentUser: boolean;
  canRemove?: boolean;
  onRemove?: () => void;
  isRemoving?: boolean;
}) {
  const config = roleConfig[member.role];
  const RoleIcon = config.icon;

  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 py-3 min-[400px]:grid-cols-[auto_minmax(0,1fr)_auto]">
      <Avatar className="size-10 shrink-0 border">
        <AvatarImage src={member.participant.profileImageUrl} alt="" />
        <AvatarFallback className={cn("text-sm font-semibold", isCurrentUser && "bg-accent text-sidebar-accent-foreground")}>
          {member.participant.firstName?.[0]}{member.participant.lastName?.[0]}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold [overflow-wrap:anywhere]">{member.participant.firstName} {member.participant.lastName}</span>
          {isCurrentUser && <Badge variant="secondary">You</Badge>}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><RoleIcon aria-hidden="true" className={cn("size-3.5 shrink-0", config.color)} />{config.label}</span>
          {member.participant.country && <span className="inline-flex items-center gap-1"><MapPin aria-hidden="true" className="size-3.5 shrink-0" />{member.participant.country}</span>}
        </div>
      </div>
      {!isCurrentUser && (
        <div className="col-start-2 flex flex-wrap items-center gap-1 min-[400px]:col-start-auto">
          <ParticipantProfileButton participantId={member.participantId} name={`${member.participant.firstName} ${member.participant.lastName}`} />
          {canRemove && (
            <Button
              variant="ghost"
              size="icon"
              participantWrite
              className="text-destructive hover:text-destructive"
              onClick={onRemove}
              disabled={isRemoving}
              aria-label={`Request removal of ${member.participant.firstName} ${member.participant.lastName}`}
            >
              {isRemoving ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <UserMinus aria-hidden="true" />}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function TeamDashboard({
  team,
  participantId,
}: {
  team: Team;
  participantId: string;
}) {
  const [showInviteDialog, setShowInviteDialog] = useState(false);
  const [showSettingsDialog, setShowSettingsDialog] = useState(false);
  const [showLeaveDialog, setShowLeaveDialog] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [removingMemberId, setRemovingMemberId] = useState<string | null>(null);
  const [removalTarget, setRemovalTarget] = useState<TeamMember | null>(null);
  const [removalReason, setRemovalReason] = useState("");
  const [removalError, setRemovalError] = useState<string | null>(null);

  const currentMember = team.members.find((m) => m.participantId === participantId);
  const isLeadOrCoLead = currentMember?.role === "lead" || currentMember?.role === "co_lead";
  const isLead = currentMember?.role === "lead";

  // Filter confirmed and pending members
  const confirmedMembers = team.members.filter((m) => m.status === "confirmed");
  const pendingMembers = team.members.filter((m) => m.status === "pending");
  const canDeleteOwnTeam = isLead && team.members.length === 1 && currentMember?.status === "confirmed"
    && team.status === "forming" && !team.registeredAt && !team.challengeStartedAt && !team.briefId;
  const canLeave = !isLead || canDeleteOwnTeam;
  const leaveLabel = isLead ? "Delete team and leave" : "Leave Team";
  
  // Check if team is full (only count confirmed members against max size from cohort)
  const isTeamFull = team.cohort?.teamSizeMax ? confirmedMembers.length >= Math.min(5, team.cohort.teamSizeMax) : false;

  const leaveMutation = useLeaveTeam();
  const confirmMutation = useConfirmPendingMember();
  const declineMutation = useDeclinePendingMember();
  const removalMutation = useRequestMemberRemoval();

  const copyInviteCode = async () => {
    try {
      await navigator.clipboard.writeText(team.inviteCode);
      toast.success("Invite code copied!");
    } catch {
      toast.error("Could not copy the invite code. Select and copy it from the page.");
    }
  };

  const handleLeave = async () => {
    setLeaveError(null);
    try {
      await leaveMutation.mutateAsync({ teamId: team.id, participantId });
      setShowLeaveDialog(false);
    } catch (error) {
      setLeaveError(error instanceof Error ? error.message : "Could not leave the team. Please try again.");
    }
  };

  const handleConfirmMember = async (memberId: string) => {
    await confirmMutation.mutateAsync({
      teamId: team.id,
      memberId,
      confirmedBy: participantId,
    });
  };

  const handleDeclineMember = async (memberId: string) => {
    await declineMutation.mutateAsync({
      teamId: team.id,
      memberId,
      declinedBy: participantId,
    });
  };

  const handleRemoveMember = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!removalTarget) return;
    const reason = removalReason.trim();
    setRemovalError(null);
    if (!reason) { setRemovalError("A reason for removing this member is required."); return; }
    if (reason.length > 500) { setRemovalError("The removal reason must be 500 characters or fewer."); return; }
    const memberParticipantId = removalTarget.participantId;
    setRemovingMemberId(memberParticipantId);
    try {
      await removalMutation.mutateAsync({
        teamId: team.id,
        participantId: memberParticipantId,
        requestedBy: participantId,
        reason,
      });
      setRemovalTarget(null);
      setRemovalReason("");
    } catch (error) {
      setRemovalError(error instanceof Error ? error.message : "Could not submit the removal request. Please try again.");
    } finally {
      setRemovingMemberId(null);
    }
  };

  const briefId = team.briefId || team.brief?.id;
  const canInvite = isLeadOrCoLead && !isTeamFull && team.recruitmentOpen !== false;

  return (
    <div className="space-y-5 pb-8 sm:space-y-6 sm:pb-10">
      <header className="relative isolate overflow-hidden rounded-2xl border border-rose-200/80 bg-card p-5 shadow-sm sm:p-7 dark:border-rose-900/60">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,var(--accent),transparent_72%)]" />
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-full space-y-2 sm:basis-0">
            <p className="text-sm font-semibold text-sidebar-foreground">Your team</p>
            <h1 className="text-2xl font-bold tracking-tight [overflow-wrap:anywhere] sm:text-4xl">{team.name}</h1>
            <div className="flex flex-wrap items-center gap-2 text-sm text-sidebar-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Users aria-hidden="true" className="size-4" />
                {confirmedMembers.length} confirmed {confirmedMembers.length === 1 ? "member" : "members"}
              </span>
              {pendingMembers.length > 0 && <Badge variant="outline" className="bg-card">{pendingMembers.length} pending</Badge>}
              {currentMember && <Badge variant="secondary">{roleConfig[currentMember.role].label}</Badge>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canInvite && <Button participantWrite className="min-h-11 rounded-lg bg-[#cf002d] hover:bg-[#b60027]" onClick={() => setShowInviteDialog(true)}>
              <Plus aria-hidden="true" /> Invite
            </Button>}
            {isLeadOrCoLead && <Button variant="outline" className="min-h-11 rounded-lg" onClick={() => setShowSettingsDialog(true)}>
              <Settings aria-hidden="true" /> Team settings
            </Button>}
          </div>
        </div>
        {team.description && <p className="mt-3 max-w-3xl text-sm leading-relaxed text-sidebar-foreground [overflow-wrap:anywhere]">{team.description}</p>}
        {!team.registeredAt && <a className="mt-3 inline-flex items-center gap-1 rounded text-sm font-semibold text-sidebar-accent-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2" href="#team-eligibility">Check registration requirements <ChevronRight aria-hidden="true" className="size-4" /></a>}
      </header>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(17rem,21rem)] xl:gap-5">
        <div className="min-w-0 space-y-4 xl:space-y-5">
          {/* Pending Join Requests - Only for team leads */}
          {isLeadOrCoLead && pendingMembers.length > 0 && (
            <section aria-labelledby="team-join-requests" className="space-y-3 rounded-2xl border border-amber-300/70 bg-card p-4 shadow-sm sm:p-5 dark:border-amber-900/70">
              <div className="flex items-center gap-2">
                <AlertCircle aria-hidden="true" className="size-5 shrink-0 text-amber-700 dark:text-amber-400" />
                <h2 id="team-join-requests" className="text-lg font-semibold tracking-tight">Pending Join Requests ({pendingMembers.length})</h2>
              </div>
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">Applicants and ATF suggestions remain pending until you approve them. They are not confirmed team members.</p>
                {pendingMembers.map((member) => (
                  <div
                    key={member.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-amber-50/65 p-3 dark:bg-amber-950/20"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar className="size-10 shrink-0 border">
                        <AvatarImage src={member.participant.profileImageUrl} alt="" />
                        <AvatarFallback className="text-sm font-semibold">{member.participant.firstName?.[0]}{member.participant.lastName?.[0]}</AvatarFallback>
                      </Avatar>
                      <div>
                        <p className="font-semibold [overflow-wrap:anywhere]">
                          {member.participant.firstName} {member.participant.lastName}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                          <MapPin aria-hidden="true" className="size-3.5 shrink-0" />
                          <span>{member.participant.country}</span>
                          <span>•</span>
                          <span>Requested {formatDistanceToNow(new Date(member.joinedAt), { addSuffix: true })}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <ParticipantProfileButton participantId={member.participantId} name={`${member.participant.firstName} ${member.participant.lastName}`} />
                      <Button participantWrite
                        size="sm"
                        onClick={() => handleConfirmMember(member.id)}
                        disabled={confirmMutation.isPending || declineMutation.isPending}
                      >
                        {confirmMutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <>
                            <Check className="h-4 w-4 mr-1" />
                            Approve
                          </>
                        )}
                      </Button>
                      <Button participantWrite
                        size="sm"
                        variant="outline"
                        onClick={() => handleDeclineMember(member.id)}
                        disabled={confirmMutation.isPending || declineMutation.isPending}
                      >
                        {declineMutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <>
                            <X className="h-4 w-4 mr-1" />
                            Decline
                          </>
                        )}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section aria-labelledby="team-roster-heading" className="rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
            <h2 id="team-roster-heading" className="text-lg font-semibold tracking-tight">Team Members</h2>
            <ul className="mt-2 divide-y">
              {confirmedMembers
                .sort((a, b) => {
                  const order = { lead: 0, co_lead: 1, member: 2 };
                  return order[a.role] - order[b.role];
                })
                .map(member => (
                  <MemberCard
                    key={member.id}
                    member={member}
                    isCurrentUser={member.participantId === participantId}
                    canRemove={isLeadOrCoLead && member.role !== "lead"}
                    onRemove={() => { setRemovalTarget(member); setRemovalReason(""); setRemovalError(null); }}
                    isRemoving={removingMemberId === member.participantId}
                  />
                ))}
            </ul>
          </section>

          {isLeadOrCoLead && <PendingInvitations teamId={team.id} participantId={participantId} />}
          <div id="team-eligibility" tabIndex={-1} className="scroll-mt-4">
            <TeamEligibility team={team} canManage={isLeadOrCoLead} />
          </div>
        </div>

        <div className="min-w-0 space-y-4 xl:space-y-5">
          <TeamRecruitmentControl team={team} isLead={isLead && currentMember?.status === "confirmed"} />
          {!isTeamFull && team.recruitmentOpen !== false && (
            <section className="space-y-2 rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
              <h2 className="flex items-center gap-2 font-semibold"><Hash aria-hidden="true" className="size-4 text-muted-foreground" />Invite Code</h2>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <code className="select-all rounded-lg border bg-muted/50 px-3 py-2 font-mono text-base font-bold tracking-wider">{team.inviteCode}</code>
                <Button variant="outline" size="sm" onClick={copyInviteCode}><Copy aria-hidden="true" /> Copy</Button>
              </div>
              <p className="text-sm text-muted-foreground">Share this code so others can request to join your team.</p>
            </section>
          )}

          <section aria-labelledby="team-project-heading" className="divide-y rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
            <div className="space-y-3 pb-4">
              <h2 id="team-project-heading" className="text-lg font-semibold tracking-tight">Team project</h2>
              <div className="space-y-1.5">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-sidebar-foreground"><FileText aria-hidden="true" className="size-4 text-muted-foreground" />{briefId && team.briefPreference === "own" ? "Team brief" : "Assigned brief"}</h3>
                {briefId ? (
                  <Link href={`/participant/briefs/${briefId}`} className="inline-flex items-start gap-2 rounded text-sm font-semibold text-sidebar-accent-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2">
                    <span className="[overflow-wrap:anywhere]">{team.brief?.title || "View Brief"}</span><ArrowUpRight aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  </Link>
                ) : <p className="text-sm text-muted-foreground">{team.briefPreference === "own" ? "Your team plans to create its own brief." : "No brief assigned yet."}</p>}
                {team.brief?.organization && <p className="flex items-start gap-1.5 text-sm text-muted-foreground"><Building2 aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /><span className="[overflow-wrap:anywhere]">{team.brief.organization.name}</span></p>}
              </div>
            </div>
            <div className="space-y-2 pt-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-sidebar-foreground"><Github aria-hidden="true" className="size-4 text-muted-foreground" />GitHub Repository</h3>
              {team.githubRepoUrl ? (
                <a href={team.githubRepoUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-start gap-2 rounded text-sm font-semibold text-sidebar-accent-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2">
                  <span className="[overflow-wrap:anywhere]">{team.githubRepoUrl.replace(/^https?:\/\//, "")}</span><ArrowUpRight aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                </a>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">No repository linked yet</p>
                  {isLeadOrCoLead && <Button variant="outline" size="sm" onClick={() => setShowSettingsDialog(true)}>Add Repository</Button>}
                </>
              )}
            </div>
          </section>

          <TeamBriefPreferenceControl team={team} isLead={isLead} />
        </div>
      </div>

      <div className="border-t pt-4">
        {canLeave && <Button variant="outline" className="text-destructive" onClick={() => { setLeaveError(null); setShowLeaveDialog(true); }}>
          <LogOut aria-hidden="true" /> {leaveLabel}
        </Button>}
        {isLead && !canDeleteOwnTeam && <p className="max-w-2xl text-sm text-muted-foreground">Team leads can delete and leave only when they are the sole member of an unregistered team without an assigned brief. Resolve pending join requests first, or contact staff for help.</p>}
      </div>

      <Dialog open={!!removalTarget} onOpenChange={open => { if (!open && !removalMutation.isPending) setRemovalTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request member removal</DialogTitle>
            <DialogDescription>Explain why you want to remove {removalTarget?.participant.firstName} {removalTarget?.participant.lastName} from {team.name}. Staff will review your note before approving or rejecting the request. The member stays on the team until staff approve.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRemoveMember} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="member-removal-reason">Reason for removal (required)</Label>
              <Textarea id="member-removal-reason" value={removalReason} onChange={event => setRemovalReason(event.target.value)} required maxLength={500} rows={4} disabled={removalMutation.isPending} aria-describedby="member-removal-reason-help" placeholder="Give staff the context they need to review this request." />
              <p id="member-removal-reason-help" className="text-xs text-muted-foreground">{removalReason.length}/500 characters. This note is for staff review.</p>
            </div>
            {removalError && <p role="alert" className="text-sm text-destructive">{removalError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={removalMutation.isPending} onClick={() => setRemovalTarget(null)}>Cancel</Button>
              <Button type="submit" disabled={removalMutation.isPending || !removalReason.trim()}>{removalMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Submit removal request</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Invite Dialog */}
      <InviteDialog
        open={showInviteDialog}
        onClose={() => setShowInviteDialog(false)}
        teamId={team.id}
        cohortId={team.cohortId}
        invitedBy={participantId}
      />

      {/* Settings Dialog */}
      <TeamSettingsDialog
        open={showSettingsDialog}
        onClose={() => setShowSettingsDialog(false)}
        team={team}
      />

      {/* Leave Dialog */}
      <Dialog open={showLeaveDialog} onOpenChange={setShowLeaveDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{leaveLabel}</DialogTitle>
            <DialogDescription>
              {isLead ? <>You are the only member of &quot;{team.name}&quot;. This will delete the team, cancel outstanding invitations and archive its chat. You can then request to join another team, subject to eligibility and the cohort deadline.</> : <>Are you sure you want to leave &quot;{team.name}&quot;? This action cannot be undone.</>}
            </DialogDescription>
          </DialogHeader>
          {leaveError && <p role="alert" className="text-sm text-destructive">{leaveError}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowLeaveDialog(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleLeave}
              disabled={leaveMutation.isPending || !canLeave}
            >
              {leaveMutation.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              {leaveLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PendingInvitations({
  teamId,
  participantId,
}: {
  teamId: string;
  participantId: string;
}) {
  const { data: invitations } = useTeamInvitations(teamId);
  const cancelMutation = useCancelInvitation();

  const pendingInvitations = invitations?.filter((i) => i.status === "pending") || [];

  if (pendingInvitations.length === 0) return null;

  return (
    <section aria-labelledby="outgoing-invitations" className="rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
      <h2 id="outgoing-invitations" className="text-lg font-semibold tracking-tight">Pending Invitations</h2>
      <div className="mt-2 divide-y">
        {pendingInvitations.map((invitation) => (
          <div
            key={invitation.id}
            className="flex items-center justify-between gap-3 py-3"
          >
            <div className="flex min-w-0 items-center gap-3">
              <Clock aria-hidden="true" className="size-4 shrink-0 text-amber-700 dark:text-amber-400" />
              <div className="min-w-0">
                <p className="text-sm font-semibold [overflow-wrap:anywhere]">
                  {invitation.participant?.firstName} {invitation.participant?.lastName}
                </p>
                <p className="text-xs text-muted-foreground">
                  Sent {formatDistanceToNow(new Date(invitation.invitedAt), { addSuffix: true })}
                </p>
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              participantWrite
              aria-label={`Cancel invitation for ${[invitation.participant?.firstName, invitation.participant?.lastName].filter(Boolean).join(" ") || "participant"}`}
              disabled={cancelMutation.isPending}
              onClick={() =>
                cancelMutation.mutate({
                  invitationId: invitation.id,
                  cancelledBy: participantId,
                })
              }
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}

function InviteDialog({
  open,
  onClose,
  teamId,
  cohortId,
  invitedBy,
}: {
  open: boolean;
  onClose: () => void;
  teamId: string;
  cohortId: string;
  invitedBy: string;
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [message, setMessage] = useState("");

  const { data: participants, isLoading } = useSearchAvailableParticipants(
    cohortId,
    searchQuery
  );
  const sendInvitation = useSendInvitation();

  const handleInvite = async (participantId: string) => {
    await sendInvitation.mutateAsync({
      teamId,
      data: { participantId, invitedBy, message: message || undefined },
    });
    setSearchQuery("");
    setMessage("");
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-2xl motion-reduce:animate-none">
        <DialogHeader>
          <DialogTitle>Invite Participants</DialogTitle>
          <DialogDescription>
            Search for participants to invite to your team
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Info note about eligible participants */}
          <div className="flex items-start gap-2 p-3 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800">
            <Info className="h-4 w-4 text-blue-600 dark:text-blue-400 mt-0.5 flex-shrink-0" />
            <p className="text-xs text-blue-700 dark:text-blue-300">
              Only active participants in your cohort who have completed onboarding and do not already have a team membership appear here.
            </p>
          </div>

          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              aria-label="Find participants by name or email"
              placeholder="Search by name or email..."
              className="pl-9"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="team-invite-message">Message (optional)</Label>
            <Textarea
              id="team-invite-message"
              placeholder="Add a personal message..."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={2}
            />
          </div>

          {searchQuery.length >= 2 && (
            <div className="max-h-[200px] overflow-auto space-y-2">
              {isLoading ? (
                <div className="flex justify-center py-4">
                  <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
              ) : participants && participants.length > 0 ? (
                participants.map((p: any) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border"
                  >
                    <div>
                      <p className="font-medium text-sm">
                        {p.firstName} {p.lastName}
                      </p>
                      <p className="text-xs text-muted-foreground">{p.country}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <ParticipantProfileButton participantId={p.id} name={`${p.firstName} ${p.lastName}`} />
                      <Button
                        participantWrite
                        size="sm"
                        onClick={() => handleInvite(p.id)}
                        disabled={sendInvitation.isPending}
                      >
                        <Send className="h-3 w-3 mr-1" />
                        Invite
                      </Button>
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground text-center py-4">
                  No participants found
                </p>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TeamSettingsDialog({
  open,
  onClose,
  team,
}: {
  open: boolean;
  onClose: () => void;
  team: Team;
}) {
  const [name, setName] = useState(team.name);
  const [description, setDescription] = useState(team.description || "");
  const [githubRepoUrl, setGithubRepoUrl] = useState(team.githubRepoUrl || "");

  const updateMutation = useUpdateTeam();

  const handleSave = async () => {
    await updateMutation.mutateAsync({
      id: team.id,
      data: { 
        name, 
        description: description || undefined,
        githubRepoUrl: githubRepoUrl || undefined,
      },
    });
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Team Settings</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Team Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label>Description (optional)</Label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
            />
          </div>
          <div className="space-y-2">
            <Label className="flex items-center gap-2">
              <Github className="h-4 w-4" />
              GitHub Repository URL
            </Label>
            <Input
              placeholder="https://github.com/username/repository"
              value={githubRepoUrl}
              onChange={(e) => setGithubRepoUrl(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Your team&apos;s GitHub repository for submissions and evaluation
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button participantWrite onClick={handleSave} disabled={updateMutation.isPending || !name}>
            {updateMutation.isPending && (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            )}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NoTeamView({ participantId, cohortId }: { participantId: string; cohortId: string }) {
  const { data: programme } = useTeamWorkflow();
  const formationClosed = programme?.timingMode === "rolling" && programme.formationOpen === false;
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [teamName, setTeamName] = useState("");
  const [teamDescription, setTeamDescription] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [teamSearch, setTeamSearch] = useState("");
  const debouncedSearch = useDebounce(teamSearch.trim(), 300);

  const createMutation = useCreateTeam();
  const joinMutation = useJoinTeamByCode();
  const { data: invitations } = useMyInvitations(participantId, "pending");
  const openTeamsQuery = useOpenTeams(cohortId, debouncedSearch);
  const openTeams = openTeamsQuery.data ?? [];
  const searching = openTeamsQuery.isFetching || teamSearch.trim() !== debouncedSearch;

  function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (formationClosed || createMutation.isPending || !teamName.trim()) return;
    createMutation.mutate({ name: teamName, description: teamDescription || undefined, cohortId, creatorId: participantId }, {
      onSuccess: () => {
        setShowCreateDialog(false);
        setTeamName("");
        setTeamDescription("");
      },
    });
  }

  function handleJoinByCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (formationClosed || joinMutation.isPending || inviteCode.length !== 8) return;
    joinMutation.mutate({ inviteCode, participantId }, { onSuccess: () => setInviteCode("") });
  }

  return (
    <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
      <div className="space-y-5 pb-8 sm:space-y-6 sm:pb-10">
        <header className="space-y-1.5 pt-1 sm:pt-3">
          <h1 className="text-2xl font-bold tracking-tight sm:text-4xl">Team</h1>
          <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">Find teammates or create a team and invite people to join.</p>
        </header>

        {formationClosed && <div role="status" className="rounded-xl border bg-muted/60 p-4 text-sm">Team formation is closed. Contact ATF staff if you need help with team membership.</div>}

        {!formationClosed && !!invitations?.length && (
          <section aria-labelledby="incoming-invitations" className="space-y-3">
            <h2 id="incoming-invitations" className="text-lg font-semibold tracking-tight">Pending Invitations ({invitations.length})</h2>
            <div className="grid gap-3 xl:grid-cols-2">
              {invitations.map(invitation => <InvitationCard key={invitation.id} invitation={invitation} />)}
            </div>
          </section>
        )}

        <div className="grid gap-3 md:grid-cols-2 sm:gap-4">
          <section aria-labelledby="join-with-code" className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
            <div className="flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-muted/50 text-sidebar-foreground"><Hash aria-hidden="true" className="size-4" /></span>
              <div>
                <h2 id="join-with-code" className="font-semibold">Have an Invite Code?</h2>
                <p className="text-sm text-muted-foreground">Enter the code shared by a teammate.</p>
              </div>
            </div>
            <form onSubmit={handleJoinByCode} className="mt-auto flex min-w-0 items-center gap-2">
              <Input
                aria-label="Team invite code"
                placeholder="Enter 8-character code"
                value={inviteCode}
                onChange={event => setInviteCode(event.target.value.toUpperCase())}
                maxLength={8}
                spellCheck={false}
                autoCapitalize="characters"
                className="min-w-0 font-mono uppercase tracking-wide placeholder:font-sans placeholder:normal-case placeholder:tracking-normal"
              />
              <Button participantWrite type="submit" variant="outline" className="min-h-11" disabled={formationClosed || joinMutation.isPending || inviteCode.length !== 8}>Join</Button>
            </form>
          </section>
          <section aria-labelledby="create-team-heading" className="flex min-w-0 flex-col gap-3 rounded-2xl border border-rose-200/80 bg-accent/50 p-4 shadow-sm sm:p-5 dark:border-rose-900/60">
            <div className="flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-card text-sidebar-accent-foreground"><UserPlus aria-hidden="true" className="size-4" /></span>
              <div>
                <h2 id="create-team-heading" className="font-semibold">Start Your Own Team</h2>
                <p className="text-sm text-muted-foreground">Give your team a name and invite participants.</p>
              </div>
            </div>
            <DialogTrigger asChild>
              <Button participantWrite className="mt-auto min-h-11 self-start rounded-lg bg-[#cf002d] hover:bg-[#b60027]" disabled={formationClosed} onClick={() => createMutation.reset()}>
                <Plus aria-hidden="true" /> Create Team
              </Button>
            </DialogTrigger>
          </section>
        </div>

        <section aria-labelledby="find-a-team" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
            <div>
              <h2 id="find-a-team" className="text-lg font-semibold tracking-tight sm:text-xl">Find a Team</h2>
              {!openTeamsQuery.isError && <p role="status" className="mt-1 text-sm text-muted-foreground">
                {searching ? "Searching teams…" : `${openTeams.length} ${openTeams.length === 1 ? "team" : "teams"}`}
              </p>}
            </div>
            <div className="relative w-full sm:w-72">
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search teams"
                placeholder="Search teams..."
                type="search"
                className="pl-9"
                value={teamSearch}
                onChange={event => setTeamSearch(event.target.value)}
              />
            </div>
          </div>

          <div aria-busy={searching}>
            {openTeamsQuery.isError ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-card p-5">
                <p className="text-sm">Could not load available teams.</p>
                <Button variant="outline" onClick={() => void openTeamsQuery.refetch()}>Try again</Button>
              </div>
            ) : openTeams.length > 0 ? (
              <ul className="grid gap-3 md:grid-cols-2 sm:gap-4">
                {openTeams.map(team => (
                  <li key={team.id} className="min-w-0">
                    <OpenTeamCard
                      team={team}
                      onJoin={() => joinMutation.mutate({ inviteCode: team.inviteCode, participantId })}
                      joinDisabled={formationClosed || joinMutation.isPending}
                      joining={joinMutation.isPending && joinMutation.variables?.inviteCode === team.inviteCode}
                    />
                  </li>
                ))}
              </ul>
            ) : searching ? (
              <div aria-hidden="true" className="grid gap-3 md:grid-cols-2">
                {[1, 2].map(index => <div key={index} className="space-y-3 rounded-2xl border bg-card p-5 motion-safe:animate-pulse"><div className="h-4 w-1/2 rounded bg-muted" /><div className="h-3 w-4/5 rounded bg-muted" /></div>)}
              </div>
            ) : (
              <div className="rounded-2xl border bg-card p-6 text-center">
                <Users aria-hidden="true" className="mx-auto size-6 text-muted-foreground" />
                <p className="mt-2 font-semibold">{teamSearch.trim() ? "No teams found matching your search" : "No open teams available"}</p>
                {!formationClosed && <p className="mt-1 text-sm text-muted-foreground">{teamSearch.trim() ? "Try a different team name." : "Create a team or wait for an invitation."}</p>}
              </div>
            )}
          </div>
        </section>
      </div>

      <DialogContent className="max-h-[calc(100dvh-1.5rem)] max-w-md overflow-y-auto rounded-2xl motion-reduce:animate-none">
        <DialogHeader className="text-left">
          <DialogTitle>Create Team</DialogTitle>
          <DialogDescription>Choose a name for your team. You can invite teammates after creating it.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={handleCreate}>
          <div className="space-y-2">
            <Label htmlFor="new-team-name">Team Name *</Label>
            <Input id="new-team-name" required placeholder="e.g. Innovation Squad" value={teamName} onChange={event => setTeamName(event.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-team-description">Description (optional)</Label>
            <Textarea id="new-team-description" placeholder="What will your team work on?" value={teamDescription} onChange={event => setTeamDescription(event.target.value)} rows={3} />
          </div>
          <p className="rounded-lg border bg-muted/50 p-3 text-sm text-muted-foreground">Invite people with a mix of technical skills, sector knowledge, and experience working with users.</p>
          {createMutation.isError && <p role="alert" className="text-sm text-destructive">{createMutation.error.message || "Could not create your team. Try again."}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setShowCreateDialog(false)}>Cancel</Button>
            <Button participantWrite type="submit" disabled={formationClosed || createMutation.isPending || !teamName.trim()}>
              {createMutation.isPending && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />} Create Team
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function OpenTeamCard({
  team,
  onJoin,
  joinDisabled,
  joining,
}: {
  team: Team;
  onJoin: () => void;
  joinDisabled: boolean;
  joining: boolean;
}) {
  const confirmedMembers = team.members.filter(member => member.status === "confirmed");
  const pendingRequests = team.members.filter(member => member.status === "pending").length;
  const capacity = Math.min(5, team.cohort?.teamSizeMax || 5);
  const spotsLeft = Math.max(0, capacity - confirmedMembers.length - pendingRequests);

  return (
    <article aria-label={team.name} className="flex h-full min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4 shadow-sm motion-safe:transition-colors hover:border-sidebar-accent-foreground/50 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 flex-1 text-base font-semibold [overflow-wrap:anywhere]">{team.name}</h3>
        <Badge variant="outline" className={spotsLeft > 0 ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/45 dark:text-emerald-300" : "text-muted-foreground"}>
          {spotsLeft} {spotsLeft === 1 ? "spot" : "spots"} left
        </Badge>
      </div>
      {team.description && <p className="line-clamp-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{team.description}</p>}
      {confirmedMembers.length > 0 && <div className="flex flex-wrap gap-1.5">
        {confirmedMembers.map(member => (
          <ParticipantProfileButton key={member.id} participantId={member.participantId} name={`${member.participant.firstName} ${member.participant.lastName}`} compact>
            {member.participant.firstName}
          </ParticipantProfileButton>
        ))}
      </div>}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <span className="inline-flex items-center gap-1.5 text-sm font-medium text-sidebar-foreground"><Users aria-hidden="true" className="size-4 shrink-0" />{confirmedMembers.length} confirmed {confirmedMembers.length === 1 ? "member" : "members"}</span>
        <Button participantWrite variant="outline" size="sm" className="ml-auto" onClick={onJoin} disabled={joinDisabled || spotsLeft === 0}>
          {joining ? <><Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> Joining…</> : spotsLeft === 0 ? "Full" : <>Join <ChevronRight aria-hidden="true" /></>}
        </Button>
      </div>
    </article>
  );
}

function InvitationCard({ invitation }: { invitation: TeamInvitation }) {
  const acceptMutation = useAcceptInvitation();
  const declineMutation = useDeclineInvitation();

  return (
    <div className="rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
      <div className="flex items-start justify-between">
        <div>
          <h3 className="font-medium">{invitation.team?.name}</h3>
          <p className="text-sm text-muted-foreground">
            Invited by {invitation.inviter?.firstName} {invitation.inviter?.lastName}
          </p>
          {invitation.message && (
            <p className="text-sm mt-2 italic">&quot;{invitation.message}&quot;</p>
          )}
          <p className="text-xs text-muted-foreground mt-2">
            {formatDistanceToNow(new Date(invitation.invitedAt), { addSuffix: true })}
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {invitation.invitedBy && <ParticipantProfileButton participantId={invitation.invitedBy} name={`${invitation.inviter?.firstName || "Team"} ${invitation.inviter?.lastName || "lead"}`} />}
        <Button participantWrite
          size="sm"
          onClick={() => acceptMutation.mutate(invitation.id)}
          disabled={acceptMutation.isPending || declineMutation.isPending}
        >
          {acceptMutation.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <>
              <Check className="h-4 w-4 mr-1" />
              Accept
            </>
          )}
        </Button>
        <Button participantWrite
          size="sm"
          variant="outline"
          onClick={() => declineMutation.mutate(invitation.id)}
          disabled={acceptMutation.isPending || declineMutation.isPending}
        >
          {declineMutation.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <>
              <X className="h-4 w-4 mr-1" />
              Decline
            </>
          )}
        </Button>
      </div>
    </div>
  );
}

function PendingTeamRequest({ team, participantId }: { team: Team; participantId: string }) {
  const [confirming, setConfirming] = useState(false);
  const withdraw = useLeaveTeam();
  return <div className="space-y-5 pb-8 sm:pb-10">
    <header className="pt-1 sm:pt-3"><h1 className="text-2xl font-bold tracking-tight sm:text-4xl">Team request pending</h1></header>
    <section aria-labelledby="pending-team-name" className="space-y-4 rounded-2xl border border-amber-300/70 bg-card p-5 shadow-sm sm:p-7 dark:border-amber-900/70">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-amber-50 text-amber-800 dark:bg-amber-950/45 dark:text-amber-300"><Clock aria-hidden="true" className="size-5" /></span>
        <h2 id="pending-team-name" className="text-lg font-semibold [overflow-wrap:anywhere]">{team.name}</h2>
      </div>
      <div className="max-w-xl space-y-2 text-sm leading-relaxed text-sidebar-foreground">
        <p>Your join request is waiting for a team lead to approve it. You are not a confirmed member yet.</p>
        <p>To request another team or create your own, withdraw this request first.</p>
      </div>
      <Button variant="outline" onClick={() => setConfirming(true)}>Withdraw join request</Button>
    </section>
    <Dialog open={confirming} onOpenChange={setConfirming}>
      <DialogContent>
        <DialogHeader><DialogTitle>Withdraw join request?</DialogTitle><DialogDescription>Cancel your pending request to join {team.name}. This will not remove any confirmed team member.</DialogDescription></DialogHeader>
        {withdraw.isError && <p role="alert" className="text-sm text-destructive">{withdraw.error.message || "Could not withdraw your request. Try again."}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={withdraw.isPending} onClick={() => setConfirming(false)}>Keep request</Button>
          <Button participantWrite disabled={withdraw.isPending} onClick={() => withdraw.mutate({ teamId: team.id, participantId, pending: true })}>{withdraw.isPending ? "Withdrawing…" : "Withdraw request"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

function TeamPageContent() {
  const participantQuery = useCurrentParticipant();
  const participant = participantQuery.data;
  const teamQuery = useMyTeam(participant?.id || "");
  const team = teamQuery.data;

  return (
    <ParticipantLayout>
      {participantQuery.isLoading || teamQuery.isLoading ? (
        <p role="status" className="flex items-center gap-2 rounded-2xl border bg-card p-5 text-sm text-muted-foreground">
          <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> Loading your team…
        </p>
      ) : !participant || (teamQuery.isError && team === undefined) ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5">
          <p className="text-sm">Could not load your team details.</p>
          <Button variant="outline" onClick={() => { if (participant) void teamQuery.refetch(); else void participantQuery.refetch(); }}>Try again</Button>
        </div>
      ) : team?.members.some(member => member.participantId === participant.id && member.status === "pending") ? (
        <PendingTeamRequest team={team} participantId={participant.id} />
      ) : team ? (
        <TeamDashboard team={team} participantId={participant.id} />
      ) : (
        <NoTeamView participantId={participant.id} cohortId={participant.cohortId} />
      )}
    </ParticipantLayout>
  );
}

export default function TeamPage() {
  return (
    <ProtectedRoute portal="participant">
      <TeamPageContent />
    </ProtectedRoute>
  );
}
