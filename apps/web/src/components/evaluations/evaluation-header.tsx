import type { ReactNode } from "react";
import { Bot } from "lucide-react";
import { cn } from "@/lib/utils";

export function EvaluationHeader({ action, queue }: { action?: ReactNode; queue?: ReactNode }) {
  return (
    <header className="relative isolate overflow-hidden rounded-[1.375rem] border border-border bg-card shadow-sm">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10"
        style={{ backgroundImage: "radial-gradient(ellipse at 4% 0%, color-mix(in oklab, var(--primary) 15%, transparent), transparent 68%)" }}
      />
      <div aria-hidden className="pointer-events-none absolute -left-5 -top-24 -z-10 size-80 rounded-full border border-primary/10 before:absolute before:inset-8 before:rounded-full before:border before:border-primary/10 after:absolute after:inset-16 after:rounded-full after:border after:border-primary/10" />

      <div className={cn("grid items-center gap-5 p-5 sm:p-7", queue && "xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] xl:gap-8")}>
        <div className="min-w-0">
          <span className="mb-4 grid size-11 place-items-center rounded-xl border border-primary/15 bg-primary/10 text-primary dark:text-rose-300">
            <Bot aria-hidden className="size-5" />
          </span>
          <h1 className="text-3xl font-bold tracking-tight sm:text-[2.25rem] sm:leading-tight">AI Evaluations</h1>
          <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
            Review scores, track evaluation jobs, and manage scoring across stages.
          </p>
          {action && <div className="mt-5">{action}</div>}
        </div>
        {queue}
      </div>
    </header>
  );
}
