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

  return <section aria-label={ownBrief ? "Your team's approved brief" : "Your team's assigned brief"} className="min-w-0 space-y-4 rounded-xl border-2 border-emerald-500 bg-emerald-50/50 p-4 dark:border-emerald-400 dark:bg-emerald-950/20 sm:p-5">
    <Badge className="bg-emerald-700 text-white dark:bg-emerald-400 dark:text-emerald-950"><CheckCircle2 aria-hidden="true" className="mr-1.5 h-3.5 w-3.5" />{ownBrief ? "Created by your team · Approved by ATF" : "Assigned to your team"}</Badge>
    <div className="space-y-2">
      <h2 className="break-words text-lg font-semibold">{brief?.title || title || "Your brief"}</h2>
      <p className="text-sm text-muted-foreground">This is the problem your team is working on. Open the brief for its full details and supporting resources.</p>
      <div className="flex flex-wrap gap-2 text-sm">
        {brief?.organization?.name && <span className="inline-flex items-center gap-1.5"><Building2 aria-hidden="true" className="h-4 w-4 shrink-0" />{brief.organization.name}</span>}
        {country && <Badge variant="outline">{country}</Badge>}
        {brief?.vertical?.name && <Badge variant="secondary"><Layers aria-hidden="true" className="mr-1 h-3 w-3" />{brief.vertical.name}</Badge>}
      </div>
    </div>
    {isLoading && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />Loading brief details…</p>}
    {isError && <p role="alert" className="text-sm">Could not load the brief summary. <button type="button" onClick={() => refetch()} className="underline underline-offset-4">Retry</button> or open the brief below.</p>}
    <div className="flex flex-wrap items-center gap-3"><Button asChild><Link href={`/participant/briefs/${briefId}`}>{ownBrief ? "View approved brief" : "View assigned brief"}<ArrowRight aria-hidden="true" className="ml-2 h-4 w-4" /></Link></Button>{!ownBrief && <RejectAssignedBrief key={briefId} teamId={teamId} briefId={briefId} title={brief?.title || title} />}</div>
  </section>;
}
