"use client";

import { PortalBackLink, PortalPageHeader } from "@/components/ui/portal-page";
import { useRouter } from "next/navigation";
import { StaffLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { CohortForm } from "@/components/cohorts/cohort-form";
import { useCreateCohort } from "@/lib/api/hooks/use-cohorts";

function NewCohortContent() {
  const router = useRouter();
  const createMutation = useCreateCohort();

  const handleSubmit = async (data: any) => {
    const result = await createMutation.mutateAsync(data);
    router.push(`/staff/cohorts/${result.id}`);
  };

  const handleCancel = () => {
    router.push("/staff/cohorts");
  };

  return (
    <StaffLayout>
      <div className="space-y-6">
        <PortalBackLink href="/staff/cohorts">Back to cohorts</PortalBackLink>
        <PortalPageHeader title="Create Cohort" description="Set up a new AI Challenge cohort" />

        <div className="rounded-lg border bg-card p-6">
          <CohortForm
            onSubmit={handleSubmit}
            onCancel={handleCancel}
            isLoading={createMutation.isPending}
          />
        </div>
      </div>
    </StaffLayout>
  );
}

export default function NewCohortPage() {
  return (
    <ProtectedRoute portal="staff">
      <NewCohortContent />
    </ProtectedRoute>
  );
}
