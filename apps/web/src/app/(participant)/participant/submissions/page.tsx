"use client";

import { Loader2 } from "lucide-react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { ParticipantLayout } from "@/components/layouts";
import { TeamWorkflowOverview } from "@/components/submissions/team-workflow-overview";
import { Button } from "@/components/ui/button";
import { useCurrentParticipant } from "@/lib/api/hooks/use-participants";

function SubmissionsContent() {
  const { data: participant, isLoading, isError, refetch } = useCurrentParticipant();

  return (
    <ParticipantLayout>
      <div className="space-y-5 pb-6 sm:space-y-6 sm:pb-8">
        <header className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Submissions</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Track your team’s progress and see what to submit at each stage.
          </p>
        </header>

        {isLoading ? (
          <p role="status" className="flex items-center gap-2 rounded-2xl border bg-card p-5 text-sm text-muted-foreground">
            <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> Loading participant profile…
          </p>
        ) : isError ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-5 text-sm">
            <p>Could not load your profile.</p>
            <Button variant="outline" onClick={() => void refetch()}>Try again</Button>
          </div>
        ) : participant?.cohortId ? (
          <TeamWorkflowOverview />
        ) : (
          <div className="rounded-2xl border bg-card p-5 text-sm text-muted-foreground sm:p-7">
            You need to be enrolled in a cohort to view submissions.
          </div>
        )}
      </div>
    </ParticipantLayout>
  );
}

export default function SubmissionsPage() {
  return (
    <ProtectedRoute portal="participant">
      <SubmissionsContent />
    </ProtectedRoute>
  );
}
