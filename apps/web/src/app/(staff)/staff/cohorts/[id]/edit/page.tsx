"use client";

import { PortalBackLink, PortalPageHeader, PortalRecordState } from "@/components/ui/portal-page";
import { use } from "react";
import { useRouter } from "next/navigation";
import { StaffLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { CohortForm } from "@/components/cohorts/cohort-form";
import { useCohort, useUpdateCohort } from "@/lib/api/hooks/use-cohorts";

function EditCohortContent({ id }: { id: string }) {
  const router = useRouter();
  const { data: cohort, isLoading, error, refetch } = useCohort(id);
  const updateMutation = useUpdateCohort();

  if (isLoading || !cohort) {
    return (
      <StaffLayout>
        <div className="space-y-4">
          <PortalBackLink href="/staff/cohorts">Back to cohorts</PortalBackLink>
          <PortalRecordState record="cohort" loading={isLoading} error={error} retry={refetch} />
        </div>
      </StaffLayout>
    );
  }

  const handleSubmit = async (data: any) => {
    await updateMutation.mutateAsync({ id, data });
    router.push(`/staff/cohorts/${id}`);
  };

  const handleCancel = () => {
    router.push(`/staff/cohorts/${id}`);
  };

  return (
    <StaffLayout>
      <div className="space-y-6">
        <PortalBackLink href={`/staff/cohorts/${id}`}>Back to cohort</PortalBackLink>
        <PortalPageHeader title="Edit Cohort" description={cohort.name} />

        <div className="rounded-lg border bg-card p-6">
          <CohortForm
            cohort={cohort}
            onSubmit={handleSubmit}
            onCancel={handleCancel}
            isLoading={updateMutation.isPending}
          />
        </div>
      </div>
    </StaffLayout>
  );
}

export default function EditCohortPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);

  return (
    <ProtectedRoute portal="staff">
      <EditCohortContent id={id} />
    </ProtectedRoute>
  );
}
