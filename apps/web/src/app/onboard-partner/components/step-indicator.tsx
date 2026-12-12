"use client";

import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

interface StepIndicatorProps {
  steps: { id: number; name: string }[];
  currentStep: number;
  onStepClick: (step: number) => void;
}

export function StepIndicator({ steps, currentStep, onStepClick }: StepIndicatorProps) {
  return (
    <nav aria-label="Progress">
      <ol className="grid grid-cols-4 gap-1 sm:gap-2">
        {steps.map((step) => {
          const completed = step.id < currentStep;
          const current = step.id === currentStep;

          return (
            <li key={step.id} className="min-w-0">
              <button
                type="button"
                aria-current={current ? "step" : undefined}
                aria-label={`Step ${step.id}, ${step.name}${completed ? ", completed" : ""}`}
                disabled={!completed}
                onClick={() => onStepClick(step.id)}
                className={cn(
                  "flex min-h-14 w-full flex-col items-center justify-center gap-1 rounded-xl border px-0.5 py-1.5 text-center text-[0.625rem] font-semibold leading-tight motion-safe:transition-colors sm:flex-row sm:justify-start sm:gap-2 sm:px-3 sm:text-sm",
                  current && "border-primary/25 bg-primary/10 text-foreground",
                  completed && "border-transparent bg-muted/60 text-foreground hover:bg-muted",
                  !completed && !current && "border-transparent text-muted-foreground"
                )}
              >
                <span className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground sm:size-7",
                  completed && "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                  current && "bg-primary text-primary-foreground"
                )}>{completed ? <Check aria-hidden className="size-3.5" /> : step.id}</span>
                <span>{step.name}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
