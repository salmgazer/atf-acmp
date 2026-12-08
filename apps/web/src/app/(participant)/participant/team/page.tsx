"use client";
import { TeamRecruitmentControl } from "@/components/teams/team-recruitment-control";
import { useTeamWorkflow } from "@/lib/api/hooks/use-team-workflow";

import { TeamEligibility } from "@/components/teams/team-eligibility";
import { TeamBriefPreferenceControl } from "@/components/teams/team-brief-preference";
import { ParticipantProfileButton } from "@/components/teams/participant-profile-button";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ParticipantLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
  usePendingMembers,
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
  Mail,
  MapPin,
  Hash,
  UserPlus,
  ChevronRight,
  Lightbulb,
  UserMinus,
  AlertCircle,
  Github,
  Info,
} from "lucide-react";
import { format, formatDistanceToNow } from "date-fns";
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
  const isPending = member.status === "pending";

  return (
    <div
      className={cn(
        "flex items-center gap-3 p-3 rounded-lg border",
        isCurrentUser && "bg-primary/5 border-primary/20",
        isPending && "bg-yellow-50 dark:bg-yellow-950/20 border-yellow-200 dark:border-yellow-900"
      )}
    >
      {member.participant.profileImageUrl ? (
        <img
          src={member.participant.profileImageUrl}
          alt={`${member.participant.firstName} ${member.participant.lastName}`}
          className="w-10 h-10 rounded-full object-cover"
        />
      ) : (
        <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center">
          <span className="font-medium text-sm">
            {member.participant.firstName[0]}
            {member.participant.lastName[0]}
          </span>
        </div>
      )}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-medium truncate">
            {member.participant.firstName} {member.participant.lastName}
          </span>
          {isCurrentUser && (
            <Badge variant="outline" className="text-xs">
              You
            </Badge>
          )}
          {isPending && (
            <Badge variant="secondary" className="text-xs bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200">
              Pending
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <RoleIcon className={cn("h-3 w-3", config.color)} />
          <span>{config.label}</span>
          <span>•</span>
          <MapPin className="h-3 w-3" />
          <span>{member.participant.country}</span>
        </div>
      </div>
      {!isCurrentUser && <ParticipantProfileButton participantId={member.participantId} name={`${member.participant.firstName} ${member.participant.lastName}`} />}
      {canRemove && !isCurrentUser && (
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive hover:text-destructive"
          onClick={onRemove}
          disabled={isRemoving}
          aria-label={`Request removal of ${member.participant.firstName} ${member.participant.lastName}`}
        >
          {isRemoving ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <UserMinus className="h-4 w-4" />
          )}
        </Button>
      )}
    </div>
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
  const { data: pendingMembersData } = usePendingMembers(team.id);
  const confirmMutation = useConfirmPendingMember();
  const declineMutation = useDeclinePendingMember();
  const removalMutation = useRequestMemberRemoval();

  const copyInviteCode = () => {
    navigator.clipboard.writeText(team.inviteCode);
    toast.success("Invite code copied!");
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

  return (
    <div className="space-y-6">
      <TeamEligibility team={team} canManage={isLeadOrCoLead} />
      {/* Team Header */}
      <div className="rounded-xl bg-gradient-to-r from-primary to-primary/80 p-6 text-primary-foreground">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-xl font-bold">{team.name}</h1>
            <p className="text-sm opacity-90 mt-1">
              {confirmedMembers.length} member{confirmedMembers.length !== 1 ? "s" : ""}
              {pendingMembers.length > 0 && (
                <span className="ml-1">• {pendingMembers.length} pending</span>
              )}
            </p>
          </div>
          {isLeadOrCoLead && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowSettingsDialog(true)}
            >
              <Settings className="h-4 w-4" />
            </Button>
          )}
        </div>
        {team.description && (
          <p className="text-sm opacity-80 mt-3">{team.description}</p>
        )}
      </div>

      <TeamRecruitmentControl team={team} isLead={isLead && currentMember?.status === "confirmed"} />

      {/* Assigned Brief */}
      <TeamBriefPreferenceControl team={team} isLead={isLead} />
      {team.brief ? (
        <div className="rounded-lg border bg-card p-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground mb-2">
            <FileText className="h-4 w-4" />
            <span>Assigned Brief</span>
          </div>
          <h3 className="font-semibold">{team.brief.title}</h3>
          {team.brief.organization && (
            <div className="flex items-center gap-2 mt-1 text-sm text-muted-foreground">
              <Building2 className="h-3 w-3" />
              <span>{team.brief.organization.name}</span>
            </div>
          )}
          <Button asChild variant="outline" size="sm" className="mt-3">
            <Link href={`/participant/briefs/${team.brief.id}`}>
              View Brief
            </Link>
          </Button>
        </div>
      ) : (
        <div className="rounded-lg border border-dashed p-4 text-center">
          <FileText className="mx-auto h-8 w-8 text-muted-foreground/50" />
          <p className="text-sm text-muted-foreground mt-2">
            No brief assigned yet
          </p>
          <p className="text-xs text-muted-foreground">
            {team.briefPreference === "own" ? "Your team plans to create its own brief and will be skipped during partner brief assignment." : "Partner briefs can be assigned separately after team formation."}
          </p>
        </div>
      )}

      {/* Pending Join Requests - Only for team leads */}
      {isLeadOrCoLead && pendingMembers.length > 0 && (
        <div>
          <div className="flex items-center gap-2 mb-3">
            <AlertCircle className="h-5 w-5 text-yellow-600" />
            <h2 className="font-semibold">Pending Join Requests ({pendingMembers.length})</h2>
          </div>
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Applicants and ATF suggestions remain pending until you approve them. They are not confirmed team members.</p>
            {pendingMembers.map((member) => (
              <div
                key={member.id}
                className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border bg-yellow-50 dark:bg-yellow-950/20 border-yellow-200 dark:border-yellow-900"
              >
                <div className="flex items-center gap-3">
                  {member.participant.profileImageUrl ? (
                    <img
                      src={member.participant.profileImageUrl}
                      alt={`${member.participant.firstName} ${member.participant.lastName}`}
                      className="w-10 h-10 rounded-full object-cover"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center">
                      <span className="font-medium text-sm">
                        {member.participant.firstName[0]}
                        {member.participant.lastName[0]}
                      </span>
                    </div>
                  )}
                  <div>
                    <p className="font-medium">
                      {member.participant.firstName} {member.participant.lastName}
                    </p>
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <MapPin className="h-3 w-3" />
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
        </div>
      )}

      {/* Team Members */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold">Team Members</h2>
          {isLeadOrCoLead && !isTeamFull && team.recruitmentOpen !== false && (
            <Button size="sm" onClick={() => setShowInviteDialog(true)}>
              <Plus className="h-4 w-4 mr-1" />
              Invite
            </Button>
          )}
        </div>
        <div className="space-y-2">
          {confirmedMembers
            .sort((a, b) => {
              const order = { lead: 0, co_lead: 1, member: 2 };
              return order[a.role] - order[b.role];
            })
            .map((member) => (
              <MemberCard
                key={member.id}
                member={member}
                isCurrentUser={member.participantId === participantId}
                canRemove={isLeadOrCoLead && member.role !== "lead"}
                onRemove={() => { setRemovalTarget(member); setRemovalReason(""); setRemovalError(null); }}
                isRemoving={removingMemberId === member.participantId}
              />
            ))}
        </div>
      </div>

      {/* Invite Code - Only show if team is not full */}
      {!isTeamFull && team.recruitmentOpen !== false && (
        <div className="rounded-lg border bg-muted/50 p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">Invite Code</p>
              <p className="text-2xl font-mono font-bold tracking-wider">
                {team.inviteCode}
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={copyInviteCode}>
              <Copy className="h-4 w-4 mr-1" />
              Copy
            </Button>
          </div>
          <p className="text-xs text-muted-foreground mt-2">
            Share this code with others to request to join your team
          </p>
        </div>
      )}

      {/* GitHub Repository */}
      <div className="rounded-lg border bg-card p-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground mb-2">
          <Github className="h-4 w-4" />
          <span>GitHub Repository</span>
        </div>
        {team.githubRepoUrl ? (
          <div className="flex items-center justify-between">
            <a
              href={team.githubRepoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-primary hover:underline truncate max-w-[250px]"
            >
              {team.githubRepoUrl}
            </a>
            {isLeadOrCoLead && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowSettingsDialog(true)}
              >
                <Settings className="h-4 w-4" />
              </Button>
            )}
          </div>
        ) : (
          <div>
            <p className="text-sm text-muted-foreground">
              No repository linked yet
            </p>
            {isLeadOrCoLead && (
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => setShowSettingsDialog(true)}
              >
                <Github className="h-4 w-4 mr-1" />
                Add Repository
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Pending Invitations */}
      {isLeadOrCoLead && <PendingInvitations teamId={team.id} participantId={participantId} />}

      {/* Leave Team */}
      {canLeave && (
        <Button
          variant="outline"
          className="w-full text-destructive"
          onClick={() => { setLeaveError(null); setShowLeaveDialog(true); }}
        >
          <LogOut className="h-4 w-4 mr-2" />
          {leaveLabel}
        </Button>
      )}
      {isLead && !canDeleteOwnTeam && <p className="text-sm text-muted-foreground">Team leads can delete and leave only when they are the sole member of an unregistered team without an assigned brief. Resolve pending join requests first, or contact staff for help.</p>}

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
    <div>
      <h2 className="font-semibold mb-3">Pending Invitations</h2>
      <div className="space-y-2">
        {pendingInvitations.map((invitation) => (
          <div
            key={invitation.id}
            className="flex items-center justify-between p-3 rounded-lg border"
          >
            <div className="flex items-center gap-3">
              <Clock className="h-4 w-4 text-yellow-600" />
              <div>
                <p className="text-sm font-medium">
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
    </div>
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
      <DialogContent>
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
              placeholder="Search by name or email..."
              className="pl-9"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label>Message (optional)</Label>
            <Textarea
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

  const createMutation = useCreateTeam();
  const joinMutation = useJoinTeamByCode();
  const { data: invitations } = useMyInvitations(participantId, "pending");
  const { data: allOpenTeams, isLoading: teamsLoading } = useOpenTeams(cohortId, teamSearch);
  const openTeams = allOpenTeams;

  const handleCreate = async () => {
    await createMutation.mutateAsync({
      name: teamName,
      description: teamDescription || undefined,
      cohortId,
      creatorId: participantId,
    });
    setShowCreateDialog(false);
    setTeamName("");
    setTeamDescription("");
  };

  const handleJoinByCode = async () => {
    if (inviteCode.length !== 8) {
      toast.error("Invite code must be 8 characters");
      return;
    }
    await joinMutation.mutateAsync({ inviteCode: inviteCode.toUpperCase(), participantId });
    setInviteCode("");
  };

  const handleJoinTeam = async (team: Team) => {
    await joinMutation.mutateAsync({ inviteCode: team.inviteCode, participantId });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-xl font-bold">Team</h1>
        <p className="text-sm text-muted-foreground">
          Create or join a team to participate
        </p>
      </div>

      {formationClosed && <div role="status" className="rounded-lg border bg-muted p-4 text-sm">Team formation is closed. Contact ATF staff if you need help with team membership.</div>}

      {/* Pending Invitations */}
      {!formationClosed && invitations && invitations.length > 0 && (
        <div>
          <h2 className="font-semibold mb-3">
            Pending Invitations ({invitations.length})
          </h2>
          <div className="space-y-2">
            {invitations.map((invitation) => (
              <InvitationCard key={invitation.id} invitation={invitation} />
            ))}
          </div>
        </div>
      )}

      {/* Join with Code */}
      <div className="rounded-lg border bg-card p-4">
        <div className="flex items-center gap-2 mb-3">
          <Hash className="h-5 w-5 text-primary" />
          <h3 className="font-semibold">Have an Invite Code?</h3>
        </div>
        <div className="flex gap-2">
          <Input
            placeholder="Enter 8-character code"
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
            maxLength={8}
            className="font-mono uppercase tracking-wider"
          />
          <Button participantWrite
            onClick={handleJoinByCode}
            disabled={formationClosed || joinMutation.isPending || inviteCode.length !== 8}
          >
            {joinMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              "Join"
            )}
          </Button>
        </div>
      </div>

      {/* Create Team Card */}
      <div className="rounded-lg border bg-card p-6 text-center">
        <Users className="mx-auto h-12 w-12 text-muted-foreground/50" />
        <h3 className="mt-4 font-semibold">Start Your Own Team</h3>
        <p className="mt-2 text-sm text-muted-foreground">
          Create a team and invite other participants to join
        </p>
        <Button className="mt-4" disabled={formationClosed} onClick={() => setShowCreateDialog(true)}>
          <Plus className="h-4 w-4 mr-2" />
          Create Team
        </Button>
      </div>

      {/* Find Teams */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold">Find a Team</h2>
        </div>
        <div className="relative mb-4">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search teams..."
            className="pl-9"
            value={teamSearch}
            onChange={(e) => setTeamSearch(e.target.value)}
          />
        </div>

        {teamsLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : openTeams && openTeams.length > 0 ? (
          <div className="space-y-3">
            {openTeams.map((team) => (
              <OpenTeamCard
                key={team.id}
                team={team}
                onJoin={() => handleJoinTeam(team)}
                isJoining={formationClosed || joinMutation.isPending}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed p-6 text-center">
            <UserPlus className="mx-auto h-10 w-10 text-muted-foreground/50" />
            <p className="mt-2 text-sm text-muted-foreground">
              {teamSearch ? "No teams found matching your search" : "No open teams available"}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              Create your own team or wait for an invitation
            </p>
          </div>
        )}
      </div>

      {/* Create Team Dialog */}
      <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Create Team</DialogTitle>
            <DialogDescription>
              Give your team a name and start inviting members
            </DialogDescription>
          </DialogHeader>

          {/* Team Diversity Guidance */}
          <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-4">
            <div className="flex gap-3">
              <Lightbulb className="h-5 w-5 text-amber-600 dark:text-amber-500 flex-shrink-0 mt-0.5" />
              <div className="space-y-2">
                <p className="text-sm font-medium text-amber-800 dark:text-amber-400">
                  Build a Diverse Team for Success
                </p>
                <p className="text-sm text-amber-700 dark:text-amber-500">
                  The most successful teams include members with different skills and backgrounds. Consider including:
                </p>
                <ul className="text-sm text-amber-700 dark:text-amber-500 list-disc list-inside space-y-1">
                  <li>Both technical and non-technical members</li>
                  <li>People from different countries or regions</li>
                  <li>Members with varied experiences and perspectives</li>
                </ul>
                <p className="text-xs text-amber-600 dark:text-amber-600">
                  Diverse teams are more innovative and produce better solutions!
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Team Name *</Label>
              <Input
                placeholder="e.g. Innovation Squad"
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Description (optional)</Label>
              <Textarea
                placeholder="What's your team about?"
                value={teamDescription}
                onChange={(e) => setTeamDescription(e.target.value)}
                rows={3}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreateDialog(false)}>
              Cancel
            </Button>
            <Button participantWrite
              onClick={handleCreate}
              disabled={createMutation.isPending || !teamName.trim()}
            >
              {createMutation.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Create Team
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function OpenTeamCard({
  team,
  onJoin,
  isJoining,
}: {
  team: Team;
  onJoin: () => void;
  isJoining: boolean;
}) {
  const confirmedMembers = team.members.filter(member => member.status === "confirmed");
  const capacity = Math.min(5, team.cohort?.teamSizeMax || 5);
  const spotsLeft = Math.max(0, capacity - confirmedMembers.length);

  return (
    <article aria-label={team.name} className="rounded-lg border bg-card p-4">
      <div className="flex items-start justify-between">
        <div className="flex-1 min-w-0">
          <h3 className="font-semibold truncate">{team.name}</h3>
          {team.description && (
            <p className="text-sm text-muted-foreground line-clamp-2 mt-1">
              {team.description}
            </p>
          )}
          <div className="flex items-center gap-4 mt-2 text-sm text-muted-foreground">
            <div className="flex items-center gap-1">
              <Users className="h-3.5 w-3.5" />
              <span>{confirmedMembers.length} confirmed members</span>
            </div>
            <span className="text-green-600">{spotsLeft} {spotsLeft === 1 ? "spot" : "spots"} left</span>
          </div>
          {/* Show member names */}
          <div className="flex flex-wrap gap-1 mt-2">
            {confirmedMembers.map((member) => (
              <ParticipantProfileButton key={member.id} participantId={member.participantId} name={`${member.participant.firstName} ${member.participant.lastName}`} compact>
                {member.participant.firstName}
              </ParticipantProfileButton>
            ))}
          </div>
        </div>
        <Button participantWrite size="sm" onClick={onJoin} disabled={isJoining || spotsLeft === 0}>
          {isJoining ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <>
              {spotsLeft === 0 ? "Full" : "Join"}
              <ChevronRight className="ml-1 h-4 w-4" />
            </>
          )}
        </Button>
      </div>
    </article>
  );
}

function InvitationCard({ invitation }: { invitation: TeamInvitation }) {
  const acceptMutation = useAcceptInvitation();
  const declineMutation = useDeclineInvitation();

  return (
    <div className="rounded-lg border bg-card p-4">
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
      <div className="flex gap-2 mt-3">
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
  return <div className="space-y-5">
    <h1 className="text-xl font-bold">Team request pending</h1>
    <div className="rounded-lg border bg-card p-6 space-y-4">
      <h2 className="font-semibold">{team.name}</h2>
      <p className="text-sm text-muted-foreground">Your join request is waiting for a team lead to approve it. You are not a confirmed member yet.</p>
      <p className="text-sm text-muted-foreground">To request another team or create your own, withdraw this request first.</p>
      <Button variant="outline" onClick={() => setConfirming(true)}>Withdraw join request</Button>
    </div>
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
  const { data: participant, isLoading: participantLoading } = useCurrentParticipant();
  const { data: team, isLoading: teamLoading } = useMyTeam(participant?.id || "");

  const isLoading = participantLoading || teamLoading;

  if (isLoading) {
    return (
      <ParticipantLayout>
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </ParticipantLayout>
    );
  }

  if (!participant) {
    return (
      <ParticipantLayout>
        <div className="text-center py-12">
          <p className="text-muted-foreground">Unable to load participant data</p>
        </div>
      </ParticipantLayout>
    );
  }

  return (
    <ParticipantLayout>
      {team?.members.some(member => member.participantId === participant.id && member.status === "pending") ? (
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
