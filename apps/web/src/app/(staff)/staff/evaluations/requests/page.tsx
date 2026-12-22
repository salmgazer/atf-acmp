"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { useStaffPermission } from "@/components/auth/staff-only";
import { StaffLayout } from "@/components/layouts";
import { EvaluationActivityButton } from "@/components/evaluations/evaluation-activity";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { PortalBackLink, PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import { useStaffCohortStore } from "@/lib/stores/staff-cohort-store";
import { useReevaluationRequests, useReevaluationAction, type ReviewRequest } from "@/lib/api/hooks/use-reevaluation";
import { formatUtcDeadline } from "@/lib/utc-deadline";
export default function ReevaluationRequestsPage() {
  const router = useRouter(), canManage = useStaffPermission('manage');
  const cohortId = useStaffCohortStore(s => s.globalCohortId);
  const [status, setStatus] = useState('pending'), [page, setPage] = useState(1), [teamId, setTeamId] = useState(''), [stageId, setStageId] = useState('');
  const requests = useReevaluationRequests({ cohortId: cohortId || undefined, status: status || undefined, teamId: teamId || undefined, stageId: stageId || undefined, page, limit: 20 }, true);
  const review = useReevaluationAction(true), [notes, setNotes] = useState<Record<string, string>>({});
  async function act(r: ReviewRequest, action: string) {
    try { const response = await review.mutateAsync({ id: r.id, action, notes: notes[r.id] }); if (action === 'human_review' && response.evaluationId) router.push(`/staff/evaluations/${response.evaluationId}/score`); } catch { /* Mutation displays the error. */ }
  }
  return <ProtectedRoute portal="staff"><StaffLayout><div className="mx-auto max-w-6xl space-y-5"><PortalBackLink href="/staff/evaluations">Back to evaluations</PortalBackLink><PortalPageHeader title="Re-evaluation requests" description="Review team concerns, choose a re-run or score the submission, and retain the request history." />
    {!canManage ? <p>You do not have access to review these requests.</p> : <>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4"><Label htmlFor="request-status">Status</Label><select id="request-status" className="rounded-lg border bg-background p-2 text-sm" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}>{[['pending','Pending'],['human_review','Human review'],['re_enqueued','Re-enqueued'],['completed','Completed'],['declined','Declined'],['','All requests']].map(([v,l]) => <option key={v} value={v}>{l}</option>)}</select><span className="text-sm text-muted-foreground">{requests.data?.total ?? '…'} requests</span>{teamId && <Button variant="outline" onClick={() => { setTeamId(''); setStageId(''); setPage(1); }}>Clear team history filter</Button>}</div>
      {requests.isLoading ? <PortalPageState loading title="Loading requests…" /> : requests.isError ? <PortalPageState title="Could not load requests" retry={() => void requests.refetch()} /> : <>
        {requests.data?.data.map(r => <article key={r.id} className="space-y-4 rounded-2xl border bg-card p-5">
          <div className="flex flex-wrap justify-between gap-2"><div><Link className="font-semibold underline" href={`/staff/teams/${r.teamId}`}>{r.team.name}</Link><p className="text-sm text-muted-foreground">Stage {r.stage.number} · {r.stage.name} · Submission version {r.submissionVersion}</p></div><span className="text-sm font-semibold">{r.status.replace(/_/g,' ')}</span></div>
          <p className="text-sm">Requested by <Link className="underline" href={`/staff/participants/${r.requester.id}`}>{r.requester.name}</Link> · {formatUtcDeadline(r.createdAt)}</p><div className="rounded-xl bg-muted/50 p-4"><h2 className="text-xs font-semibold text-muted-foreground">Reason for re-evaluation</h2><p className="mt-2 whitespace-pre-wrap text-sm">{r.reason}</p></div>
          {r.reviewer && <p className="text-sm text-muted-foreground">Handled by {r.reviewer.name}{r.reviewedAt && ` · ${formatUtcDeadline(r.reviewedAt)}`}</p>}{r.notes && <p className="whitespace-pre-wrap text-sm">Staff notes: {r.notes}</p>}
          <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => { setTeamId(r.teamId); setStageId(r.stageId); setStatus(''); setPage(1); }}>Team’s stage request history</Button>{r.evaluationId && <Button asChild variant="outline"><Link href={`/staff/evaluations/${r.evaluationId}/score`}>Open human scoring</Link></Button>}{r.jobId && <EvaluationActivityButton jobId={r.jobId} />}</div>
          {['pending','human_review'].includes(r.status) && <div className="space-y-3 border-t pt-4"><Label htmlFor={`notes-${r.id}`}>Staff notes (required when declining)</Label><Textarea id={`notes-${r.id}`} maxLength={2000} value={notes[r.id] || ''} onChange={e => setNotes(n => ({ ...n, [r.id]: e.target.value }))} /><div className="flex flex-wrap gap-2">{r.status === 'pending' ? <><Button disabled={review.isPending} onClick={() => void act(r,'re_enqueue')}>Re-enqueue stage</Button><Button variant="outline" disabled={review.isPending} onClick={() => void act(r,'human_review')}>Review with human scoring</Button></> : <Button disabled={review.isPending} onClick={() => void act(r,'complete')}>Mark review complete</Button>}<Button variant="outline" disabled={review.isPending || !notes[r.id]?.trim()} onClick={() => void act(r,'decline')}>Decline request</Button></div><p className="text-xs text-muted-foreground">Re-enqueueing respects the stage queue’s active/paused state. Scores and decisions remain private until published.</p></div>}
        </article>)}
        {!requests.data?.data.length && <PortalPageState title="No requests found" />}
        <div className="flex items-center justify-between"><Button variant="outline" disabled={page <= 1} onClick={() => setPage(p => p-1)}>Previous</Button><span className="text-sm">Page {page} of {Math.max(1,requests.data?.totalPages || 1)}</span><Button variant="outline" disabled={page >= (requests.data?.totalPages || 1)} onClick={() => setPage(p => p+1)}>Next</Button></div>
      </>}
    </>}
  </div></StaffLayout></ProtectedRoute>;
}
