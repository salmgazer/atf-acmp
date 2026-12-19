"use client";

import Link from "next/link";
import { format } from "date-fns";
import { BookOpen, ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ParticipantPageHeader, ParticipantPageState } from "@/components/participants/participant-page";
import { useMyJournals } from "@/lib/api/hooks/use-journals";
import { useAuthStore } from "@/lib/stores/auth-store";

export function JournalList() {
  const { data, isLoading, isError, refetch } = useMyJournals();
  const readOnly = !!useAuthStore(state => state.user?.impersonation);
  const entries = data ?? [];

  return (
    <div className="space-y-5 pb-6 sm:space-y-6">
      <ParticipantPageHeader
        title="Progress Journal"
        description="Record what your team accomplished, what got in the way, and what comes next."
        action={!readOnly && !isLoading && !isError && (
          <Button asChild className="bg-[#cf002d] hover:bg-[#b60027]">
            <Link href="/participant/journals/new"><Plus aria-hidden /> New entry</Link>
          </Button>
        )}
      />
      {isLoading ? <ParticipantPageState loading title="Loading journal entries…" />
        : isError ? <ParticipantPageState icon={BookOpen} title="Could not load your journal" retry={() => void refetch()} />
        : !entries.length ? <ParticipantPageState icon={BookOpen} title="No journal entries yet" description="Your team’s weekly updates will appear here." />
        : (
          <section aria-labelledby="journal-entries" className="overflow-hidden rounded-2xl border bg-card shadow-sm">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-4 sm:px-5">
              <h2 id="journal-entries" className="text-lg font-bold tracking-tight">Weekly entries</h2>
              <p className="text-sm text-muted-foreground">{entries.length} {entries.length === 1 ? "entry" : "entries"}</p>
            </header>
            <ul className="divide-y">
              {entries.map(entry => (
                <li key={entry.id}>
                  <Link href={`/participant/journals/${entry.id}`} className="flex items-start gap-3 px-4 py-4 hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-safe:transition-colors sm:gap-4 sm:px-5">
                    <span className="shrink-0 rounded-lg bg-sidebar-accent px-2 py-2 text-xs font-bold text-sidebar-accent-foreground sm:px-3">Week {entry.weekNumber}</span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <h3 className="font-semibold [overflow-wrap:anywhere]">{entry.title || `Week ${entry.weekNumber} update`}</h3>
                      <p className="line-clamp-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{entry.content}</p>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-xs text-muted-foreground">
                        {entry.author && <span>{entry.author.firstName} {entry.author.lastName}</span>}
                        <time dateTime={entry.createdAt}>{format(new Date(entry.createdAt), "d MMM yyyy")}</time>
                        {entry.status === "draft" && <span className="font-semibold">Draft</span>}
                        {entry.canEdit && !readOnly && <span>Editable for {entry.hoursRemainingToEdit}h</span>}
                      </div>
                    </div>
                    <ChevronRight aria-hidden className="mt-1 size-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
    </div>
  );
}
