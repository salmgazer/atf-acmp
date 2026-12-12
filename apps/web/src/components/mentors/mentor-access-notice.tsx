"use client";
import Link from "next/link";
import { ArrowRight, Lock, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

export function MentorAccessNotice({ reason, error = false, retry }: { reason?: string; error?: boolean; retry?: () => unknown }) {
  return <section aria-label="Mentor access" className="relative isolate max-w-3xl space-y-4 overflow-hidden rounded-2xl border border-rose-200/80 bg-card p-5 shadow-sm sm:p-8 dark:border-rose-900/60">
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,var(--accent),transparent_72%)]" />
    <span className="grid size-11 place-items-center rounded-xl border bg-background text-sidebar-accent-foreground">
      {error ? <RefreshCw aria-hidden="true" className="size-5" /> : <Lock aria-hidden="true" className="size-5" />}
    </span>
    <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{error ? "Could not verify mentor access" : "Mentors unlock after proposal approval"}</h1>
    <p className="max-w-xl text-sm leading-relaxed text-sidebar-foreground sm:text-base">{error ? "Please retry to check your team’s access to mentor profiles and booking." : reason || "Submit your proposal in Stage 3. Once ATF approves it, your team can choose a mentor and book its first session."}</p>
    <div className="flex flex-wrap items-center gap-2">
      {error && retry && <Button type="button" className="min-h-11 rounded-lg bg-[#cf002d] hover:bg-[#b60027]" onClick={() => retry()}>Retry mentor access</Button>}
      <Button asChild variant={error ? "outline" : "default"} className={error ? "min-h-11 rounded-lg" : "min-h-11 rounded-lg bg-[#cf002d] hover:bg-[#b60027]"}><Link href="/participant/submissions">View proposal stage <ArrowRight aria-hidden="true" /></Link></Button>
    </div>
  </section>;
}
