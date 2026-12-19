"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { format } from "date-fns";
import { ChevronRight, Megaphone, Pin } from "lucide-react";
import { ParticipantPageHeader, ParticipantPageState } from "@/components/participants/participant-page";
import { Button } from "@/components/ui/button";
import { SafeHtml } from "@/components/ui/safe-html";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useOfficialAnnouncements, useOfficialAnnouncement, useMarkAnnouncementRead } from "@/lib/api/hooks/use-announcements";
import { useAuthStore } from "@/lib/stores/auth-store";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 20;

export function AnnouncementFeed({ portal }: { portal: "participant" | "mentor" | "organization" }) {
  const view = useAuthStore(state => state.user?.impersonation);
  const requestedId = useSearchParams().get("id");
  const [selectedId, setSelectedId] = useState<string | null>(requestedId);
  const [page, setPage] = useState(0);
  const feed = useOfficialAnnouncements(portal, PAGE_SIZE, page * PAGE_SIZE);
  const detail = useOfficialAnnouncement(selectedId);
  const read = useMarkAnnouncementRead();
  const acknowledged = useRef(new Set<string>());
  const openedFrom = useRef<HTMLButtonElement | null>(null);
  const markRead = read.mutate;

  useEffect(() => { setSelectedId(requestedId); }, [requestedId]);
  useEffect(() => {
    if (!view && detail.data && !acknowledged.current.has(detail.data.id)) {
      const id = detail.data.id;
      acknowledged.current.add(id);
      markRead(id, { onError: () => acknowledged.current.delete(id) });
    }
  }, [detail.data, markRead, view]);

  const announcements = feed.data?.data ?? [];
  const total = feed.data?.meta.total ?? 0;

  return (
    <div className="space-y-5 pb-6">
      <ParticipantPageHeader title="Announcements" description="Official news and updates from ATF." />
      {feed.isLoading ? <ParticipantPageState loading title="Loading announcements…" />
        : feed.isError ? <ParticipantPageState icon={Megaphone} title="Announcements could not be loaded" retry={() => void feed.refetch()} />
        : announcements.length === 0 ? <ParticipantPageState icon={Megaphone} title="No announcements yet" />
        : (
          <ul className="space-y-3">
            {announcements.map(item => {
              const Icon = item.isPinned ? Pin : Megaphone;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={event => { openedFrom.current = event.currentTarget; setSelectedId(item.id); }}
                    className={cn(
                      "flex w-full items-start gap-3 rounded-2xl border bg-card p-4 text-left shadow-sm hover:border-primary/35 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors sm:gap-4 sm:p-5",
                      item.isPinned && "border-primary/20 bg-sidebar-accent/30"
                    )}
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-sidebar-accent text-sidebar-accent-foreground"><Icon aria-hidden className="size-4" /></span>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h2 className="font-bold tracking-tight [overflow-wrap:anywhere]">{item.title}</h2>
                        {item.isPinned && <span className="text-xs font-semibold text-muted-foreground">Pinned</span>}
                        {!item.isRead && <span className="rounded-full bg-sidebar-accent px-2 py-0.5 text-xs font-semibold text-sidebar-accent-foreground">New</span>}
                      </div>
                      <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{item.content.replace(/<[^>]*>/g, " ")}</p>
                      {item.publishedAt && <time dateTime={item.publishedAt} className="block text-xs text-muted-foreground">{format(new Date(item.publishedAt), "d MMM yyyy, HH:mm")}</time>}
                    </div>
                    <ChevronRight aria-hidden className="mt-1 size-4 shrink-0 text-muted-foreground" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      {(total > PAGE_SIZE || page > 0) && (
        <nav aria-label="Announcement pages" className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">{announcements.length ? `${page * PAGE_SIZE + 1}–${page * PAGE_SIZE + announcements.length} of ${total}` : `Page ${page + 1}`}</p>
          <div className="flex gap-2">
            <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button variant="outline" disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </nav>
      )}
      <Dialog open={!!selectedId} onOpenChange={value => { if (!value) setSelectedId(null); }}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl" onCloseAutoFocus={event => {
          if (!openedFrom.current?.isConnected) return;
          event.preventDefault();
          openedFrom.current.focus();
        }}>
          <DialogHeader className="space-y-1 pr-5 text-left">
            <DialogTitle className="[overflow-wrap:anywhere]">{detail.isError ? "Announcement unavailable" : detail.data?.title || "Loading announcement…"}</DialogTitle>
            <DialogDescription>Official ATF announcement</DialogDescription>
          </DialogHeader>
          {detail.isError ? (
            <div role="alert" className="space-y-3 text-sm">
              <p>This announcement could not be opened. It may no longer be available to your account.</p>
              <Button variant="outline" onClick={() => void detail.refetch()}>Try again</Button>
            </div>
          ) : detail.data ? (
            <>
              {detail.data.publishedAt && <time dateTime={detail.data.publishedAt} className="text-sm text-muted-foreground">{format(new Date(detail.data.publishedAt), "d MMM yyyy, HH:mm")}</time>}
              <SafeHtml className="prose prose-sm max-w-none [overflow-wrap:anywhere] dark:prose-invert" html={detail.data.content.replace(/\n/g, "<br />")} />
              {read.isError && <p role="status" className="text-sm text-muted-foreground">Your read receipt could not be saved. You can still read this announcement.</p>}
            </>
          ) : <p role="status">Loading…</p>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
