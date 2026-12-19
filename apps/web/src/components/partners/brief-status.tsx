import { CheckCircle2, Clock3, FileText, MessageSquareWarning, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { BriefStatus } from "@/lib/api/hooks/use-briefs";

export const partnerBriefStatuses = {
  draft: { label: "Draft", icon: FileText, color: "bg-muted text-muted-foreground" },
  submitted: { label: "Submitted", icon: Clock3, color: "bg-blue-500/10 text-blue-700 dark:text-blue-300" },
  in_review: { label: "In Review", icon: Clock3, color: "bg-blue-500/10 text-blue-700 dark:text-blue-300" },
  approved: { label: "Approved", icon: CheckCircle2, color: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  rejected: { label: "Rejected", icon: XCircle, color: "bg-red-500/10 text-red-700 dark:text-red-300" },
  revision_requested: { label: "Needs Revision", icon: MessageSquareWarning, color: "bg-amber-500/10 text-amber-800 dark:text-amber-300" },
};

export function PartnerBriefStatus({ status }: { status: BriefStatus }) {
  const { label, icon: Icon, color } = partnerBriefStatuses[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold", color)}>
      <Icon aria-hidden className="size-3.5 shrink-0" /> {label}
    </span>
  );
}
