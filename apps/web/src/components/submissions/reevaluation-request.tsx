"use client";
import { useState } from "react";
import { useAuthStore } from "@/lib/stores/auth-store";
import { useTeamWorkflow } from "@/lib/api/hooks/use-team-workflow";
import { useReevaluationRequests, useReevaluationAction } from "@/lib/api/hooks/use-reevaluation";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { formatUtcDeadline } from "@/lib/utc-deadline";
export function ReevaluationRequestControl({ stageId, eligible = true }: { stageId: string; eligible?: boolean }) {
  const workflow = useTeamWorkflow();
  const view = useAuthStore(s => s.user?.impersonation);
  const requests = useReevaluationRequests({ stageId, limit: 100 }, false, eligible);
  const send = useReevaluationAction();
  const [open, setOpen] = useState(false), [reason, setReason] = useState('');
  if (!eligible) return null;
  const history = requests.data?.data || [];
  const pending = history.some(r => ['pending', 'human_review'].includes(r.status));
  return <section aria-label="Re-evaluation requests" className="space-y-3 rounded-xl border bg-card p-4">
    <div><h3 className="text-sm font-semibold">Need your stage reviewed again?</h3><p className="mt-1 text-sm text-muted-foreground">The team lead or co-lead can explain the issue to ATF. Your submission and published result stay saved.</p></div>
    {workflow.data?.canEdit && <Button type="button" variant="outline" disabled={!!view || pending || send.isPending || requests.isLoading || requests.isError} onClick={() => setOpen(true)}>{pending ? 'Review request pending' : 'Request re-evaluation'}</Button>}
    {requests.isError && <p role="alert" className="text-sm">Could not load request history. <Button type="button" variant="link" onClick={() => void requests.refetch()}>Retry</Button></p>}
    {!!history.length && <details><summary className="cursor-pointer text-sm font-medium">Request history ({requests.data?.total})</summary><ol className="mt-3 space-y-3">{history.map(r => <li key={r.id} className="rounded-lg bg-muted/50 p-3 text-sm"><p className="font-semibold">{({ pending: 'Awaiting staff review', human_review: 'Under review', re_enqueued: 'Review queued', completed: 'Review completed', declined: 'Request declined' } as Record<string,string>)[r.status] || 'Under review'} · {formatUtcDeadline(r.createdAt)}</p><p className="whitespace-pre-wrap">{r.reason}</p>{r.notes && <p className="mt-2">ATF: {r.notes}</p>}</li>)}</ol></details>}
    <Dialog open={open} onOpenChange={setOpen}><DialogContent><DialogHeader><DialogTitle>Request re-evaluation</DialogTitle><DialogDescription>Explain what should be reviewed and why. ATF will decide how to handle the request.</DialogDescription></DialogHeader>
      <Label htmlFor={`review-reason-${stageId}`}>Reason (required)</Label><Textarea id={`review-reason-${stageId}`} maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} placeholder="Describe the issue or the part of your result you would like reviewed…" /><p className="text-xs text-muted-foreground">10–2,000 characters</p>
      <DialogFooter><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button type="button" disabled={send.isPending || !!view || reason.trim().length < 10} onClick={async () => { try { await send.mutateAsync({ stageId, reason: reason.trim() }); setOpen(false); setReason(''); } catch { /* Mutation shows error. */ } }}>Send request</Button></DialogFooter>
    </DialogContent></Dialog>
  </section>;
}
