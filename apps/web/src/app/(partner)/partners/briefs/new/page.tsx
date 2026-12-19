"use client";

import { useRouter } from "next/navigation";
import { Building2, FileText } from "lucide-react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { BriefForm } from "@/components/briefs/brief-form";
import { PartnerLayout } from "@/components/layouts";
import { PortalBackLink, PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import { useCreateBrief, type CreateBriefDto, type UpdateBriefDto } from "@/lib/api/hooks/use-briefs";
import { useCurrentPartner } from "@/lib/api/hooks/use-organizations";
import { useMyPartnerVerticals } from "@/lib/api/hooks/use-verticals";

function NewBriefContent() {
  const router = useRouter();
  const organization = useCurrentPartner();
  const verticals = useMyPartnerVerticals();
  const partner = organization.data;
  const cohort = partner?.cohort;
  const creation = useCreateBrief();

  async function handleSubmit(data: CreateBriefDto | UpdateBriefDto) {
    try {
      const result = await creation.mutateAsync(data as CreateBriefDto);
      router.push(`/partners/briefs/${result.id}`);
    } catch {
      // The mutation reports the error and the form stays open.
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PortalBackLink href="/partners/briefs">Back to Briefs</PortalBackLink>
      <PortalPageHeader title="Create Brief" description={cohort ? `Describe a challenge for teams in ${cohort.name}.` : undefined} />

      {organization.isPending ? <PortalPageState loading title="Loading your partner account…" /> :
        organization.isError || !partner ? <PortalPageState title="Couldn’t load your partner account" retry={() => void organization.refetch()} /> :
        !cohort ? <PortalPageState icon={Building2} title="No Cohort Assigned" description="Contact the programme team to get your organization linked to a challenge cohort." /> :
        partner.canManage === false ? <PortalPageState icon={FileText} title="Brief creation is unavailable for this account" /> :
        verticals.isLoading ? <PortalPageState loading title="Loading verticals…" /> :
        verticals.isError ? <PortalPageState title="Couldn’t load verticals" retry={() => void verticals.refetch()} /> :
        <div className="rounded-2xl border bg-card p-4 shadow-sm sm:p-6">
          <BriefForm
            cohortId={cohort.id}
            organizationId={partner.id}
            verticals={verticals.data}
            onSubmit={handleSubmit}
            onCancel={() => router.push("/partners/briefs")}
            isLoading={creation.isPending}
          />
        </div>}
    </div>
  );
}

export default function NewBriefPage() {
  return <ProtectedRoute portal="partner"><PartnerLayout><NewBriefContent /></PartnerLayout></ProtectedRoute>;
}
