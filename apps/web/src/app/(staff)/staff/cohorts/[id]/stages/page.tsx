"use client";

import { PortalBackLink, PortalPageHeader } from "@/components/ui/portal-page";
import { use } from "react";
import { TeamDeadlineStages } from "@/components/stages/team-deadline-stages";
import { StageList } from "@/components/stages";
import { StaffLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";

interface PageProps {
  params: Promise<{ id: string }>;
}

function StagesContent({ cohortId }: { cohortId: string }) {
  return (
    <StaffLayout>
      <div className="space-y-6">
        <PortalBackLink href={`/staff/cohorts/${cohortId}`}>Back to cohort</PortalBackLink>
        <PortalPageHeader title="Stages" description="Configure submission stages and deadlines for this cohort" />

        <TeamDeadlineStages cohortId={cohortId} />
        <StageList cohortId={cohortId} />
      </div>
    </StaffLayout>
  );
}

export default function CohortStagesPage({ params }: PageProps) {
  const { id: cohortId } = use(params);

  return (
    <ProtectedRoute portal="staff">
      <StagesContent cohortId={cohortId} />
    </ProtectedRoute>
  );
}
