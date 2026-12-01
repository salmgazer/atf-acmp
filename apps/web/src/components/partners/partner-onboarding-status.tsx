import { CheckCircle, Clock } from "lucide-react";
import type { Partner } from "@/lib/api/hooks/use-organizations";
import { formatUtcDeadline } from "@/lib/utc-deadline";

export function PartnerOnboardingStatus({ partner }: { partner: Pick<Partner, "onboardingStatus" | "lastLoginAt"> }) {
  if (!partner.onboardingStatus) return <span className="text-sm text-muted-foreground">Not available</span>;
  const onboarded = partner.onboardingStatus === "onboarded";
  const Icon = onboarded ? CheckCircle : Clock;
  return <div className="space-y-1">
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${onboarded ? "bg-emerald-500/15 text-emerald-600" : "bg-muted text-muted-foreground"}`}>
      <Icon className="h-3 w-3" />{onboarded ? "Onboarded" : "Not yet onboarded"}
    </span>
    {onboarded && partner.lastLoginAt && <p className="text-xs text-muted-foreground">Last sign-in: {formatUtcDeadline(partner.lastLoginAt)}</p>}
  </div>;
}
