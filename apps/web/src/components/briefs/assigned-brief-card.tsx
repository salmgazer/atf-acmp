"use client";

import Link from "next/link";
import { ArrowRight, Building2, CheckCircle2, Layers, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useBrief } from "@/lib/api/hooks/use-briefs";
import { normalizeTeamCountry } from "@acmp/shared";
import { RejectAssignedBrief } from "./reject-assigned-brief";

export function AssignedBriefLink({ briefId, title }: { briefId: string; title?: string }) {
  return <Link href={`/participant/briefs/${briefId}`} className="inline-flex items-start gap-2 break-words text-sm font-medium text-primary underline underline-offset-4">
    <span>{title || "View your brief"}</span><ArrowRight aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
  </Link>;
}

export function AssignedBriefCard({ teamId, briefId, title, teamAuthored }: { teamId: string; briefId: string; title?: string; teamAuthored?: boolean }) {
  const { data: brief, isLoading, isError, refetch } = useBrief(briefId);
  const country = normalizeTeamCountry(brief?.problemCountry?.trim() || brief?.organization?.country);
  const ownBrief = brief ? brief.submittedByTeamId === teamId : teamAuthored;

  const briefTitle = brief?.title || title || "Your brief";

  return <section aria-label={ownBrief ? "Your team's approved brief" : "Your team's assigned brief"} className="relative isolate min-w-0 space-y-4 overflow-hidden rounded-2xl border border-l-4 border-emerald-500 bg-card p-5 shadow-sm dark:border-emerald-400/70 sm:p-7">
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,var(--color-emerald-100),transparent_75%)] opacity-55 dark:bg-[radial-gradient(ellipse_at_top_right,var(--color-emerald-950),transparent_75%)] dark:opacity-100" />
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
      <div className="min-w-0 space-y-2.5">
        <p className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-800 dark:text-emerald-300"><CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />{ownBrief ? "Created by your team · Approved by ATF" : "Assigned to your team"}</p>
        <h2 className="text-xl font-bold tracking-tight [overflow-wrap:anywhere] sm:text-2xl">{briefTitle}</h2>
        {(brief?.organization?.name || country || brief?.vertical?.name) && <div className="flex flex-wrap items-center gap-2 text-sm">
          {brief?.organization?.name && <span className="inline-flex items-start gap-1.5 text-sidebar-foreground [overflow-wrap:anywhere]"><Building2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{brief.organization.name}</span>}
          {country && <Badge variant="outline" className="bg-card">{country}</Badge>}
          {brief?.vertical?.name && <Badge variant="secondary" className="max-w-full whitespace-normal"><Layers aria-hidden="true" className="mr-1 size-3 shrink-0" />{brief.vertical.name}</Badge>}
        </div>}
      </div>
      <div className="flex flex-wrap items-center gap-2 lg:max-w-72 lg:justify-end">
        <Button asChild className="min-h-11 rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 dark:bg-emerald-300 dark:text-emerald-950 dark:hover:bg-emerald-200 motion-reduce:transition-none">
          <Link href={`/participant/briefs/${briefId}`}>{ownBrief ? "View approved brief" : "View assigned brief"}<ArrowRight aria-hidden="true" /></Link>
        </Button>
        {!ownBrief && <RejectAssignedBrief key={briefId} teamId={teamId} briefId={briefId} title={brief?.title || title} />}
      </div>
    </div>
    {isLoading && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />Loading brief details…</p>}
    {isError && <p role="alert" className="text-sm text-muted-foreground">Could not load the brief summary. <button type="button" onClick={() => refetch()} className="underline underline-offset-4">Retry</button> or use the brief link above.</p>}
  </section>;
}
