"use client";
import Link from "next/link";
import { ArrowRight, MessageSquare } from "lucide-react";
import { useReevaluationRequests } from "@/lib/api/hooks/use-reevaluation";
export function ReevaluationBanner({ cohortId }: { cohortId: string }) {
  const requests = useReevaluationRequests({ cohortId, status: 'pending', limit: 1 }, true);
  return <Link href="/staff/evaluations/requests" className="flex items-center justify-between gap-3 rounded-xl border bg-card p-4 text-sm hover:bg-muted/50"><span className="flex items-center gap-2"><MessageSquare aria-hidden className="size-4" /><span className="font-semibold">Re-evaluation requests</span><span className="text-muted-foreground">{requests.isError ? 'View requests' : `${requests.data?.total ?? '…'} pending`}</span></span><ArrowRight aria-hidden className="size-4" /></Link>;
}
