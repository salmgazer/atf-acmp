"use client";
import { StageCountdown, type StageClock } from "@/components/submissions/stage-countdown";
import { formatUtcDeadline } from "@/lib/utc-deadline";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ParticipantLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { useCurrentParticipant } from "@/lib/api/hooks/use-participants";
import { useMyTeam } from "@/lib/api/hooks/use-teams";
import { useAuthStore } from "@/lib/stores/auth-store";
import { Button } from "@/components/ui/button";
import { TeamWorkflowOverview } from "@/components/submissions/team-workflow-overview";
import { workflowStepHref, workflowStepState } from "@/components/submissions/programme-roadmap";
import { useTeamWorkflow, type TeamWorkflowProgress } from "@/lib/api/hooks/use-team-workflow";
import { useStages, Stage } from "@/lib/api/hooks/use-stages";
import { 
  Loader2, 
  Users, 
  FileText, 
  Calendar, 
  Clock, 
  ArrowRight,
  AlertCircle,
  ChevronRight,
  Lock
} from "lucide-react";
import { isPast, isFuture, differenceInDays } from "date-fns";

type TeamRole = "lead" | "co_lead" | "member";
type WorkflowStep = TeamWorkflowProgress["steps"][number];

interface StageWithStatus extends Stage {
  status: "upcoming" | "open" | "closed";
  daysRemaining: number | null;
  canSubmit: boolean;
}

/**
 * Determines the participant's current phase based on team status and brief selection
 */
function getCurrentPhase(hasTeam: boolean, hasBrief: boolean): {
  phase: "team_formation" | "brief_selection" | "challenge";
  label: string;
  number: number;
} {
  if (!hasTeam) {
    return { phase: "team_formation", label: "Team Formation", number: 1 };
  }
  if (!hasBrief) {
    return { phase: "brief_selection", label: "Brief Selection", number: 2 };
  }
  return { phase: "challenge", label: "Challenge Phase", number: 3 };
}

/**
 * Calculates days remaining from a deadline
 */
function getDaysRemaining(deadline: string | Date | undefined): number | null {
  if (!deadline) return null;
  const deadlineDate = new Date(deadline);
  if (isPast(deadlineDate)) return 0;
  return differenceInDays(deadlineDate, new Date());
}

/**
 * Formats a deadline for display
 */
function formatDeadline(deadline: string | Date | undefined): string {
  if (!deadline) return "Not set";
  return formatUtcDeadline(deadline);
}

/**
 * Gets the user's role in the team
 */
function getMemberRole(team: any, participantId: string): TeamRole | null {
  if (!team?.members) return null;
  const member = team.members.find((m: any) => m.participantId === participantId);
  return member?.role || null;
}

/**
 * Checks if user can submit (lead or co_lead only)
 */
function canUserSubmit(role: TeamRole | null): boolean {
  return role === "lead" || role === "co_lead";
}

function workflowAction(step: WorkflowStep, progress: TeamWorkflowProgress) {
  const state = workflowStepState(step, progress);
  if (state.locked) return { label: "View programme stages", href: "/participant/submissions" };

  const labels = {
    team: "Find or form a team",
    problem: "Browse briefs",
    proposal: "Open proposal",
    warmup: "Open team warmup",
    evaluation: "View evaluation status",
    build: "Open final submission",
  };
  let label = labels[step.key];
  if (state.awaitingRegistration) label = "Go to team registration";
  else if (state.awaitingAssignment) label = "View rankings";
  else if (step.key === "problem" && progress.team?.briefPreference === "own") label = "Open team brief";
  else if (step.key === "proposal" && (step.status === "awaiting_review" || !progress.canEdit)) label = "View proposal";
  return { label, href: workflowStepHref(step, progress) };
}

function DashboardLoading() {
  const [takingLonger, setTakingLonger] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setTakingLonger(true), 12000);
    return () => clearTimeout(timer);
  }, []);
  return <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
    <Loader2 aria-label="Loading your dashboard" className="h-8 w-8 text-primary motion-safe:animate-spin" />
    <p role="status">Loading your dashboard…</p>
    {takingLonger && <>
      <p className="max-w-sm text-sm text-muted-foreground">This is taking longer than expected. Check your connection, then try reloading.</p>
      <Button onClick={() => window.location.reload()}>Reload page</Button>
      <a href="/participant/login" className="underline" onClick={() => useAuthStore.getState().logout()}>Back to sign in</a>
    </>}
  </div>;
}

function DashboardContent() {
  const router = useRouter();
  const { data: participant, isLoading, refetch, isFetching } = useCurrentParticipant();
  const { data: team, isLoading: teamLoading } = useMyTeam(participant?.id || "");
  // The authenticated profile already includes this participant's cohort.
  // The general /cohorts/:id endpoint is restricted to staff.
  const cohort = participant?.cohort;
  const { data: workflow, isLoading: workflowLoading } = useTeamWorkflow();
  const { data: stages, isLoading: stagesLoading } = useStages(participant?.cohortId, true);
  const hasFixedWorkflow = stages?.some(stage => !!stage.workflowKey);

  useEffect(() => {
    // Redirect to onboarding if not complete
    if (participant && !participant.onboardingComplete) {
      router.push("/participant/onboarding");
    }
  }, [participant, router]);

  // Calculate user's role in team
  const userRole = useMemo(() => {
    if (!team || !participant) return null;
    return getMemberRole(team, participant.id);
  }, [team, participant]);

  // Process stages with status and permissions
  const stagesWithStatus: StageWithStatus[] = useMemo(() => {
    if (!stages) return [];
    
    const userCanSubmit = canUserSubmit(userRole);

    return stages.map((stage) => {
      const startDate = stage.startDate ? new Date(stage.startDate) : null;
      const deadline = new Date(stage.deadline);
      
      let status: "upcoming" | "open" | "closed";
      if (stage.teamTiming) {
        status = !stage.teamTiming.unlocked ? "upcoming" : stage.teamTiming.dueAt && isPast(new Date(stage.teamTiming.dueAt)) && !stage.allowLateSubmissions ? "closed" : "open";
      } else if (startDate && isFuture(startDate)) {
        status = "upcoming";
      } else if (isPast(deadline) && !stage.allowLateSubmissions) {
        status = "closed";
      } else if (isPast(deadline) && stage.allowLateSubmissions) {
        status = "open"; // Late submissions allowed
      } else {
        status = "open";
      }

      return {
        ...stage,
        status,
        daysRemaining: getDaysRemaining(stage.deadline),
        canSubmit: userCanSubmit && status === "open" && (!stage.workflowKey || (["proposal", "warmup", "build"].includes(stage.workflowKey) && workflow?.steps.find(step => step.key === stage.workflowKey)?.status !== "locked")),
      };
    }).sort((a, b) => a.number - b.number);
  }, [stages, userRole, workflow]);

  // Get active (open) stages
  const activeStages = useMemo(() => {
    return stagesWithStatus.filter((s) => s.status === "open" && (!s.workflowKey || (["proposal", "warmup", "build"].includes(s.workflowKey) && workflow?.steps.find(step => step.key === s.workflowKey)?.status === "available")));
  }, [stagesWithStatus, workflow]);

  // Calculate overall progress
  const { currentPhase, legacyProgress } = useMemo(() => {
    const hasTeam = !!team;
    const hasBrief = !!team?.briefId;
    const phase = getCurrentPhase(hasTeam, hasBrief);
    
    // Progress calculation:
    // Phase 1 (Team Formation): 0-25%
    // Phase 2 (Brief Selection): 25-50%
    // Phase 3 (Challenge): 50-100% (based on stage completion)
    let percent = 0;
    if (hasTeam) percent = 25;
    if (hasBrief) percent = 50;
    
    // In challenge phase, add progress based on stages
    if (hasBrief && stagesWithStatus.length > 0) {
      const closedStages = stagesWithStatus.filter((s) => s.status === "closed").length;
      const stageProgress = (closedStages / stagesWithStatus.length) * 50;
      percent = 50 + stageProgress;
    }

    return {
      currentPhase: phase,
      legacyProgress: Math.round(percent),
    };
  }, [team, stagesWithStatus]);

  if (!isLoading && !participant) {
    return <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-xl font-semibold">We couldn’t load your profile</h1>
      <p className="max-w-sm text-muted-foreground">Check your connection and try again. Your saved profile and team have not been changed.</p>
      <Button disabled={isFetching} onClick={() => refetch()}>{isFetching ? "Trying again…" : "Try again"}</Button>
      <a href="/participant/login" className="underline" onClick={() => useAuthStore.getState().logout()}>Back to sign in</a>
    </div>;
  }

  if (isLoading || teamLoading || stagesLoading) {
    return <DashboardLoading />;
  }

  // Don't render until we know onboarding is complete
  if (!participant?.onboardingComplete) {
    return <DashboardLoading />;
  }

  const hasTeam = !!team;
  const hasBrief = !!team?.briefId;
  const currentStep = hasFixedWorkflow ? workflow?.steps.find(step => !step.completed) : undefined;
  const currentState = currentStep && workflow ? workflowStepState(currentStep, workflow) : undefined;
  const completedSteps = workflow?.steps.filter(step => step.completed).length ?? 0;
  const programmeComplete = hasFixedWorkflow && !!workflow && !currentStep;
  const awaitingProposalReview = currentStep?.key === "proposal" && currentStep.status === "awaiting_review";
  const canWorkOnWarmup = workflow?.steps.some(step => step.key === "warmup" && !step.completed && !workflowStepState(step, workflow).locked);
  const currentDeadline = currentStep && currentState && !currentState.locked && !currentState.awaitingRegistration ? currentStep.deadline : undefined;
  const upcomingWorkflowDeadlines = workflow ? workflow.steps.filter(step => {
    const state = workflowStepState(step, workflow);
    return !step.completed && step.status !== "awaiting_review" && !!step.deadline && !state.locked && !state.awaitingRegistration && (!currentDeadline || step !== currentStep);
  }).slice(0, 2) : [];
  const showDeadlineSummary = !hasFixedWorkflow || (!!workflow && (upcomingWorkflowDeadlines.length > 0 || !currentDeadline));

  const action = currentStep && workflow
    ? workflowAction(currentStep, workflow)
    : hasFixedWorkflow || hasBrief
      ? { label: "View programme stages", href: "/participant/submissions" }
      : hasTeam
        ? { label: "Browse briefs", href: "/participant/briefs" }
        : { label: "Find or form a team", href: "/participant/team" };
  const stageTitle = programmeComplete ? "Programme complete"
    : currentStep?.name ?? (hasFixedWorkflow ? workflowLoading ? "Loading programme progress" : "Programme progress unavailable" : currentPhase.label);
  const stageLabel = hasFixedWorkflow && workflow
    ? currentStep ? `Stage ${currentStep.number} of ${workflow.steps.length}` : `${completedSteps} of ${workflow.steps.length} stages complete`
    : hasFixedWorkflow ? "Programme progress" : `Phase ${currentPhase.number} of 3`;
  const guidance = currentState && (currentState.locked || currentState.awaitingRegistration)
    ? currentState.explanation
    : currentState?.awaitingAssignment ? "Your team’s rankings are saved. ATF will assign the brief."
      : awaitingProposalReview
        ? canWorkOnWarmup ? "Your proposal is under review. You can work on Team warmup in the meantime." : "Your proposal is submitted. Check the proposal page for the review decision."
        : undefined;
  const roleLabel = userRole === "lead" ? "Team lead" : userRole === "co_lead" ? "Co-lead" : userRole === "member" ? "Team member" : undefined;
  const briefTitle = team?.brief?.title ?? workflow?.team?.briefTitle;

  return (
    <ParticipantLayout>
      <div className="space-y-5 pb-6 sm:space-y-6 lg:pb-10">
        <header className="space-y-1.5 pt-1 sm:pt-3">
          {cohort?.name && <p className="text-sm font-semibold text-sidebar-foreground">{cohort.name}</p>}
          <h1 className="text-2xl font-bold tracking-tight sm:text-4xl">Welcome, {participant.firstName}</h1>
        </header>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,21rem)] xl:gap-5">
          <section aria-labelledby="dashboard-stage-title" className="relative isolate flex min-w-0 flex-col overflow-hidden rounded-2xl border border-rose-200/80 bg-card p-5 shadow-sm sm:p-7 lg:p-8 dark:border-rose-900/60">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,var(--accent),transparent_72%)]" />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-rose-700 dark:text-rose-300">{stageLabel}</span>
              {currentState && <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-xs font-semibold text-foreground">
                {currentState.locked ? <Lock aria-hidden="true" className="h-3 w-3 shrink-0" /> : <Clock aria-hidden="true" className="h-3 w-3 shrink-0 text-rose-700 dark:text-rose-300" />}
                {currentState.label}
              </span>}
            </div>
            <h2 id="dashboard-stage-title" className="mt-3 text-2xl font-bold tracking-tight text-foreground [overflow-wrap:anywhere] sm:text-3xl lg:text-4xl">{stageTitle}</h2>
            {guidance && <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">{guidance}</p>}
            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
              <Button asChild className="group min-h-11 rounded-lg bg-[#cf002d] px-4 text-white hover:bg-[#b60027] motion-reduce:transition-none">
                <Link href={action.href}>{action.label}<ArrowRight aria-hidden="true" className="h-4 w-4 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" /></Link>
              </Button>
              {currentStep && currentDeadline && <StageCountdown timing={currentStep.timing} deadline={currentDeadline} awaitingReview={currentStep.status === "awaiting_review"} />}
            </div>
            <div className="mt-auto pt-5 sm:pt-6">
              {hasFixedWorkflow && workflow ? <>
                <div className="flex items-center justify-between gap-3 text-[0.8125rem] font-semibold text-sidebar-foreground">
                  <span>Programme progress</span>
                  <span className="tabular-nums">{completedSteps}/{workflow.steps.length} complete</span>
                </div>
                <div role="progressbar" aria-label="Programme progress" aria-valuenow={completedSteps} aria-valuemin={0} aria-valuemax={workflow.steps.length} aria-valuetext={`${completedSteps} of ${workflow.steps.length} stages complete`} className="mt-2 flex gap-1.5">
                  {workflow.steps.map(step => (
                    <span key={step.key} className={`h-1.5 flex-1 rounded-full motion-safe:transition-colors ${step.completed ? "bg-primary" : step === currentStep ? "bg-rose-200 dark:bg-rose-900" : "bg-muted"}`} />
                  ))}
                </div>
              </> : !hasFixedWorkflow && <div role="progressbar" aria-label="Programme progress" aria-valuenow={legacyProgress} className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary motion-safe:transition-[width]" style={{ width: `${legacyProgress}%` }} />
              </div>}
            </div>
          </section>

          <section aria-labelledby="dashboard-team-brief-title" className="min-w-0 rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
            <h2 id="dashboard-team-brief-title" className="px-1 text-base font-semibold tracking-tight">Team and brief</h2>
            <div className="mt-2 divide-y">
              <Link href="/participant/team" className="group flex min-w-0 items-center gap-3 rounded-md px-1 py-3 motion-safe:transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border bg-muted/50 text-foreground">
                  <Users aria-hidden="true" className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{team?.name ? "My team" : "Find a team"}</span>
                  {team?.name && <span className="mt-0.5 block text-sm leading-snug text-sidebar-foreground [overflow-wrap:anywhere]">{team.name}{roleLabel && ` · ${roleLabel}`}</span>}
                </span>
                <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" />
              </Link>
              <Link href={team?.briefId ? `/participant/briefs/${team.briefId}` : "/participant/briefs"} className="group flex min-w-0 items-center gap-3 rounded-md px-1 py-3 motion-safe:transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border bg-muted/50 text-foreground">
                  <FileText aria-hidden="true" className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{hasBrief ? "Our brief" : "View briefs"}</span>
                  {hasBrief && briefTitle && <span className="mt-0.5 block text-sm leading-snug text-sidebar-foreground [overflow-wrap:anywhere]">{briefTitle}</span>}
                  {team?.brief?.organization?.name && <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{team.brief.organization.name}</span>}
                </span>
                <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" />
              </Link>
            </div>
            {userRole === "member" && <p className="mt-2 px-1 text-xs leading-relaxed text-muted-foreground">Your team lead or co-lead submits on behalf of the team.</p>}
          </section>
        </div>

        {hasFixedWorkflow && <TeamWorkflowOverview compact />}

        {/* Legacy cohort stages */}
        {!hasFixedWorkflow && hasBrief && activeStages.length > 0 && (
          <div className="rounded-lg border bg-card p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-primary" />
                <h2 className="font-semibold">Active Stages</h2>
                <span className="text-xs text-muted-foreground">
                  ({activeStages.length} open)
                </span>
              </div>
              <Link 
                href="/participant/submissions" 
                className="text-xs text-primary hover:underline flex items-center gap-1"
              >
                View All
                <ChevronRight className="h-3 w-3" />
              </Link>
            </div>
            <div className="space-y-3">
              {activeStages.map((stage) => (
                <Link
                  key={stage.id}
                  href={`/participant/submissions/${stage.id}`}
                  className="flex items-center justify-between p-3 rounded-lg border bg-background hover:bg-accent transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground text-sm font-bold">
                      {stage.number}
                    </div>
                    <div>
                      <div className="font-medium text-sm">{stage.name}</div>
                      <div className="text-xs text-muted-foreground">
                        Due: <time dateTime={stage.deadline}>{formatUtcDeadline(stage.deadline)}</time>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {stage.daysRemaining !== null && stage.daysRemaining <= 3 && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400">
                        {stage.daysRemaining === 0 ? "Due today" : `${stage.daysRemaining}d left`}
                      </span>
                    )}
                    {!stage.canSubmit && (
                      <Lock className="h-4 w-4 text-muted-foreground" />
                    )}
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                </Link>
              ))}
            </div>
          </div>
        )}

        {showDeadlineSummary && <section aria-labelledby="dashboard-deadlines-title" className="rounded-2xl border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-muted-foreground" />
            <h2 id="dashboard-deadlines-title" className="font-semibold">Upcoming deadlines</h2>
          </div>
          <div className="mt-3 space-y-3">
            {hasFixedWorkflow ? <>
              {upcomingWorkflowDeadlines.map(step => <DeadlineItem key={step.key} title={`Stage ${step.number}: ${step.name}`} subtitle="Programme milestone" deadline={step.deadline!} timing={step.timing} />)}
              {workflow && !upcomingWorkflowDeadlines.length && <p className="text-sm text-muted-foreground">No deadlines for open stages</p>}
            </> : <>
            {/* Team Formation Deadline */}
            {!hasTeam && cohort?.deadlines?.teamFormationEnd && (
              <DeadlineItem
                title="Team Formation"
                subtitle="Form your team"
                deadline={cohort.deadlines.teamFormationEnd}
              />
            )}
            
            {/* Brief Selection Deadline */}
            {hasTeam && !hasBrief && cohort?.deadlines?.briefSelectionEnd && (
              <DeadlineItem
                title="Brief Selection"
                subtitle="Choose your challenge"
                deadline={cohort.deadlines.briefSelectionEnd}
              />
            )}

            {/* Stage Deadlines (show next 2 open stages) */}
            {hasBrief && activeStages.slice(0, 2).map((stage) => (
              <DeadlineItem
                key={stage.id}
                title={`Stage ${stage.number}: ${stage.name}`}
                subtitle="Submit your work"
                deadline={stage.deadline}
              />
            ))}

            {/* Demo Day */}
            {cohort?.deadlines?.demoDay && hasBrief && (
              <DeadlineItem
                title="Demo Day"
                subtitle="Final presentations"
                deadline={cohort.deadlines.demoDay}
                variant="highlight"
              />
            )}

            {/* No deadlines message */}
            {!cohort?.deadlines?.teamFormationEnd && 
             !cohort?.deadlines?.briefSelectionEnd && 
             activeStages.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No upcoming deadlines
              </p>
            )}
            </>}
          </div>
        </section>}
      </div>
    </ParticipantLayout>
  );
}

/**
 * Deadline item component with countdown
 */
function DeadlineItem({ 
  title, 
  subtitle, 
  deadline,
  timing,
  variant = "default" 
}: { 
  title: string; 
  subtitle: string; 
  deadline: string;
  timing?: StageClock;
  variant?: "default" | "highlight";
}) {
  const deadlineDate = new Date(deadline);
  const isPastDeadline = isPast(deadlineDate);
  const daysLeft = getDaysRemaining(deadline);
  const isUrgent = daysLeft !== null && daysLeft <= 3 && !isPastDeadline;

  if (isPastDeadline && !timing) return null; // Don't show past deadlines

  return (
    <div className={`flex items-center justify-between ${
      variant === "highlight" ? "p-2 rounded-lg bg-primary/5" : ""
    }`}>
      <div>
        <div className={`text-sm font-medium ${variant === "highlight" ? "text-primary" : ""}`}>
          {title}
        </div>
        <div className="text-xs text-muted-foreground">{subtitle}</div>
      </div>
      <div className={`flex items-center gap-1 text-sm ${
        isUrgent 
          ? "text-red-600 dark:text-red-400 font-medium" 
          : "text-muted-foreground"
      }`}>
        <Clock className="h-3.5 w-3.5" />
        {timing ? <StageCountdown timing={timing} deadline={deadline} /> : formatDeadline(deadline)}
      </div>
    </div>
  );
}

export default function ParticipantDashboardPage() {
  return (
    <ProtectedRoute portal="participant">
      <DashboardContent />
    </ProtectedRoute>
  );
}
