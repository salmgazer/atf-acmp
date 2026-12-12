"use client";

import Link from "next/link";
import { useState } from "react";
import { Bot, Loader2 } from "lucide-react";
import { StaffOnly } from "@/components/auth/staff-only";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { EvaluationDashboard } from "@/components/evaluations";
import { EvaluationHeader } from "@/components/evaluations/evaluation-header";
import { StaffLayout } from "@/components/layouts";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { PortalPageState } from "@/components/ui/portal-page";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCohorts } from "@/lib/api/hooks/use-cohorts";
import { useStages } from "@/lib/api/hooks/use-stages";
import { useStaffCohortStore } from "@/lib/stores/staff-cohort-store";

function EvaluationsContent() {
  const globalCohortId = useStaffCohortStore((state) => state.globalCohortId);
  const [localCohortId, setLocalCohortId] = useState<string | null>(null);
  const cohortId = localCohortId ?? globalCohortId ?? "";
  const cohorts = useCohorts({ limit: 100 });
  const stages = useStages(cohortId || undefined);
  const evaluatedStages = stages.data?.filter(stage => stage.requiresAiEvaluation) ?? [];

  const cohortFilter = (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Label htmlFor="evaluation-cohort" className="text-xs font-semibold text-muted-foreground">Cohort</Label>
      {cohorts.isLoading ? <Loader2 aria-label="Loading cohorts" className="size-4 motion-safe:animate-spin" /> : (
        <Select value={cohortId} onValueChange={setLocalCohortId}>
          <SelectTrigger id="evaluation-cohort" className="h-9 w-full min-w-0 bg-background sm:w-52">
            <SelectValue placeholder="Choose a cohort" />
          </SelectTrigger>
          <SelectContent>
            {cohorts.data?.data?.map(cohort => <SelectItem key={cohort.id} value={cohort.id}>{cohort.name}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
    </div>
  );

  if (cohortId && evaluatedStages.length) {
    return (
      <EvaluationDashboard
        key={cohortId}
        cohortId={cohortId}
        cohortFilter={cohortFilter}
        stages={evaluatedStages.map(stage => ({
          id: stage.id,
          name: stage.name,
          number: stage.number,
          workflowKey: stage.workflowKey,
          automaticProposalReview: stage.requirements?.proposalAiAutoApproval,
        }))}
      />
    );
  }

  return (
    <div className="space-y-4">
      <EvaluationHeader />
      <div className="rounded-2xl border bg-card p-4">{cohortFilter}</div>
      {cohorts.isError ? <PortalPageState title="Cohorts could not be loaded" retry={() => void cohorts.refetch()} />
        : cohorts.isLoading || (cohortId && stages.isLoading) ? <PortalPageState loading title="Loading evaluation stages…" />
        : !cohortId ? <PortalPageState icon={Bot} title="Choose a cohort to view evaluations" />
        : stages.isError ? <PortalPageState title="Evaluation stages could not be loaded" retry={() => void stages.refetch()} />
        : <PortalPageState icon={Bot} title="No AI evaluation stages" description="Enable AI evaluation in the cohort’s stage settings."
            action={
              <StaffOnly permission="manage">
                <Button variant="outline" asChild>
                  <Link href={`/staff/cohorts/${cohortId}/stages`}>Configure stages</Link>
                </Button>
              </StaffOnly>
            }
          />}
    </div>
  );
}

export default function EvaluationsPage() {
  return (
    <ProtectedRoute portal="staff">
      <StaffLayout><EvaluationsContent /></StaffLayout>
    </ProtectedRoute>
  );
}
