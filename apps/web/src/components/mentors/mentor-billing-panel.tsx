"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useStaffPermission } from "@/components/auth/staff-only";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from "@/components/ui/table";
import { TablePagination, type PageSize } from "@/components/ui/table-pagination";
import { useMentorBookedCalls, useRecordMentorPayment, useCompleteMentorPayment, type MentorPayment } from "@/lib/api/hooks/use-mentors";

const money = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
const date = (value: string) => new Date(value).toISOString().slice(0, 16).replace("T", " ") + " UTC";

export function MentorBillingPanel({ mentorId, rate, payments }: { mentorId: string; rate: number; payments: MentorPayment[] }) {
  const canManage = useStaffPermission("manage");
  const calls = useMentorBookedCalls(mentorId);
  const create = useRecordMentorPayment(), complete = useCompleteMentorPayment();
  const [selected, setSelected] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(10);
  const [dialog, setDialog] = useState<"create" | MentorPayment | null>(null);
  const [reference, setReference] = useState("");
  const [method, setMethod] = useState("");
  const availableIds = new Set(calls.data?.filter(call => call.status === "completed" && !call.paymentStatus).map(call => call.id));
  const effectiveSelected = selected.filter(id => availableIds.has(id));
  const amount = Math.round(effectiveSelected.length * rate * 100) / 100;
  const pending = payments.filter(payment => payment.status === "pending");
  async function save() {
    try {
      if (dialog === "create") { await create.mutateAsync({ mentorId, amount, sessionIds: effectiveSelected }); setSelected([]); toast.success("Pending payment recorded. Mark it paid after ATF pays."); }
      else if (dialog) { await complete.mutateAsync({ id: dialog.id, paymentReference: reference.trim(), paymentMethod: method.trim() || undefined }); toast.success("Payment marked paid"); }
      setDialog(null);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not record payment"); }
  }
  return <section className="overflow-hidden rounded-xl border bg-card" aria-label="Booked calls and payments">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4"><div><h2 className="text-lg font-semibold">Booked calls & payments</h2><p className="mt-1 text-sm text-muted-foreground">Only completed booked calls earn payment. Manual session logs are notes only.</p></div>
      {canManage && <Button variant="outline" disabled={!effectiveSelected.length || rate <= 0 || calls.isFetching} onClick={() => setDialog("create")}>Record payment{effectiveSelected.length ? ` (${effectiveSelected.length})` : ""}</Button>}
    </div>
    {rate <= 0 && <p role="status" className="m-4 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">No payable rate is configured. Set the cohort session rate or this mentor’s rate override before recording a payment.</p>}
    {calls.isError ? <div role="alert" className="p-4">Could not load booked calls. <Button variant="outline" onClick={() => void calls.refetch()}>Try again</Button></div> : calls.isLoading ? <p role="status" className="p-4 text-sm">Loading booked calls…</p> : !calls.data?.length ? <p className="p-4 text-sm text-muted-foreground">No booked calls yet.</p> : <>
      <Table scrollLabel="Booked mentor calls"><TableHeader><TableRow>{canManage && <TableHead className="w-12">Select</TableHead>}<TableHead>Team</TableHead><TableHead>Scheduled · UTC</TableHead><TableHead>Call status</TableHead><TableHead>Payment</TableHead></TableRow></TableHeader><TableBody>{calls.data.slice((page - 1) * pageSize, page * pageSize).map(call => <TableRow key={call.id}>
        {canManage && <TableCell><Checkbox aria-label={`Select ${call.teamName} call on ${date(call.scheduledAt)}`} disabled={!availableIds.has(call.id)} checked={effectiveSelected.includes(call.id)} onCheckedChange={checked => setSelected(value => checked ? [...value, call.id] : value.filter(id => id !== call.id))} /></TableCell>}
        <TableCell><Link className="font-medium hover:underline" href={`/staff/teams/${call.teamId}`}>{call.teamName}</Link><p className="mt-1 text-xs text-muted-foreground">{call.durationMinutes} minutes</p></TableCell><TableCell className="whitespace-nowrap text-xs">{date(call.scheduledAt)}</TableCell>
        <TableCell><Badge variant="outline">{call.status}</Badge></TableCell><TableCell className="text-sm">{call.paymentStatus === "completed" ? "Paid" : call.paymentStatus === "pending" ? "Payment pending" : call.status === "completed" ? "Not recorded" : "Not earned"}</TableCell>
      </TableRow>)}</TableBody></Table><div className="border-t p-3"><TablePagination page={page} pageSize={pageSize} totalItems={calls.data.length} totalPages={Math.ceil(calls.data.length / pageSize)} onPageChange={setPage} onPageSizeChange={value => { setPageSize(value); setPage(1); }} className="flex-wrap gap-3 [&>div]:flex-wrap" /></div>
    </>}
    {canManage && pending.length > 0 && <div className="space-y-3 border-t p-4"><h3 className="text-sm font-semibold">Pending payments</h3>{pending.map(payment => <div key={payment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 p-3"><p className="text-sm">{money(payment.amount)} · {payment.sessionsCount} calls</p><Button size="sm" variant="outline" onClick={() => { setDialog(payment); setReference(payment.paymentReference || ""); setMethod(payment.paymentMethod || ""); }}>Mark paid</Button></div>)}</div>}
    <Dialog open={dialog !== null} onOpenChange={open => { if (!open && !create.isPending && !complete.isPending) setDialog(null); }}><DialogContent><DialogHeader><DialogTitle>{dialog === "create" ? "Record pending payment" : "Confirm payment was made"}</DialogTitle><DialogDescription>{dialog === "create" ? `${effectiveSelected.length} completed booked calls × ${money(rate)} = ${money(amount)}. This records an amount to pay; it does not transfer money.` : "Use this only after ATF has paid the mentor. Add the external transfer reference for the audit record."}</DialogDescription></DialogHeader>
      {dialog && dialog !== "create" && <div className="space-y-3"><div className="space-y-2"><Label htmlFor="mentor-payment-reference">Payment reference (required)</Label><Input id="mentor-payment-reference" value={reference} maxLength={200} onChange={event => setReference(event.target.value)} /></div><div className="space-y-2"><Label htmlFor="mentor-payment-method">Payment method</Label><Input id="mentor-payment-method" value={method} maxLength={100} placeholder="Bank transfer, mobile money…" onChange={event => setMethod(event.target.value)} /></div></div>}
      <DialogFooter><Button variant="outline" disabled={create.isPending || complete.isPending} onClick={() => setDialog(null)}>Cancel</Button><Button disabled={create.isPending || complete.isPending || (dialog === "create" ? !effectiveSelected.length || rate <= 0 || calls.isFetching : !reference.trim())} onClick={() => void save()}>{create.isPending || complete.isPending ? "Saving…" : dialog === "create" ? "Record pending payment" : "Confirm paid"}</Button></DialogFooter>
    </DialogContent></Dialog>
  </section>;
}
