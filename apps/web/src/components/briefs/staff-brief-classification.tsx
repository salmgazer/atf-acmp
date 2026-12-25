"use client";

import { useState } from "react";
import { Layers, Loader2, Pencil } from "lucide-react";
import { StaffOnly } from "@/components/auth/staff-only";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type Brief, useUpdateBriefClassification } from "@/lib/api/hooks/use-briefs";
import { useVerticals } from "@/lib/api/hooks/use-verticals";

export function StaffBriefClassification({ brief }: { brief: Brief }) {
  const [open, setOpen] = useState(false);
  const [verticalId, setVerticalId] = useState("");
  const [tags, setTags] = useState("");
  const [comment, setComment] = useState("");
  const [version, setVersion] = useState(brief.currentVersion);
  const verticals = useVerticals(open ? brief.cohortId : "");
  const mutation = useUpdateBriefClassification();
  if (brief.source === "team" || brief.submittedByTeamId || brief.status !== "approved") return null;

  function changeOpen(next: boolean) {
    if (mutation.isPending) return;
    if (next) {
      setVerticalId(brief.verticalId || "");
      setTags((brief.tags || []).join(", "));
      setVersion(brief.currentVersion);
      setComment("");
      mutation.reset();
    }
    setOpen(next);
  }

  return (
    <section className="rounded-lg border bg-card p-6" aria-labelledby="brief-classification-heading">
      <div className="mb-4 flex items-center gap-2">
        <Layers className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <h2 id="brief-classification-heading" className="font-semibold">Matching classification</h2>
      </div>
      <p className="text-sm text-muted-foreground">Vertical</p>
      <p className="mt-1 font-medium">{brief.vertical?.name || "Not assigned"}</p>
      <p className="mt-3 text-sm text-muted-foreground">Use the correct vertical and tags to help match this brief with suitable teams.</p>
      <StaffOnly permission="review">
        <Button className="mt-4 w-full" variant="outline" onClick={() => changeOpen(true)}>
          <Pencil className="mr-2 h-4 w-4" />Edit vertical &amp; tags
        </Button>
        <Dialog open={open} onOpenChange={changeOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Edit vertical &amp; tags</DialogTitle>
              <DialogDescription>Update matching classification for this approved partner brief. Approval and existing team assignments are kept.</DialogDescription>
            </DialogHeader>
            <form className="space-y-5" onSubmit={async event => {
              event.preventDefault();
              try {
                await mutation.mutateAsync({ id: brief.id, verticalId, expectedVersion: version, tags: tags.split(",").map(tag => tag.trim()).filter(Boolean), comment });
                setOpen(false);
              } catch { /* The error remains visible so staff can review and retry. */ }
            }}>
              <div className="space-y-2">
                <Label htmlFor="brief-classification-vertical">Vertical</Label>
                <Select value={verticalId} onValueChange={setVerticalId} disabled={mutation.isPending || verticals.isLoading || verticals.isError}>
                  <SelectTrigger id="brief-classification-vertical"><SelectValue placeholder={verticals.isLoading ? "Loading verticals…" : "Select a vertical"} /></SelectTrigger>
                  <SelectContent>
                    {(verticals.data || []).map(vertical => <SelectItem key={vertical.id} value={vertical.id}>{vertical.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                {verticals.isError ? <div role="alert" className="text-sm text-destructive">Could not load verticals. <button type="button" className="underline" onClick={() => void verticals.refetch()}>Try again</button></div> : verticals.data?.length === 0 ? <p className="text-sm text-muted-foreground">A programme manager needs to add an active vertical to this cohort first.</p> : null}
              </div>
              <div className="space-y-2">
                <Label htmlFor="brief-classification-tags">Matching tags</Label>
                <Input id="brief-classification-tags" value={tags} onChange={event => setTags(event.target.value)} disabled={mutation.isPending} placeholder="Education, learning, school administration" />
                <p className="text-xs text-muted-foreground">Separate tags with commas. Up to 40 tags, 100 characters each.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="brief-classification-comment">Edit note (optional)</Label>
                <Textarea id="brief-classification-comment" value={comment} onChange={event => setComment(event.target.value)} maxLength={2000} disabled={mutation.isPending} placeholder="Explain the classification correction for the revision history." />
              </div>
              {mutation.error && <p role="alert" className="text-sm text-destructive">{mutation.error.message}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => changeOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={mutation.isPending || !verticalId || !version || !verticals.data?.some(vertical => vertical.id === verticalId)}>
                  {mutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save classification
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </StaffOnly>
    </section>
  );
}
