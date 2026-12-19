"use client";

import { use, useState } from "react";
import Link from "next/link";
import { MentorLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PortalBackLink, PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useMyMentorTeams,
  useMyMentorSessions,
  useMyScheduledSessions,
  useLogMentorSession,
  type CreateSessionDto,
} from "@/lib/api/hooks/use-mentors";
import {
  Users,
  FileText,
  Loader2,
  Clock,
  Calendar,
  Building2,
  User,
  Mail,
  MapPin,
  Plus,
  MessageSquare,
  ExternalLink,
  GraduationCap,
  Crown,
  Star,
} from "lucide-react";
import { format } from "date-fns";
import { toast } from "sonner";

const roleIcons = {
  lead: Crown,
  co_lead: Star,
  member: User,
};

function TeamDetailContent({ id }: { id: string }) {
  const [showLogSessionDialog, setShowLogSessionDialog] = useState(false);
  const [sessionForm, setSessionForm] = useState<Partial<CreateSessionDto>>({
    teamId: id,
    sessionDate: format(new Date(), "yyyy-MM-dd"),
    durationMinutes: 60,
    sessionType: "regular",
    topicsDiscussed: [],
    actionItems: [],
  });
  const [topicInput, setTopicInput] = useState("");
  const [actionInput, setActionInput] = useState("");

  const teamQuery = useMyMentorTeams();
  const { data: sessions, isLoading: sessionsLoading, isError: sessionsError, refetch: refetchSessions } = useMyMentorSessions(id);
  const { data: scheduledSessions, isLoading: scheduledLoading, isError: scheduledError, refetch: refetchScheduled } = useMyScheduledSessions(id);
  const logSessionMutation = useLogMentorSession();

  const team = teamQuery.data?.find((item) => item.id === id);

  // Separate upcoming and past scheduled sessions
  const now = new Date();
  const upcomingSessions = scheduledSessions?.filter(
    (s) => (s.status === "scheduled" || s.status === "confirmed") && new Date(s.scheduledAt) >= now
  ) || [];
  const handleLogSession = async () => {
    if (!sessionForm.sessionDate || !sessionForm.durationMinutes) {
      toast.error("Please fill in required fields");
      return;
    }

    try {
      await logSessionMutation.mutateAsync({
        teamId: id,
        sessionDate: new Date(sessionForm.sessionDate).toISOString(),
        durationMinutes: sessionForm.durationMinutes,
        notes: sessionForm.notes,
        topicsDiscussed: [...(sessionForm.topicsDiscussed ?? []), topicInput.trim()].filter(Boolean),
        actionItems: [...(sessionForm.actionItems ?? []), actionInput.trim()].filter(Boolean),
        teamProgressNotes: sessionForm.teamProgressNotes,
        nextSessionGoals: sessionForm.nextSessionGoals,
        sessionType: sessionForm.sessionType || "regular",
      } as CreateSessionDto);
      toast.success("Session logged successfully");
      setShowLogSessionDialog(false);
      setTopicInput("");
      setActionInput("");

      setSessionForm({
        teamId: id,
        sessionDate: format(new Date(), "yyyy-MM-dd"),
        durationMinutes: 60,
        sessionType: "regular",
        topicsDiscussed: [],
        actionItems: [],
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to log session");
    }
  };

  const addTopic = () => {
    if (topicInput.trim()) {
      setSessionForm((f) => ({
        ...f,
        topicsDiscussed: [...(f.topicsDiscussed || []), topicInput.trim()],
      }));
      setTopicInput("");
    }
  };

  const addAction = () => {
    if (actionInput.trim()) {
      setSessionForm((f) => ({
        ...f,
        actionItems: [...(f.actionItems || []), actionInput.trim()],
      }));
      setActionInput("");
    }
  };

  if (teamQuery.isPending || teamQuery.isError || !team) {
    return (
      <MentorLayout>
        <div className="space-y-4">
          <PortalBackLink href="/mentor/teams">Back to Teams</PortalBackLink>
          {teamQuery.isPending ? <PortalPageState loading title="Loading team…" /> :
            teamQuery.isError ? <PortalPageState icon={Users} title="Couldn’t load this team" retry={() => void teamQuery.refetch()} /> :
            <PortalPageState icon={Users} title="Team not found" description="Open one of your mentoring teams from the team list." />}
        </div>
      </MentorLayout>
    );
  }

  return (
    <MentorLayout>
      <div className="space-y-5 sm:space-y-6">
        <PortalBackLink href="/mentor/teams">Back to Teams</PortalBackLink>
        <div className="space-y-4 rounded-2xl border bg-card p-4 shadow-sm sm:p-6">
          <PortalPageHeader title={team.name} description={team.brief?.title} action={
            <Badge variant="secondary" className="capitalize">{team.status.replaceAll("_", " ")}</Badge>
          } />
          <div className="flex flex-wrap gap-2.5">
            <Dialog open={showLogSessionDialog} onOpenChange={setShowLogSessionDialog}>
              <DialogTrigger asChild>
                <Button disabled={team.mentorAccessUnlocked === false}>
                  <Plus className="mr-2 h-4 w-4" />
                  Log Session
                </Button>
              </DialogTrigger>
              <DialogContent className="max-h-[90dvh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Log Mentoring Session</DialogTitle>
                  <DialogDescription>
                    Record notes about your session with {team.name}. Notes do not create earnings. Complete the booked call in your calendar after it has finished.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4 py-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="mentor-session-date">Date *</Label>
                      <Input
                        id="mentor-session-date"
                        type="date"
                        value={sessionForm.sessionDate}
                        onChange={(e) =>
                          setSessionForm((f) => ({ ...f, sessionDate: e.target.value }))
                        }
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="mentor-session-duration">Duration (min) *</Label>
                      <Select
                        value={String(sessionForm.durationMinutes)}
                        onValueChange={(v) =>
                          setSessionForm((f) => ({ ...f, durationMinutes: parseInt(v) }))
                        }
                      >
                        <SelectTrigger id="mentor-session-duration" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="15">15 min</SelectItem>
                          <SelectItem value="30">30 min</SelectItem>
                          <SelectItem value="45">45 min</SelectItem>
                          <SelectItem value="60">1 hour</SelectItem>
                          <SelectItem value="90">1.5 hours</SelectItem>
                          <SelectItem value="120">2 hours</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="mentor-session-type">Session Type</Label>
                    <Select
                      value={sessionForm.sessionType}
                      onValueChange={(v) =>
                        setSessionForm((f) => ({ ...f, sessionType: v }))
                      }
                    >
                      <SelectTrigger id="mentor-session-type" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="regular">Regular Check-in</SelectItem>
                        <SelectItem value="workshop">Workshop</SelectItem>
                        <SelectItem value="review">Progress Review</SelectItem>
                        <SelectItem value="brainstorm">Brainstorming</SelectItem>
                        <SelectItem value="presentation">Presentation Practice</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="mentor-session-topic">Topics Discussed</Label>
                    <div className="flex gap-2">
                      <Input
                        id="mentor-session-topic"
                        value={topicInput}
                        onChange={(e) => setTopicInput(e.target.value)}
                        placeholder="Add a topic..."
                        onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addTopic())}
                      />
                      <Button type="button" variant="outline" onClick={addTopic}>
                        Add
                      </Button>
                    </div>
                    {sessionForm.topicsDiscussed && sessionForm.topicsDiscussed.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {sessionForm.topicsDiscussed.map((topic, i) => (
                          <Button type="button" size="sm"
                            key={i}
                            variant="secondary"
                            aria-label={`Remove ${topic}`}
                            className="h-auto max-w-full whitespace-normal break-words py-1 text-xs"
                            onClick={() =>
                              setSessionForm((f) => ({
                                ...f,
                                topicsDiscussed: f.topicsDiscussed?.filter((_, j) => j !== i),
                              }))
                            }
                          >
                            {topic} ×
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="mentor-session-action">Action Items</Label>
                    <div className="flex gap-2">
                      <Input
                        id="mentor-session-action"
                        value={actionInput}
                        onChange={(e) => setActionInput(e.target.value)}
                        placeholder="Add an action item..."
                        onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addAction())}
                      />
                      <Button type="button" variant="outline" onClick={addAction}>
                        Add
                      </Button>
                    </div>
                    {sessionForm.actionItems && sessionForm.actionItems.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {sessionForm.actionItems.map((item, i) => (
                          <Button type="button" size="sm"
                            key={i}
                            variant="outline"
                            aria-label={`Remove ${item}`}
                            className="h-auto max-w-full whitespace-normal break-words py-1 text-xs"
                            onClick={() =>
                              setSessionForm((f) => ({
                                ...f,
                                actionItems: f.actionItems?.filter((_, j) => j !== i),
                              }))
                            }
                          >
                            {item} ×
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="mentor-session-notes">Session Notes</Label>
                    <Textarea
                        id="mentor-session-notes"
                      value={sessionForm.notes || ""}
                      onChange={(e) =>
                        setSessionForm((f) => ({ ...f, notes: e.target.value }))
                      }
                      placeholder="Key takeaways, observations..."
                      rows={3}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="mentor-session-progress">Team Progress Notes</Label>
                    <Textarea
                        id="mentor-session-progress"
                      value={sessionForm.teamProgressNotes || ""}
                      onChange={(e) =>
                        setSessionForm((f) => ({ ...f, teamProgressNotes: e.target.value }))
                      }
                      placeholder="How is the team progressing?"
                      rows={2}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="mentor-session-goals">Goals for Next Session</Label>
                    <Textarea
                        id="mentor-session-goals"
                      value={sessionForm.nextSessionGoals || ""}
                      onChange={(e) =>
                        setSessionForm((f) => ({ ...f, nextSessionGoals: e.target.value }))
                      }
                      placeholder="What should be achieved by next session?"
                      rows={2}
                    />
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setShowLogSessionDialog(false)}>
                    Cancel
                  </Button>
                  <Button onClick={handleLogSession} disabled={logSessionMutation.isPending || team.mentorAccessUnlocked === false}>
                    {logSessionMutation.isPending && (
                      <Loader2 className="mr-2 h-4 w-4 motion-safe:animate-spin" />
                    )}
                    Log Session
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <Button variant="outline" asChild>
              <Link href={`/mentor/chat?team=${id}`}>
                <MessageSquare className="mr-2 h-4 w-4" />
                Chat
              </Link>
            </Button>
          </div>
        </div>

        {team.mentorAccessUnlocked === false && <p role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">{team.mentorAccessReason}</p>}
        <div className="rounded-xl border bg-card p-4 text-sm">To record earnings for a completed booked call, <Link className="font-semibold underline" href="/mentor/calendar">open your calendar</Link> and confirm that the call took place.</div>
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
          <div className="min-w-0 space-y-4">
            {/* Brief Info */}
            {team.brief && (
              <div className="rounded-2xl border bg-card shadow-sm p-4">
                <h2 className="flex items-center gap-2 font-bold tracking-tight">
                  <FileText className="h-4 w-4" />
                  Assigned Brief
                </h2>
                <div className="mt-3">
                  <h3 className="break-words font-medium">{team.brief.title}</h3>
                  {team.brief.organization && (
                    <div className="flex items-center gap-1 mt-1 text-sm text-muted-foreground">
                      <Building2 className="h-3 w-3" />
                      <span>{team.brief.organization.name}</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Team Members */}
            <div className="rounded-2xl border bg-card shadow-sm">
              <div className="p-4 border-b">
                <h2 className="flex items-center gap-2 font-bold tracking-tight">
                  <Users className="h-4 w-4" />
                  Team Members ({team.members?.length || 0})
                </h2>
              </div>
              <div className="divide-y">
                {!team.members?.length && <p className="p-4 text-sm text-muted-foreground">No team members to show.</p>}
                {team.members?.filter((member) => member.participant).map((member) => {
                  const RoleIcon = roleIcons[member.role as keyof typeof roleIcons] || User;
                  return (
                    <div key={member.id} className="p-4">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                          <span className="text-sm font-medium">
                            {member.participant?.firstName?.[0]}
                            {member.participant?.lastName?.[0]}
                          </span>
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">
                              {member.participant.firstName} {member.participant.lastName}
                            </span>
                            <Badge variant="outline" className="text-xs">
                              <RoleIcon className="mr-1 h-3 w-3" />
                              {member.role.replace("_", " ")}
                            </Badge>
                          </div>
                          <div className="flex items-center gap-1 mt-1 text-sm text-muted-foreground">
                            <Mail className="h-3 w-3" />
                            <span className="min-w-0 break-all">{member.participant.email}</span>
                          </div>
                          {member.participant.country && (
                            <div className="flex items-center gap-1 mt-0.5 text-sm text-muted-foreground">
                              <MapPin className="h-3 w-3" />
                              <span>{member.participant.country}</span>
                            </div>
                          )}
                          {member.participant.institution && (
                            <div className="flex items-center gap-1 mt-0.5 text-sm text-muted-foreground">
                              <GraduationCap className="h-3 w-3" />
                              <span>{member.participant.institution}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

          </div>
          <div className="min-w-0 space-y-4">
            {/* Upcoming Sessions */}
            <div className="rounded-2xl border bg-card shadow-sm">
              <div className="p-4 border-b">
                <h2 className="flex items-center gap-2 font-bold tracking-tight">
                  <Calendar className="h-4 w-4" />
                  Upcoming Sessions ({upcomingSessions.length})
                </h2>
              </div>
              {scheduledError ? <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm">Couldn’t load upcoming sessions. <Button variant="outline" size="sm" onClick={() => void refetchScheduled()}>Try again</Button></div> : scheduledLoading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-6 w-6 motion-safe:animate-spin text-muted-foreground" />
                </div>
              ) : upcomingSessions.length === 0 ? (
                <div className="p-6 text-center">
                  <Calendar className="mx-auto h-10 w-10 text-muted-foreground/50" />
                  <p className="mt-2 text-sm text-muted-foreground">
                    No upcoming sessions scheduled
                  </p>
                </div>
              ) : (
                <div className="divide-y">
                  {upcomingSessions.map((session) => (
                    <div key={session.id} className="p-4">
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant={session.status === "confirmed" ? "default" : "outline"}
                            className="text-xs"
                          >
                            {session.status === "confirmed" ? "Confirmed" : "Pending"}
                          </Badge>
                          <span className="text-sm font-medium">
                            Session {session.sessionNumber}
                          </span>
                        </div>
                        <div className="text-sm text-muted-foreground">
                          {format(new Date(session.scheduledAt), "MMM d, yyyy 'at' h:mm a")}
                        </div>
                      </div>
                      <p className="mt-2 text-sm text-muted-foreground">
                        <span className="font-medium">Question:</span> {session.question}
                      </p>
                      {session.googleMeetLink && (
                        <a
                          href={session.googleMeetLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2 inline-flex items-center gap-1 text-sm text-primary hover:underline"
                        >
                          <ExternalLink className="h-3 w-3" />
                          Join Google Meet
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Session History */}
            <div className="rounded-2xl border bg-card shadow-sm">
              <div className="p-4 border-b">
                <h2 className="flex items-center gap-2 font-bold tracking-tight">
                  <Clock className="h-4 w-4" />
                  Logged Sessions ({sessions?.length || 0})
                </h2>
              </div>
              {sessionsError ? <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm">Couldn’t load logged sessions. <Button variant="outline" size="sm" onClick={() => void refetchSessions()}>Try again</Button></div> : sessionsLoading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-6 w-6 motion-safe:animate-spin text-muted-foreground" />
                </div>
              ) : sessions?.length === 0 ? (
                <div className="p-6 text-center">
                  <Clock className="mx-auto h-10 w-10 text-muted-foreground/50" />
                  <p className="mt-2 text-sm text-muted-foreground">
                    No sessions logged yet
                  </p>
                  <Button
                    variant="outline"
                    className="mt-3"
                    onClick={() => setShowLogSessionDialog(true)}
                  >
                    Log First Session
                  </Button>
                </div>
              ) : (
                <div className="divide-y">
                  {sessions?.map((session) => (
                    <div key={session.id} className="p-4">
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="outline" className="text-xs">
                            {session.sessionType}
                          </Badge>
                          <span className="text-sm text-muted-foreground">
                            {format(new Date(session.sessionDate), "MMM d, yyyy")}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 text-sm text-muted-foreground">
                          <Clock className="h-3 w-3" />
                          <span>{session.durationMinutes} min</span>
                        </div>
                      </div>

                      {session.topicsDiscussed?.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {session.topicsDiscussed.map((topic, i) => (
                            <Badge key={i} variant="secondary" className="text-xs">
                              {topic}
                            </Badge>
                          ))}
                        </div>
                      )}

                      {session.notes && (
                        <p className="mt-2 text-sm text-muted-foreground whitespace-pre-wrap break-words">
                          {session.notes}
                        </p>
                      )}

                      {session.actionItems?.length > 0 && (
                        <div className="mt-2">
                          <p className="text-xs font-medium text-muted-foreground">
                            Action Items:
                          </p>
                          <ul className="mt-1 text-sm list-disc list-inside">
                            {session.actionItems.map((item, i) => (
                              <li key={i} className="break-words text-muted-foreground">
                                {item}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </MentorLayout>
  );
}

export default function MentorTeamDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  return (
    <ProtectedRoute portal="mentor">
      <TeamDetailContent id={id} />
    </ProtectedRoute>
  );
}
