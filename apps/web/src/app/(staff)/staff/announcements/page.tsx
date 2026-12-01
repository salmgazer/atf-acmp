"use client";

import { useState } from "react";
import { format } from "date-fns";
import { Megaphone, Plus, Edit, Send, Archive, Trash2, Pin } from "lucide-react";
import { StaffLayout } from "@/components/layouts";
import { StaffOnly } from "@/components/auth/staff-only";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { SafeHtml } from "@/components/ui/safe-html";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AnnouncementStatusBadge } from "@/components/announcements";
import { useStaffCohortStore } from "@/lib/stores/staff-cohort-store";
import { useCohorts } from "@/lib/api/hooks/use-cohorts";
import { useAdminAnnouncements, useAnnouncementAudienceOptions, useCreateAnnouncement, useUpdateAnnouncement, usePublishAnnouncement, useArchiveAnnouncement, useDeleteAnnouncement, usePreviewAnnouncement, type Announcement, type AnnouncementAudience, type AnnouncementStatus, type CreateAnnouncementDto, type AnnouncementAudiencePreview } from "@/lib/api/hooks/use-announcements";

const audienceLabels: Record<AnnouncementAudience, string> = { participant: "All participants", team: "Selected teams", vertical: "Selected sectors", mentor: "Mentors", organization: "Approved partners", all: "Everyone in the cohort" };
const empty = { title: "", content: "", audience: "participant" as AnnouncementAudience, audienceValue: [] as string[], isPinned: false, schedule: "" };
const selectClass = "h-10 rounded-md border bg-background px-3 text-sm";

function AnnouncementsContent() {
  const globalCohortId = useStaffCohortStore(s => s.globalCohortId);
  const [localCohortId, setLocalCohortId] = useState("");
  const cohortId = localCohortId || globalCohortId || "";
  const { data: cohorts } = useCohorts({ limit: 100 });
  const [status, setStatus] = useState<AnnouncementStatus | "all">("all");
  const [page, setPage] = useState(0);
  const list = useAdminAnnouncements({ cohortId, status: status === "all" ? undefined : status, limit: 20, offset: page * 20 });
  const options = useAnnouncementAudienceOptions(cohortId);
  const create = useCreateAnnouncement(), update = useUpdateAnnouncement(), publish = usePublishAnnouncement(), archive = useArchiveAnnouncement(), remove = useDeleteAnnouncement(), preview = usePreviewAnnouncement();
  const [editing, setEditing] = useState<Announcement | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(empty);
  const [targetSearch, setTargetSearch] = useState("");
  const [review, setReview] = useState<AnnouncementAudiencePreview | null>(null);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<Announcement | null>(null);
  const [viewing, setViewing] = useState<Announcement | null>(null);
  const locked = !!editing?.publishedAt || editing?.status === "archived";
  const busy = create.isPending || update.isPending || publish.isPending || preview.isPending;
  const targetOptions = form.audience === "team" ? options.data?.teams : options.data?.verticals;
  const needsTargets = ["team", "vertical"].includes(form.audience);
  const canSave = !!form.title.trim() && !!form.content.trim() && (!needsTargets || form.audienceValue.length > 0);
  const cohortName = cohorts?.data.find(c => c.id === cohortId)?.name;

  function edit(item: Announcement | null) {
    setEditing(item); setReview(null); setError(""); setTargetSearch("");
    setForm(item ? { title: item.title, content: item.content, audience: item.audience, audienceValue: item.audienceValue || [], isPinned: item.isPinned, schedule: item.scheduledAt ? format(new Date(item.scheduledAt), "yyyy-MM-dd'T'HH:mm") : "" } : { ...empty, audienceValue: [] });
    setOpen(true);
  }
  function dto(includeSchedule = true): CreateAnnouncementDto {
    const scheduledAt = includeSchedule && form.schedule ? new Date(form.schedule) : null;
    if (scheduledAt && (!Number.isFinite(scheduledAt.getTime()) || scheduledAt <= new Date())) throw new Error("Choose a future scheduled time");
    return { title: form.title.trim(), content: form.content, cohortId, audience: form.audience, audienceValue: needsTargets ? form.audienceValue : [], isPinned: form.isPinned, scheduledAt: scheduledAt?.toISOString() };
  }
  async function save(mode: "draft" | "publish" | "edit") {
    setError("");
    try {
      const value = dto(mode !== "draft" && !locked);
      if (editing) {
        await update.mutateAsync({ id: editing.id, dto: locked ? { title: value.title, content: value.content, isPinned: value.isPinned } : { title: value.title, content: value.content, audience: value.audience, audienceValue: value.audienceValue, isPinned: value.isPinned, scheduledAt: mode === "draft" ? null : value.scheduledAt || null } });
        if (mode === "publish" && !value.scheduledAt) await publish.mutateAsync(editing.id);
      } else await create.mutateAsync({ ...value, scheduledAt: mode === "draft" ? undefined : value.scheduledAt, publishImmediately: mode === "publish" && !value.scheduledAt });
      setOpen(false); setReview(null);
    } catch (e) { setError(e instanceof Error ? e.message : "Announcement could not be saved"); }
  }
  async function reviewAudience() {
    setError("");
    try { setReview(await preview.mutateAsync(dto())); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load the audience preview"); }
  }

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div><h1 className="text-2xl font-bold">Announcements</h1><p className="text-muted-foreground mt-1">Official ATF updates. Published announcements appear on the Announcements page and notify the selected audience.</p></div>
      <StaffOnly permission="manage"><Button disabled={!cohortId} onClick={() => edit(null)}><Plus className="mr-2 h-4 w-4" />New announcement</Button></StaffOnly>
    </div>
    <p className="text-sm text-muted-foreground">The Announcements chat channel remains open for community conversations.</p>
    <div className="flex flex-wrap gap-3">
      <select aria-label="Announcement cohort" className={selectClass} value={cohortId} onChange={e => { setLocalCohortId(e.target.value); setPage(0); setOpen(false); }}><option value="" disabled>Select cohort</option>{cohorts?.data.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <select aria-label="Announcement status" className={selectClass} value={status} onChange={e => { setStatus(e.target.value as typeof status); setPage(0); }}><option value="all">All statuses</option>{["draft", "scheduled", "published", "archived"].map(s => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}</select>
    </div>
    {list.isError ? <div role="alert" className="rounded-xl border p-6"><p>Announcements could not be loaded. Please try again.</p><Button className="mt-3" variant="outline" onClick={() => list.refetch()}>Try again</Button></div> : <div className="rounded-xl border overflow-x-auto"><Table>
      <TableHeader><TableRow><TableHead>Announcement</TableHead><TableHead>Audience</TableHead><TableHead>Status</TableHead><TableHead>Published / scheduled</TableHead><TableHead>Unique readers</TableHead><TableHead>Actions</TableHead></TableRow></TableHeader>
      <TableBody>{list.isLoading ? <TableRow><TableCell colSpan={6}>Loading announcements…</TableCell></TableRow> : !list.data?.data.length ? <TableRow><TableCell colSpan={6} className="py-12 text-center text-muted-foreground"><Megaphone className="mx-auto mb-3 h-8 w-8" />{cohortId ? "No announcements yet. Create an official update to get started." : "Select a cohort to manage announcements."}</TableCell></TableRow> : list.data.data.map(item => <TableRow key={item.id}>
        <TableCell><button className="font-medium text-left hover:underline" onClick={() => setViewing(item)}>{item.isPinned && <Pin className="inline h-4 w-4 mr-2" />}{item.title}</button></TableCell>
        <TableCell>{audienceLabels[item.audience]}{item.audienceValue?.length ? ` (${item.audienceValue.length})` : ""}</TableCell><TableCell><AnnouncementStatusBadge status={item.status} /></TableCell>
        <TableCell>{item.publishedAt || item.scheduledAt ? format(new Date(item.publishedAt || item.scheduledAt!), "d MMM yyyy, HH:mm") : "—"}</TableCell><TableCell>{item.readCount}</TableCell>
        <TableCell><StaffOnly permission="manage"><div className="flex gap-1"><Button size="icon" variant="ghost" aria-label={`Edit ${item.title}`} onClick={() => edit(item)}><Edit className="h-4 w-4" /></Button>
          {["draft", "scheduled"].includes(item.status) && <Button size="icon" variant="ghost" aria-label={`Review and publish ${item.title}`} onClick={() => edit(item)}><Send className="h-4 w-4" /></Button>}
          {item.status !== "archived" && <Button size="icon" variant="ghost" aria-label={`Archive ${item.title}`} disabled={archive.isPending} onClick={() => archive.mutate(item.id)}><Archive className="h-4 w-4" /></Button>}
          <Button size="icon" variant="ghost" aria-label={`Delete ${item.title}`} onClick={() => setDeleting(item)}><Trash2 className="h-4 w-4" /></Button></div></StaffOnly></TableCell>
      </TableRow>)}</TableBody>
    </Table></div>}
    {list.data && list.data.meta.total > 20 && <div className="flex items-center justify-between"><p className="text-sm text-muted-foreground">{page * 20 + 1}–{Math.min((page + 1) * 20, list.data.meta.total)} of {list.data.meta.total}</p><div className="flex gap-2"><Button variant="outline" disabled={!page} onClick={() => setPage(p => p - 1)}>Previous</Button><Button variant="outline" disabled={(page + 1) * 20 >= list.data.meta.total} onClick={() => setPage(p => p + 1)}>Next</Button></div></div>}
    <Dialog open={open} onOpenChange={value => { if (!busy) { setOpen(value); setReview(null); } }}><DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>{review ? "Review announcement" : editing ? "Edit announcement" : "New announcement"}</DialogTitle><DialogDescription>{cohortName || "Selected cohort"} · Official ATF announcement</DialogDescription></DialogHeader>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {review ? <div className="space-y-4"><h3 className="font-semibold text-xl">{form.title}</h3><SafeHtml html={form.content.replace(/\n/g, "<br />")} className="prose dark:prose-invert max-w-none" />
        <div className="rounded-lg bg-muted p-4 space-y-2"><p className="font-semibold">{review.total} recipients · {audienceLabels[form.audience]}</p><p className="text-sm">{review.participants} participants · {review.mentors} mentors · {review.organizations} partners</p><p className="text-sm">{form.schedule ? `Scheduled for ${new Date(form.schedule).toLocaleString()}.` : "Publish immediately."} In-app and push notifications respect each recipient’s settings.</p></div>
        {!review.total && <p role="status" className="text-sm text-muted-foreground">No eligible recipients currently match. Check your audience selections.</p>}
        <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setReview(null)}>Back to edit</Button><Button disabled={busy || !review.total} onClick={() => save("publish")}>{busy ? "Saving…" : form.schedule ? "Confirm schedule" : "Publish announcement"}</Button></DialogFooter>
      </div> : <div className="space-y-4">
        <div className="space-y-2"><Label htmlFor="announcement-title">Title</Label><Input id="announcement-title" maxLength={200} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></div>
        <div className="space-y-2"><Label htmlFor="announcement-content">Message</Label><Textarea id="announcement-content" rows={7} maxLength={30000} value={form.content} onChange={e => setForm({ ...form, content: e.target.value })} /></div>
        <div className="space-y-2"><Label htmlFor="announcement-audience">Audience</Label><select id="announcement-audience" disabled={locked} className={`${selectClass} w-full`} value={form.audience} onChange={e => { setForm({ ...form, audience: e.target.value as AnnouncementAudience, audienceValue: [] }); setTargetSearch(""); }}>{Object.entries(audienceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
        {needsTargets && <div className="space-y-2"><Label htmlFor="target-search">{form.audience === "team" ? "Choose teams" : "Choose sectors"}</Label><Input id="target-search" disabled={locked} placeholder="Search audience…" value={targetSearch} onChange={e => setTargetSearch(e.target.value)} />
          <p className="text-sm text-muted-foreground">{form.audience === "vertical" ? "Participants in confirmed teams whose assigned brief belongs to a selected sector." : "Confirmed team members only; pending join requests are excluded."}</p>
          {options.isError ? <p role="alert">Audience choices could not be loaded. <button className="underline" onClick={() => options.refetch()}>Retry</button></p> : <div className="max-h-40 overflow-y-auto rounded-md border p-3 space-y-3">{options.isLoading ? "Loading choices…" : targetOptions?.filter(t => t.name.toLowerCase().includes(targetSearch.toLowerCase())).map(target => <label className="flex items-center gap-2 text-sm" key={target.id}><Checkbox disabled={locked} checked={form.audienceValue.includes(target.id)} onCheckedChange={checked => setForm({ ...form, audienceValue: checked ? [...form.audienceValue, target.id] : form.audienceValue.filter(id => id !== target.id) })} />{target.name}</label>)}{!options.isLoading && !targetOptions?.length && <p className="text-sm text-muted-foreground">No choices available in this cohort.</p>}</div>}
        </div>}
        {!locked && <div className="space-y-2"><Label htmlFor="announcement-schedule">Schedule (optional, your local time)</Label><Input id="announcement-schedule" type="datetime-local" value={form.schedule} onChange={e => setForm({ ...form, schedule: e.target.value })} /><p className="text-sm text-muted-foreground">Leave blank to publish immediately after review. Saving a draft never publishes it.</p></div>}
        {locked && <p className="text-sm text-muted-foreground">You can correct the message or pin it. Publishing again to a different audience requires a new announcement.</p>}
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={form.isPinned} onCheckedChange={checked => setForm({ ...form, isPinned: checked === true })} />Pin announcement</label>
        <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>{locked ? <Button disabled={busy || !canSave} onClick={() => save("edit")}>Save changes</Button> : <><Button variant="outline" disabled={busy || !canSave} onClick={() => save("draft")}>Save draft</Button><Button disabled={busy || !canSave} onClick={reviewAudience}>{preview.isPending ? "Loading preview…" : "Review announcement"}</Button></>}</DialogFooter>
      </div>}
    </DialogContent></Dialog>
    <Dialog open={!!viewing} onOpenChange={value => !value && setViewing(null)}><DialogContent className="max-h-[85vh] overflow-y-auto"><DialogHeader><DialogTitle>{viewing?.title}</DialogTitle><DialogDescription>{viewing && audienceLabels[viewing.audience]} · Official ATF announcement</DialogDescription></DialogHeader><SafeHtml className="prose dark:prose-invert" html={viewing?.content.replace(/\n/g, "<br />") || ""} /></DialogContent></Dialog>
    <Dialog open={!!deleting} onOpenChange={value => !value && setDeleting(null)}><DialogContent><DialogHeader><DialogTitle>Delete announcement?</DialogTitle><DialogDescription>This permanently deletes “{deleting?.title}”. Archive it instead to preserve its history.</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setDeleting(null)}>Cancel</Button><Button variant="destructive" disabled={remove.isPending} onClick={async () => { if (deleting) { try { await remove.mutateAsync(deleting.id); setDeleting(null); } catch { /* Mutation displays its error. */ } } }}>Delete announcement</Button></DialogFooter></DialogContent></Dialog>
  </div>;
}

export default function AdminAnnouncementsPage() {
  return <StaffLayout><AnnouncementsContent /></StaffLayout>;
}
