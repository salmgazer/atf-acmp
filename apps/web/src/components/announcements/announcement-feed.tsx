"use client";
import { useAuthStore } from "@/lib/stores/auth-store";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { format } from "date-fns";
import { Megaphone, Pin, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SafeHtml } from "@/components/ui/safe-html";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useOfficialAnnouncements, useOfficialAnnouncement, useMarkAnnouncementRead } from "@/lib/api/hooks/use-announcements";

export function AnnouncementFeed({ portal }: { portal: "participant" | "mentor" | "organization" }) {
  const view = useAuthStore(state => state.user?.impersonation);
  const searchParams = useSearchParams();
  const requestedId = searchParams.get("id");
  const [selectedId, setSelectedId] = useState<string | null>(requestedId);
  const [page, setPage] = useState(0);
  const feed = useOfficialAnnouncements(portal, 20, page * 20);
  const detail = useOfficialAnnouncement(selectedId);
  const read = useMarkAnnouncementRead();
  const acknowledged = useRef(new Set<string>());
  const markRead = read.mutate;
  useEffect(() => { setSelectedId(requestedId); }, [requestedId]);
  useEffect(() => {
    if (!view && detail.data && !acknowledged.current.has(detail.data.id)) {
      const id = detail.data.id;
      acknowledged.current.add(id);
      markRead(id, { onError: () => acknowledged.current.delete(id) });
    }
  }, [detail.data, markRead, view]);

  return <div className="space-y-5">
    <div><h1 className="text-2xl font-bold">Announcements</h1><p className="mt-1 text-muted-foreground">Official news and updates from ATF.</p></div>
    {feed.isLoading ? <p role="status" className="p-8 text-muted-foreground">Loading announcements…</p> : feed.isError ? <div role="alert" className="rounded-xl border p-8"><p>Announcements could not be loaded. Please try again.</p><Button className="mt-4" variant="outline" onClick={() => feed.refetch()}>Try again</Button></div> : !feed.data?.data.length ? <div className="rounded-xl border p-12 text-center"><Megaphone className="mx-auto h-12 w-12 text-muted-foreground" /><h2 className="mt-4 text-lg font-semibold">No announcements yet</h2><p className="mt-2 text-muted-foreground">Check back here for official updates from ATF.</p></div> : <div className="space-y-3">{feed.data.data.map(item => <button key={item.id} className={`w-full rounded-xl border p-5 text-left transition-colors hover:bg-muted/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${item.isPinned ? "border-primary/40 bg-primary/5" : "bg-card"}`} onClick={() => setSelectedId(item.id)}>
      <div className="flex items-center gap-2"><div className="min-w-0 flex-1"><div className="flex items-center gap-2">{item.isPinned && <Pin aria-label="Pinned" className="h-4 w-4 shrink-0 text-primary" />}<h2 className="font-semibold">{item.title}</h2>{!item.isRead && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">New</span>}</div><p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{item.content.replace(/<[^>]*>/g, " ")}</p><p className="mt-3 text-xs text-muted-foreground">{item.publishedAt && format(new Date(item.publishedAt), "d MMM yyyy, HH:mm")} · ATF</p></div><ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" /></div>
    </button>)}</div>}
    {feed.data && feed.data.meta.total > 20 && <div className="flex items-center justify-between gap-3"><p className="text-sm text-muted-foreground">{page * 20 + 1}–{Math.min((page + 1) * 20, feed.data.meta.total)} of {feed.data.meta.total}</p><div className="flex gap-2"><Button variant="outline" disabled={!page} onClick={() => setPage(p => p - 1)}>Previous</Button><Button variant="outline" disabled={(page + 1) * 20 >= feed.data.meta.total} onClick={() => setPage(p => p + 1)}>Next</Button></div></div>}
    <Dialog open={!!selectedId} onOpenChange={value => !value && setSelectedId(null)}><DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto"><DialogHeader><DialogTitle>{detail.isError ? "Announcement unavailable" : detail.data?.title || "Loading announcement…"}</DialogTitle><DialogDescription>Official ATF announcement</DialogDescription></DialogHeader>
      {detail.isError ? <div role="alert"><p>This announcement could not be opened. It may no longer be available to your account.</p><Button className="mt-4" variant="outline" onClick={() => detail.refetch()}>Try again</Button></div> : detail.data ? <><p className="text-sm text-muted-foreground">{detail.data.publishedAt && format(new Date(detail.data.publishedAt), "d MMM yyyy, HH:mm")} · ATF</p><SafeHtml className="prose prose-sm dark:prose-invert max-w-none" html={detail.data.content.replace(/\n/g, "<br />")} />{read.isError && <p role="status" className="text-sm text-muted-foreground">Your read receipt could not be saved. You can still read this announcement.</p>}</> : <p role="status">Loading…</p>}
    </DialogContent></Dialog>
  </div>;
}
