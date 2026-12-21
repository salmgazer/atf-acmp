"use client";

import { useMyEvaluation } from "@/lib/api/hooks/use-evaluations";
import { Progress } from "@/components/ui/progress";

export function PublishedEvaluation({ stageId }: { stageId: string }) {
  const result = useMyEvaluation(stageId);
  const evaluation = result.data;
  if (!evaluation?.isPublished) return null;
  const score = evaluation.overallScore;
  return <section aria-label="Published evaluation" className="space-y-4 rounded-xl border border-emerald-600/25 bg-emerald-500/5 p-5">
    <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">Published evaluation</h2>
      {score != null && <span className="text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{Number(score).toFixed(1)}%</span>}</div>
    <p className="whitespace-pre-wrap text-sm text-muted-foreground">{evaluation.feedback}</p>
    {evaluation.criteria?.map(item => <div key={item.criterionId} className="space-y-1.5">
      <div className="flex flex-wrap justify-between gap-2 text-sm"><span>{item.criterionName}</span><span className="font-medium">{item.score}/{item.maxScore}</span></div>
      <Progress value={item.score / item.maxScore * 100} aria-label={item.criterionName} indicatorClassName="bg-emerald-600 dark:bg-emerald-400" />
      <p className="text-xs text-muted-foreground">{item.feedback}</p>
    </div>)}
    <p className="text-xs text-muted-foreground">Staff may update and republish these results following review.</p>
  </section>;
}
