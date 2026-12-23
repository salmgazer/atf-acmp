"use client";

import { EvaluationActivityButton, JobSpend } from "./evaluation-activity";
import { UnscoredEvaluationBadge } from "./evaluation-attempt";
import Link from "next/link";
import { format } from "date-fns";
import { PROPOSAL_REVIEW_CRITERIA } from "@acmp/shared";
import {
  Bot,
  User,
  Star,
  CheckCircle,
  Clock,
  ThumbsUp,
  Lightbulb,
  ArrowUpRight,
  Info,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Evaluation, usePublishEvaluations, useRetryJob } from "@/lib/api/hooks/use-evaluations";
import { StaffOnly } from "@/components/auth/staff-only";
import { isProposalEvaluation, ProposalDecisionBadge } from "./proposal-decision";

interface EvaluationDetailProps {
  evaluation: Evaluation;
}

export function EvaluationDetail({ evaluation }: EvaluationDetailProps) {
  const publish = usePublishEvaluations();
  const retry = useRetryJob();
  const isWarmup = evaluation.stage?.workflowKey === "warmup";
  const isProposal = isProposalEvaluation(evaluation);
  const proposalId = evaluation.proposalContext?.submissionId || evaluation.submission?.id;
  const adequateCriteria = PROPOSAL_REVIEW_CRITERIA.filter(criterion => evaluation.aiScores?.some(score =>
    score.criterionId === criterion.id && score.score >= 3 && score.score <= 5 && score.maxScore === 5)).length;
  const legacyWarmup = isWarmup && evaluation.aiScores?.length === 1
    ? evaluation.aiScores.find(score => score.criterionId === "warmup_web_app")
    : undefined;
  const aiScore = evaluation.aiOverallScore != null ? Math.round(evaluation.aiOverallScore) : null;
  const humanScore = evaluation.humanOverallScore != null ? Math.round(evaluation.humanOverallScore) : null;
  const finalScore = evaluation.finalScore != null ? Math.round(evaluation.finalScore) : null;

  return (
    <div className="space-y-6">
      {evaluation.latestJob?.status === "failed" && <Card role="status" className="border-amber-500/30">
        <CardHeader><CardTitle>{evaluation.aiEvaluatedAt || evaluation.humanEvaluatedAt ? "Latest evaluation attempt failed" : "Unable to evaluate this submission"}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm [overflow-wrap:anywhere]">{evaluation.latestJob.error || "The evaluation could not complete. Review its activity before retrying."}</p>
          <p className="text-sm text-muted-foreground">The submission is saved. This failed attempt is not an approval or rejection. Any previously published result remains in effect. Check the evidence, then retry or use Human Score. A retry follows this stage’s queue controls.</p>
          <StaffOnly permission="manage"><Button variant="outline" disabled={retry.isPending} onClick={() => retry.mutate(evaluation.latestJob!.id)}>Retry evaluation</Button></StaffOnly>
        </CardContent>
      </Card>}
      {isProposal && <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5">
            <CardTitle>Proposal assessment</CardTitle>
            <p className="text-sm text-muted-foreground">{evaluation.proposalContext ? `Proposal version ${evaluation.proposalContext.submissionVersion} · ` : ""}Each of the six criteria must score at least 3 out of 5 for automatic approval. An overall percentage alone does not determine the decision.</p>
          </div>
          {proposalId && <Button asChild variant="outline" className="shrink-0"><Link href={`/staff/submissions/proposals/${proposalId}`}>View proposal submission <ArrowUpRight aria-hidden className="size-4" /></Link></Button>}
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium">Proposal decision</span>
          <ProposalDecisionBadge evaluation={evaluation} />
          <Badge variant="outline">{adequateCriteria}/{PROPOSAL_REVIEW_CRITERIA.length} AI criteria meet the pass mark</Badge>
          <p className="w-full text-sm text-muted-foreground">Publish this assessment with AI scores alone or staff overrides. Publishing releases the proposal decision, scores and feedback to the team. Human scores override AI for the criteria staff review.</p>
        </CardContent>
      </Card>}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
        <div><p className="text-sm font-semibold">AI spend <JobSpend spend={evaluation.spend} /></p>
          <p className="mt-1 text-xs text-muted-foreground">Estimated USD across this team’s stage attempts and resubmissions. Historical untracked usage is excluded.</p></div>
        <EvaluationActivityButton jobId={evaluation.latestJobId} />
      </div>
      {/* Score Summary */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardContent className="pt-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bot className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                <span className="font-medium">{legacyWarmup ? "Warmup result" : isWarmup ? "Warmup quality score" : isProposal ? "Proposal quality score" : "AI Score"}</span>
              </div>
              {legacyWarmup ? (
                <Badge variant="outline">{legacyWarmup.score === 1 ? "Passed" : "Needs changes"}</Badge>
              ) : aiScore !== null ? (
                <span className="text-3xl font-bold text-emerald-600 dark:text-emerald-400">{aiScore}%</span>
              ) : (
                <UnscoredEvaluationBadge evaluation={evaluation} />
              )}
            </div>
            {evaluation.aiEvaluatedAt && (
              <p className="text-xs text-muted-foreground mt-2">
                Evaluated {format(new Date(evaluation.aiEvaluatedAt), "MMM d, yyyy")}
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <User className="h-5 w-5 text-blue-600" />
                <span className="font-medium">Reviewed total</span>
              </div>
              {humanScore !== null ? (
                <span className="text-3xl font-bold text-blue-600">{humanScore}%</span>
              ) : (
                <Badge variant="outline">{aiScore !== null ? "AI retained" : "Not scored"}</Badge>
              )}
            </div>
            {evaluation.humanEvaluatedAt && (
              <p className="text-xs text-muted-foreground mt-2">
                Evaluated {format(new Date(evaluation.humanEvaluatedAt), "MMM d, yyyy")}
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Star className="h-5 w-5 text-amber-600" />
                <span className="font-medium">Final Score</span>
              </div>
              {legacyWarmup ? (
                <span className="text-muted-foreground">—</span>
              ) : finalScore !== null ? (
                <span className="text-3xl font-bold text-emerald-600 dark:text-emerald-400">{finalScore}%</span>
              ) : (
                <UnscoredEvaluationBadge evaluation={evaluation} />
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-2">
              Human scores take precedence per criterion. Remaining criteria use AI.
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Publication Status */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">Publication Status</span>
            {evaluation.isPublished ? (
              <Badge variant="default">
                <CheckCircle className="mr-1 h-3 w-3" />
                Published
              </Badge>
            ) : (
              <Badge variant="secondary">
                <Clock className="mr-1 h-3 w-3" />
                Not Published
              </Badge>
            )}
            <StaffOnly permission="manage">{!evaluation.isPublished && <Button size="sm" disabled={(!evaluation.aiEvaluatedAt && !evaluation.humanEvaluatedAt) || !!evaluation.scoringError || publish.isPending} onClick={() => publish.mutate([evaluation.id])}>{evaluation.publishedAt ? "Republish evaluation" : "Publish evaluation"}</Button>}</StaffOnly>
          </div>
          {evaluation.publishedAt && (
            <p className="text-sm text-muted-foreground mt-2">
              {evaluation.isPublished ? "Published" : "Previously published"} on {format(new Date(evaluation.publishedAt), "MMM d, yyyy 'at' h:mm a")}
            </p>
          )}
        </CardContent>
      </Card>

      {isWarmup && !legacyWarmup && <Card><CardContent className="space-y-2 pt-6 text-sm">
        <p className="font-medium">Warmup pass rule: at least 2/3 on every criterion.</p>
        <p className="text-muted-foreground">AI scores are sufficient. Human scores override AI only where provided. Publishing applies the pass or changes-requested decision; a separate live verification is optional.</p>
        {!evaluation.isPublished && evaluation.publishedAt && <p className="text-muted-foreground">This revision is awaiting republishing. The previously applied stage decision stays in place until you republish.</p>}
      </CardContent></Card>}

      {!!evaluation.evidenceLimitations?.length && <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Info aria-hidden className="size-4 text-amber-600" /> Evidence limitations</CardTitle></CardHeader>
        <CardContent><ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">{evaluation.evidenceLimitations.map((item, index) => <li key={index}>{item}</li>)}</ul></CardContent>
      </Card>}

      {/* AI Scores Breakdown */}
      {!legacyWarmup && evaluation.aiScores && evaluation.aiScores.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bot className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              AI Evaluation Breakdown
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {evaluation.aiScores.map((score, index) => (
              <div key={score.criterionId} className="space-y-2">
                {index > 0 && <Separator />}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{score.criterionName}</span>
                  <span className="font-bold">
                    {score.score}/{score.maxScore}
                  </span>
                </div>
                <Progress
                  aria-label={`AI score for ${score.criterionName}`}
                  aria-valuetext={`${score.score} out of ${score.maxScore}`}
                  value={(score.score / score.maxScore) * 100}
                  className="h-2"
                  indicatorClassName="bg-emerald-600 dark:bg-emerald-400"
                />
                {score.explanation && (
                  <p className="text-sm text-muted-foreground">{score.explanation}</p>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {!!evaluation.effectiveScores?.length && <Card>
        <CardHeader><CardTitle>{evaluation.isPublished ? "Published scores" : "Scores to publish"}</CardTitle></CardHeader>
        <CardContent className="space-y-4">{evaluation.effectiveScores.map(score => <div key={score.criterionId} className="space-y-2">
          <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{score.criterionName}</span>
            <span className="flex items-center gap-3"><Badge variant="outline">{score.source === "human" ? "Human" : "AI"}</Badge>
              <span className="font-semibold">{score.score}/{score.maxScore}</span></span></div>
          <Progress aria-label={`Final score for ${score.criterionName}`} aria-valuetext={`${score.score} out of ${score.maxScore}`} value={score.score / score.maxScore * 100} className="h-2" indicatorClassName="bg-emerald-600 dark:bg-emerald-400" />
          <p className="text-sm text-muted-foreground">{score.source === "human" ? ("comment" in score ? score.comment : undefined) : ("explanation" in score ? score.explanation : undefined)}</p>
        </div>)}</CardContent>
      </Card>}

      {/* Human Scores Breakdown */}
      {evaluation.humanScores && evaluation.humanScores.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <User className="h-5 w-5 text-blue-600" />
              Human Evaluation Breakdown
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {evaluation.humanScores.map((score, index) => (
              <div key={score.criterionId} className="space-y-2">
                {index > 0 && <Separator />}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{score.criterionName}</span>
                  <span className="font-bold">
                    {score.score}/{score.maxScore}
                  </span>
                </div>
                <Progress
                  aria-label={`Human score for ${score.criterionName}`}
                  aria-valuetext={`${score.score} out of ${score.maxScore}`}
                  value={(score.score / score.maxScore) * 100}
                  className="h-2"
                  indicatorClassName="bg-emerald-600 dark:bg-emerald-400"
                />
                {score.comment && (
                  <p className="text-sm text-muted-foreground italic">{score.comment}</p>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Feedback */}
      <div className="grid gap-4 md:grid-cols-2">
        {/* AI Feedback */}
        {(evaluation.aiFeedback || evaluation.aiStrengths?.length || evaluation.aiImprovements?.length) && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Bot className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                AI Feedback
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {evaluation.aiFeedback && (
                <p className="text-sm text-muted-foreground">{evaluation.aiFeedback}</p>
              )}
              {evaluation.aiStrengths && evaluation.aiStrengths.length > 0 && (
                <div>
                  <div className="flex items-center gap-2 text-green-600 mb-1">
                    <ThumbsUp className="h-4 w-4" />
                    <span className="font-medium text-sm">Strengths</span>
                  </div>
                  <ul className="list-disc list-inside text-sm text-muted-foreground">
                    {evaluation.aiStrengths.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}
              {evaluation.aiImprovements && evaluation.aiImprovements.length > 0 && (
                <div>
                  <div className="flex items-center gap-2 text-amber-600 mb-1">
                    <Lightbulb className="h-4 w-4" />
                    <span className="font-medium text-sm">Areas for Improvement</span>
                  </div>
                  <ul className="list-disc list-inside text-sm text-muted-foreground">
                    {evaluation.aiImprovements.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Human Feedback */}
        {evaluation.humanFeedback && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <User className="h-4 w-4 text-blue-600" />
                Human Feedback
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">{evaluation.humanFeedback}</p>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Metrics */}
      {evaluation.metrics && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Code Analysis Metrics</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 md:grid-cols-3">
              {evaluation.metrics.codeQuality && (
                <div>
                  <span className="font-medium">Code Quality</span>
                  <div className="text-2xl font-bold text-primary">
                    {evaluation.metrics.codeQuality.score}/100
                  </div>
                </div>
              )}
              {evaluation.metrics.commitHistory && (
                <div>
                  <span className="font-medium">Commit Activity</span>
                  <div className="text-sm text-muted-foreground">
                    {evaluation.metrics.commitHistory.totalCommits} commits,{" "}
                    {evaluation.metrics.commitHistory.contributors} contributors
                  </div>
                  <div className="text-sm">{evaluation.metrics.commitHistory.commitFrequency}</div>
                </div>
              )}
              {evaluation.metrics.documentation && (
                <div>
                  <span className="font-medium">Documentation</span>
                  <div className="text-sm text-muted-foreground">
                    README: {evaluation.metrics.documentation.hasReadme ? "Yes" : "No"}
                    {evaluation.metrics.documentation.hasReadme &&
                      ` (${evaluation.metrics.documentation.readmeQuality}/100)`}
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
