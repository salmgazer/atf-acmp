"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TEAM_BRIEF_FIELDS, FormAnswers } from "@acmp/shared";
import { api } from "@/lib/api/client";
import { FileUrl } from "@/lib/api/hooks/use-submissions";
import { ProgrammeFields } from "./programme-fields";
import { ProgrammeAttachments } from "./programme-attachments";
import { StaffOnly } from "@/components/auth/staff-only";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";

type ReviewAction = "approved" | "revision_requested" | "rejected";
interface TeamBriefReviewDetails {
  answers: FormAnswers;
  fileUrls: FileUrl[];
  minimumConsultations: number;
  suitabilityWarnings?: string[];
  suitabilityRevision?: string;
  history?: Array<{ action?: string; feedback?: string; suitabilityException?: { warnings: string[] } }>;
}

export function TeamBriefReview({ briefId, status }: { briefId: string; status: string }) {
  const client = useQueryClient();
  const [feedback, setFeedback] = useState("");
  const [verified, setVerified] = useState(false);
  const [acknowledgedRevision, setAcknowledgedRevision] = useState<string>();
  const queryKey = ["admin", "team-brief", briefId];
  const details = useQuery({ queryKey, queryFn: () => api.get<TeamBriefReviewDetails>(`/admin/team-workflow/briefs/${briefId}`) });
  const review = useMutation({
    mutationFn: (action: ReviewAction) => api.post(`/admin/team-workflow/briefs/${briefId}/review`, {
      action,
      feedback,
      contactVerified: verified,
      ...(action === "approved" && details.data?.suitabilityWarnings?.length && { acknowledgedSuitabilityRevision: acknowledgedRevision }),
    }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["briefs"] });
      client.invalidateQueries({ queryKey });
    },
  });
  if (details.isLoading) return <p>Loading team evidence…</p>;
  if (details.isError || !details.data) return <p role="alert">Could not load the private team brief answers. <Button onClick={() => details.refetch()}>Retry</Button></p>;
  const { suitabilityWarnings = [], suitabilityRevision } = details.data;
  const hasWarnings = suitabilityWarnings.length > 0;
  const acknowledged = !!suitabilityRevision && acknowledgedRevision === suitabilityRevision;
  const recordedException = status === "approved" && details.data.history?.find(entry => entry.action === "approved" && entry.suitabilityException);
  const canReview = ["submitted", "in_review"].includes(status);
  const canSubmit = !!feedback.trim() && !review.isPending;

  return <section className="space-y-5">
    <div className="rounded-xl border bg-card p-5">
      <h2 className="text-lg font-semibold">Team brief review</h2>
      <p className="mt-2 text-sm text-muted-foreground">Review problem evidence, contact support, sensitivities and conflicts. Fit and impact are separate scores. Approval links this brief to its originating team. Other teams can see it only with explicit sharing consent.</p>
      <p className="mt-2 text-sm">Minimum consultations: {details.data.minimumConsultations}.</p>
    </div>
    {recordedException && <section className="space-y-2 rounded-xl border bg-card p-5">
      <h3 className="font-semibold">Approved with a suitability exception</h3>
      <p className="whitespace-pre-wrap break-words text-sm">{recordedException.feedback}</p>
    </section>}
    <ProgrammeFields fields={TEAM_BRIEF_FIELDS} answers={details.data.answers} readOnly />
    <ProgrammeAttachments files={details.data.fileUrls || []} change={() => {}} readOnly />
    {canReview && <StaffOnly permission="review">
      <div className="space-y-4 rounded-xl border bg-card p-5">
        {hasWarnings && <section aria-labelledby="brief-suitability-warnings" className="space-y-2 rounded-lg border border-amber-400/60 bg-amber-50 p-4 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
          <h3 id="brief-suitability-warnings" className="font-semibold">Suitability warnings</h3>
          <ul className="list-disc space-y-1 pl-5">{suitabilityWarnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
          <p>Request changes if the evidence is incomplete. If you approve, explain which evidence supports your decision.</p>
          <label className="flex items-start gap-2">
            <Checkbox className="mt-0.5" checked={acknowledged} disabled={review.isPending || !suitabilityRevision} onCheckedChange={value => setAcknowledgedRevision(value === true ? suitabilityRevision : undefined)} />
            I reviewed the suitability warnings and approve this brief as an exception.
          </label>
        </section>}
        <Label htmlFor="team-brief-review-feedback">Review reason (required)</Label>
        <Textarea id="team-brief-review-feedback" maxLength={5000} value={feedback} onChange={event => setFeedback(event.target.value)} />
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={verified} onCheckedChange={value => setVerified(value === true)} />I verified the contact&apos;s support and scored answers on a call.</label>
        {review.isError && <p role="alert" className="text-sm text-destructive">{review.error.message}</p>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={!canSubmit || (hasWarnings && !acknowledged)} onClick={() => review.mutate("approved")}>{hasWarnings ? "Approve with exception" : "Approve team brief"}</Button>
          <Button variant="outline" disabled={!canSubmit} onClick={() => review.mutate("revision_requested")}>Request changes</Button>
          <Button variant="destructive" disabled={!canSubmit} onClick={() => review.mutate("rejected")}>Decline brief</Button>
        </div>
      </div>
    </StaffOnly>}
  </section>;
}
