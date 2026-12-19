"use client";

import Link from "next/link";
import { ArrowRight, CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Cohort, CohortStatistics } from "@/lib/api/hooks/use-cohorts";

export function ActiveCohortCard({ cohort, statistics }: { cohort: Cohort; statistics?: CohortStatistics }) {
  const rolling = cohort.stageTimingMode === "rolling";
  const status = cohort.status === "evaluation" ? "In evaluation" : cohort.status;

  return (
    <section className="flex min-w-0 flex-col justify-between rounded-2xl border border-primary/15 bg-card shadow-sm">
      <div className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 className="break-words text-xl font-bold tracking-tight">{cohort.name}</h2>
            {cohort.description && <p className="text-sm leading-relaxed text-muted-foreground">{cohort.description}</p>}
          </div>
          <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold capitalize">{status}</span>
        </div>
        {statistics && (
          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
            <span><strong className="font-semibold text-foreground">{statistics.organizationCount}</strong> partners</span>
            <span><strong className="font-semibold text-foreground">{statistics.participantsWithoutTeam}</strong> participants without a team</span>
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 sm:px-5">
        <Link href={`/staff/cohorts/${cohort.id}/stages`} className="flex items-center gap-2 rounded-md text-sm font-semibold text-muted-foreground hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          <CalendarDays aria-hidden className="size-4" />
          {rolling ? "Team-level deadlines" : "Cohort stage deadlines"}
        </Link>
        <Button asChild size="sm" variant="outline"><Link href={`/staff/cohorts/${cohort.id}`}>View cohort <ArrowRight aria-hidden /></Link></Button>
      </div>
    </section>
  );
}
