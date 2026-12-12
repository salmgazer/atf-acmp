"use client";

import Link from "next/link";
import { format } from "date-fns";
import { AlertTriangle, BookOpen, Lightbulb, Pencil, Target } from "lucide-react";
import { ParticipantBackLink, ParticipantPageHeader, ParticipantPageState } from "@/components/participants/participant-page";
import { Button } from "@/components/ui/button";
import { useJournal } from "@/lib/api/hooks/use-journals";
import { useAuthStore } from "@/lib/stores/auth-store";

export function JournalDetail({ id }: { id: string }) {
  const { data: entry, isLoading, isError, refetch } = useJournal(id);
  const readOnly = !!useAuthStore(state => state.user?.impersonation);

  return (
    <div className="mx-auto max-w-4xl space-y-4 pb-6">
      <ParticipantBackLink href="/participant/journals">Back to journals</ParticipantBackLink>
      {isLoading ? <ParticipantPageState loading title="Loading journal entry…" />
        : isError ? <ParticipantPageState icon={BookOpen} title="Could not open this entry" retry={() => void refetch()} />
        : !entry ? <ParticipantPageState icon={BookOpen} title="Journal entry not found" />
        : (
          <>
            <ParticipantPageHeader
              title={entry.title || `Week ${entry.weekNumber} update`}
              description={`Week ${entry.weekNumber} · ${format(new Date(entry.createdAt), "d MMM yyyy")}${entry.author ? ` · ${entry.author.firstName} ${entry.author.lastName}` : ""}`}
              action={entry.canEdit && !readOnly && (
                <Button variant="outline" asChild><Link href={`/participant/journals/${id}/edit`}><Pencil aria-hidden /> Edit entry</Link></Button>
              )}
            />
            <section className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-lg font-bold tracking-tight">Weekly summary</h2>
                <p className="text-xs text-muted-foreground">{entry.wordCount} words{entry.status === "draft" && " · Draft"}</p>
              </div>
              <p className="whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">{entry.content}</p>
            </section>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                { label: "Highlights", icon: Lightbulb, items: entry.highlights },
                { label: "Challenges", icon: AlertTriangle, items: entry.challenges },
                { label: "Next week’s goals", icon: Target, items: entry.nextWeekGoals },
              ].map(({ label, icon: Icon, items }) => items?.length ? (
                <section key={label} className="space-y-2.5 rounded-2xl border bg-card p-4 sm:p-5">
                  <h2 className="flex items-center gap-2 text-base font-bold">
                    <Icon aria-hidden className="size-4 text-sidebar-accent-foreground" /> {label}
                  </h2>
                  <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                    {items.map((item, index) => <li key={index}>{item}</li>)}
                  </ul>
                </section>
              ) : null)}
            </div>
            {(entry.lastEditedAt || (entry.canEdit && !readOnly)) && (
              <p className="text-xs text-muted-foreground">
                {entry.lastEditedAt && `Last edited ${format(new Date(entry.lastEditedAt), "d MMM yyyy 'at' h:mm a")}.`}
                {entry.canEdit && !readOnly && ` ${entry.hoursRemainingToEdit}h left to edit.`}
              </p>
            )}
          </>
        )}
    </div>
  );
}
