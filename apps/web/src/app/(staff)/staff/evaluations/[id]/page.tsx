"use client";

import { use } from "react";
import Link from "next/link";
import { Edit, FileText, Users } from "lucide-react";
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
  const isProposal = evaluation?.stage?.workflowKey === "proposal" || !!evaluation?.proposalContext;

  return (
    <ProtectedRoute portal="staff">
      <StaffLayout>
        <div className="mx-auto max-w-6xl space-y-5">
          <PortalBackLink href="/staff/evaluations">Back to evaluations</PortalBackLink>
          <PortalPageHeader
            title={evaluation ? `${isProposal ? "Proposal evaluation" : "Evaluation"} — ${evaluation.team?.name || "Team"}` : "Evaluation details"}
            description={evaluation?.stage ? `Stage ${evaluation.stage.number} · ${evaluation.stage.name}` : undefined}
            action={evaluation && (
              !isProposal && <StaffOnly permission="review">
                <Button asChild>
                  <Link href={`/staff/evaluations/${id}/score`}><Edit aria-hidden /> Human Score</Link>
                </Button>
              </StaffOnly>
            )}
          />
          {evaluation && <nav aria-label="Evaluation related records" className="flex flex-wrap gap-2">
            <Button asChild variant="outline"><Link href={`/staff/teams/${evaluation.teamId}`}><Users aria-hidden className="size-4" /> View team</Link></Button>
            {evaluation.brief ? <Button asChild variant="outline"><Link href={`/staff/briefs/${evaluation.brief.id}`} title={evaluation.brief.title}><FileText aria-hidden className="size-4" /> View brief</Link></Button> : <span className="self-center px-2 text-sm text-muted-foreground">No brief currently assigned</span>}
          </nav>}
          {evaluation ? <EvaluationDetail evaluation={evaluation} /> :
            <PortalRecordState record="evaluation" loading={isLoading} error={error} retry={refetch} />}
        </div>
      </StaffLayout>
    </ProtectedRoute>
  );
}
