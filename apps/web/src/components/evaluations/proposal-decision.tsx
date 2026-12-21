import type { Evaluation } from "@/lib/api/hooks/use-evaluations";
import { Badge } from "@/components/ui/badge";

export function isProposalEvaluation(evaluation: Evaluation) {
  return evaluation.stage?.workflowKey === "proposal" || !!evaluation.proposalContext;
}

export function ProposalDecisionBadge({ evaluation }: { evaluation: Evaluation }) {
  const status = evaluation.proposalDecision?.status ?? evaluation.submission?.status;
  const label = status === "approved" ? "Approved" : status === "rejected" ? "Changes requested"
    : status === "draft" ? "Draft" : ["submitted", "pending_approval", "evaluated", "late"].includes(status || "")
      ? "Awaiting publication" : "Decision unavailable";
  const color = status === "approved" ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
    : status === "rejected" ? "border-amber-500/20 bg-amber-500/10 text-amber-800 dark:text-amber-300"
      : "bg-muted text-muted-foreground";
  return <Badge variant="outline" className={color}>{label}</Badge>;
}
