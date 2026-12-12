"use client";

import { use } from "react";
import { useRouter } from "next/navigation";
import { FileText, MessageSquareWarning } from "lucide-react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { BriefForm } from "@/components/briefs/brief-form";
import { PartnerLayout } from "@/components/layouts";
import { PortalBackLink, PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import { useBrief, useUpdateBrief, type UpdateBriefDto } from "@/lib/api/hooks/use-briefs";

function EditBriefContent({ id }: { id: string }) {
  const router = useRouter();
  const result = useBrief(id);
  const update = useUpdateBrief();
  const brief = result.data;
  const href = `/partners/briefs/${id}`;
  const canEdit = brief?.status === "draft" || brief?.status === "revision_requested";

  async function handleSubmit(data: UpdateBriefDto) {
    try {
      await update.mutateAsync({ id, data });
      router.push(href);
    } catch {
      // The mutation reports the error and the form stays open.
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PortalBackLink href={brief ? href : "/partners/briefs"}>{brief ? "Back to Brief" : "Back to Briefs"}</PortalBackLink>
      <PortalPageHeader title="Edit Brief" description={brief?.title} />

      {result.isLoading ? <PortalPageState loading title="Loading brief…" /> :
        result.isError || !brief ? <PortalPageState title="Couldn’t load this brief" icon={FileText} retry={() => void result.refetch()} /> :
        !canEdit ? <PortalPageState title="This brief can’t be edited" icon={FileText} description="You can edit drafts and briefs with revision requests." /> :
        <>
          {brief.status === "revision_requested" && brief.reviewFeedback && (
            <div className="flex items-start gap-3 rounded-2xl border border-amber-500/25 bg-amber-500/10 p-4 text-amber-900 dark:text-amber-200">
              <MessageSquareWarning aria-hidden className="mt-0.5 size-5 shrink-0" />
              <div className="min-w-0">
                <h2 className="font-bold">Revision Feedback</h2>
                <p className="mt-1 break-words text-sm">{brief.reviewFeedback}</p>
              </div>
            </div>
          )}
          <div className="rounded-2xl border bg-card p-4 shadow-sm sm:p-6">
            <BriefForm
              brief={brief}
              cohortId={brief.cohortId}
              organizationId={brief.organizationId}
              onSubmit={handleSubmit}
              onCancel={() => router.push(href)}
              isLoading={update.isPending}
            />
          </div>
        </>}
    </div>
  );
}

export default function EditBriefPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <ProtectedRoute portal="partner"><PartnerLayout><EditBriefContent id={id} /></PartnerLayout></ProtectedRoute>;
}
