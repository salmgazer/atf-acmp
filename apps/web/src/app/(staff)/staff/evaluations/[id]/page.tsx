"use client";

import { use } from "react";
import Link from "next/link";
import { Edit } from "lucide-react";
import { StaffOnly } from "@/components/auth/staff-only";
import { StaffLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { Button } from "@/components/ui/button";
import { PortalBackLink, PortalPageHeader, PortalRecordState } from "@/components/ui/portal-page";
import { EvaluationDetail } from "@/components/evaluations";
import { useEvaluation } from "@/lib/api/hooks/use-evaluations";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default function EvaluationDetailPage({ params }: PageProps) {
  const { id } = use(params);
  const { data: evaluation, isLoading, error, refetch } = useEvaluation(id);

  return (
    <ProtectedRoute portal="staff">
      <StaffLayout>
        <div className="mx-auto max-w-6xl space-y-5">
          <PortalBackLink href="/staff/evaluations">Back to evaluations</PortalBackLink>
          <PortalPageHeader
            title={evaluation?.team?.name || "Evaluation details"}
            description={evaluation?.stage ? `Stage ${evaluation.stage.number} · ${evaluation.stage.name}` : undefined}
            action={evaluation && (
              <StaffOnly permission="review">
                <Button asChild>
                  <Link href={`/staff/evaluations/${id}/score`}><Edit aria-hidden /> Human Score</Link>
                </Button>
              </StaffOnly>
            )}
          />
          {evaluation ? <EvaluationDetail evaluation={evaluation} /> :
            <PortalRecordState record="evaluation" loading={isLoading} error={error} retry={refetch} />}
        </div>
      </StaffLayout>
    </ProtectedRoute>
  );
}
