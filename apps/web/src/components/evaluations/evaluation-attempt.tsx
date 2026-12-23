"use client";

import { Badge } from "@/components/ui/badge";
import type { Evaluation } from "@/lib/api/hooks/use-evaluations";

export function UnscoredEvaluationBadge({ evaluation }: { evaluation: Evaluation }) {
  const status = evaluation.latestJob?.status;
  const label = status === "failed" ? "Unable to evaluate" : status === "cancelled" ? "Cancelled"
    : status === "processing" ? "Processing" : status === "pending" ? "Queued" : "Not evaluated";
  return <Badge variant="outline" title={evaluation.latestJob?.error || undefined}
    className={status === "failed" ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300" : undefined}>{label}</Badge>;
}
