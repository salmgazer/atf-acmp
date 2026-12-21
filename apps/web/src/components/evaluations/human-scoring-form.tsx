"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useForm, useFieldArray } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Bot,
  User,
  Loader2,
  Save,
  Star,
  ExternalLink,
  FileText,
  Github,
  Video,
  CheckCircle,
  AlertCircle,
  MoveHorizontal,
  CircleHelp,
} from "lucide-react";
import { PortalBackLink, PortalPageHeader, PortalRecordState } from "@/components/ui/portal-page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import { useAuthStore } from "@/lib/stores/auth-store";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { Progress } from "@/components/ui/progress";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  useEvaluation,
  useSubmitHumanScore,
} from "@/lib/api/hooks/use-evaluations";

interface HumanScoringFormProps {
  evaluationId: string;
}

interface FormValues {
  scores: Array<{
    criterionId: string;
    criterionName: string;
    score: number;
    maxScore: number;
    comment: string;
    useHuman: boolean;
    weight: number;
  }>;
  feedback: string;
}

export function HumanScoringForm({ evaluationId }: HumanScoringFormProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: evaluation, isLoading, error: loadError, refetch } = useEvaluation(evaluationId);
  const { mutateAsync: submitScore, isPending: isSubmitting } = useSubmitHumanScore();
  const userId = useAuthStore(state => state.user?.id);
  const hintKey = `acmp:human-score-guidance:v1:${userId || "staff"}`;
  const [showScoreHint, setShowScoreHint] = useState(false);
  const initializedEvaluation = useRef<string | null>(null);
  useEffect(() => {
    try { setShowScoreHint(localStorage.getItem(hintKey) !== "seen"); }
    catch { setShowScoreHint(true); }
  }, [hintKey]);
  function changeScoreHint(open: boolean) {
    setShowScoreHint(open);
    if (!open) { try { localStorage.setItem(hintKey, "seen"); } catch { /* The guidance still works without storage. */ } }
  }
  const [error, setError] = useState<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    reset,
  } = useForm<FormValues>({
    defaultValues: {
      scores: [],
      feedback: "",
    },
  });

  const { fields } = useFieldArray({
    control,
    name: "scores",
  });

  // Initialize once per record. Background activity/spend updates must not
  // overwrite a reviewer's scores, comments or feedback.
  useEffect(() => {
    if (!evaluation || initializedEvaluation.current === evaluation.id) return;
    initializedEvaluation.current = evaluation.id;
    const criteria = evaluation.scoringRubric || (evaluation.aiScores || []).map(s => ({
      id: s.criterionId, name: s.criterionName, maxScore: s.maxScore, weight: 100 / (evaluation.aiScores?.length || 1),
    }));
    reset({ scores: criteria.map(criterion => {
      const human = evaluation.humanScores?.find(s => s.criterionId === criterion.id);
      const ai = evaluation.aiScores?.find(s => s.criterionId === criterion.id);
      return { criterionId: criterion.id, criterionName: criterion.name, maxScore: criterion.maxScore,
        score: human?.score ?? ai?.score ?? 0, comment: human?.comment || "", weight: criterion.weight, useHuman: !!human || !ai };
    }), feedback: evaluation.humanFeedback || "" });
  }, [evaluation, reset]);

  const scores = watch("scores");

  // The preview uses rubric weights, with human precedence per criterion.
  const calculateHumanScore = (): number => !scores.some(s => s.useHuman) && evaluation?.aiOverallScore != null
    ? Number(evaluation.aiOverallScore)
    : Math.round(scores.reduce((sum, s) => sum + (s.maxScore > 0 ? s.score / s.maxScore * s.weight : 0), 0) * 100) / 100;
  const changeScore = (index: number, value: number) => {
    setValue(`scores.${index}.score`, value, { shouldDirty: true });
    setValue(`scores.${index}.useHuman`, true, { shouldDirty: true });
  };

  const onSubmit = async (data: FormValues) => {
    setError(null);
    try {
      await submitScore({
        evaluationId,
        scores: data.scores.filter(s => s.useHuman).map((s) => ({
          criterionId: s.criterionId,
          criterionName: s.criterionName,
          score: s.score,
          maxScore: s.maxScore,
          comment: s.comment || undefined,
        })),
        feedback: data.feedback || undefined,
      });
      queryClient.invalidateQueries({ queryKey: ["evaluations"] });
      toast.success("Scores saved as a draft. Publish the evaluation to release these changes.");
      router.push(`/staff/evaluations/${evaluationId}`);
    } catch (err: any) {
      setError(err.message || "Failed to submit scores");
    }
  };

  const evaluationHref = `/staff/evaluations/${evaluationId}`;
  if (isLoading || !evaluation) {
    return (
      <div className="space-y-4">
        <PortalBackLink href="/staff/evaluations">Back to evaluations</PortalBackLink>
        <PortalRecordState record="evaluation" loading={isLoading} error={loadError} retry={refetch} />
      </div>
    );
  }

  const humanScore = calculateHumanScore();
  const aiScore = evaluation.aiOverallScore != null ? Math.round(evaluation.aiOverallScore) : null;


  return (
    <TooltipProvider>
      <div className="space-y-6">
        <PortalBackLink href={evaluationHref}>Back to evaluation</PortalBackLink>
        {evaluation.isPublished && <p role="note" className="rounded-xl border border-blue-500/25 bg-blue-500/5 p-4 text-sm">This evaluation is published. Saving creates an unpublished revision; publish it again to release the updated result. Human scores replace AI scores only for the criteria you score. Warmup decisions change when you republish. Proposal approval decisions are managed separately.</p>}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <PortalPageHeader
            title={`${evaluation.team?.name || "Team"} - Human Scoring`}
            description={evaluation.stage ? `Stage ${evaluation.stage.number} · ${evaluation.stage.name}` : undefined}
          />
          <div className="flex flex-wrap items-center gap-5 rounded-xl border bg-card p-3">
            {/* AI Score */}
            {aiScore !== null && (
              <div className="text-center">
                <div className="flex items-center gap-1 text-2xl font-bold text-purple-600">
                  <Bot className="h-5 w-5" />
                  {aiScore}%
                </div>
                <div className="text-xs text-muted-foreground">AI Score</div>
              </div>
            )}
            {/* Human Score */}
            <div className="text-center">
              <div className="flex items-center gap-1 text-2xl font-bold text-primary">
                <User className="h-5 w-5" />
                {humanScore}%
              </div>
              <div className="text-xs text-muted-foreground">Final score preview</div>
            </div>
                    <Popover open={showScoreHint} onOpenChange={changeScoreHint}>
                      <PopoverTrigger asChild><Button type="button" size="sm" variant="outline"><CircleHelp aria-hidden className="size-4" /> How to score</Button></PopoverTrigger>
                      <PopoverContent side="bottom" align="end" onOpenAutoFocus={event => event.preventDefault()} className="max-w-[calc(100vw-2rem)] text-sm">
                        <p className="font-semibold">Drag the blue handle to score</p>
                        <p className="mt-2 text-muted-foreground">Move it left or right, tap the track, or enter a number. You can also focus the handle and use the arrow keys.</p>
                        <Button type="button" size="sm" className="mt-3" onClick={() => changeScoreHint(false)}>Got it</Button>
                      </PopoverContent>
                    </Popover>
          </div>
        </div>

        {evaluation.scoringError && <Alert variant="destructive"><AlertDescription>{evaluation.scoringError}</AlertDescription></Alert>}
        {/* Error Alert */}
        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {/* Already Scored Notice */}
        {evaluation.humanEvaluatedAt && (
          <Alert>
            <CheckCircle className="h-4 w-4" />
            <AlertDescription>
              This evaluation was already scored by a human reviewer. You can update the scores if needed.
            </AlertDescription>
          </Alert>
        )}

        <div className="grid gap-6 lg:grid-cols-3">
          {/* Left Column - Submission Details */}
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Submission Details</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-2">
                  <p className="flex items-center gap-2 text-sm font-medium"><FileText aria-hidden className="h-4 w-4 text-muted-foreground" /> Submission documents</p>
                  {evaluation.submission?.fileUrls?.length ? evaluation.submission.fileUrls.map((file, index) =>
                    <SubmissionResource key={`${file.url}-${index}`} label={file.name || "Submission document"} url={file.url} />
                  ) : <p className="text-xs text-muted-foreground">No documents submitted.</p>}
                </div>
                <Separator />
                <div className="space-y-2">
                  <p className="flex items-center gap-2 text-sm font-medium"><Github aria-hidden className="h-4 w-4 text-muted-foreground" /> GitHub repository</p>
                  <SubmissionResource label="Open GitHub repository" url={evaluation.submission?.githubUrl} />
                </div>
                {evaluation.stage?.workflowKey === "warmup" && <div className="space-y-2">
                  <p className="text-sm font-medium">Deployed app</p>
                  <SubmissionResource label="Open deployed app" url={evaluation.submission?.deploymentUrl} />
                </div>}
                <Separator />
                <div className="space-y-2">
                  <p className="flex items-center gap-2 text-sm font-medium"><Video aria-hidden className="h-4 w-4 text-muted-foreground" /> Video submission</p>
                  <SubmissionResource label="Open video submission" url={evaluation.submission?.videoUrl} />
                </div>
              </CardContent>
            </Card>

            {/* AI Feedback */}
            {evaluation.aiFeedback && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Bot className="h-4 w-4 text-purple-600" />
                    AI Feedback
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground">
                  {evaluation.aiFeedback}
                </CardContent>
              </Card>
            )}

            {/* AI Strengths/Improvements */}
            {(evaluation.aiStrengths?.length || evaluation.aiImprovements?.length) && (
              <Card>
                <CardContent className="pt-6 space-y-4">
                  {evaluation.aiStrengths && evaluation.aiStrengths.length > 0 && (
                    <div>
                      <Label className="text-green-600">AI Identified Strengths</Label>
                      <ul className="list-disc list-inside text-sm text-muted-foreground mt-1">
                        {evaluation.aiStrengths.map((s, i) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {evaluation.aiImprovements && evaluation.aiImprovements.length > 0 && (
                    <div>
                      <Label className="text-amber-600">AI Identified Improvements</Label>
                      <ul className="list-disc list-inside text-sm text-muted-foreground mt-1">
                        {evaluation.aiImprovements.map((s, i) => (
                          <li key={i}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
          </div>


          {/* Right Column - Scoring Form */}
          <div className="lg:col-span-2">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
              {/* Scoring Criteria */}
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <CardTitle className="flex items-center gap-2"><Star aria-hidden className="h-5 w-5" /> Evaluation Criteria</CardTitle>

                  </div>
                  <CardDescription>
                    Changing a score uses your human score for that criterion. Other criteria keep their AI score. Select “Use AI score” to remove an override.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">
                  {fields.map((field, index) => {
                    const aiCriterion = evaluation.aiScores?.find(
                      (s) => s.criterionId === field.criterionId
                    );
                    const currentScore = scores[index]?.score || 0;
                    const maxScore = field.maxScore;

                    return (
                      <div key={field.id} className="space-y-4">
                        {index > 0 && <Separator />}
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <Label className="text-base font-medium">
                              {field.criterionName}
                            </Label>
                            <div className="flex items-center gap-4">
                              {aiCriterion && (
                                <Tooltip>
                                  <TooltipTrigger type="button" aria-label={`AI explanation for ${field.criterionName}`}>
                                    <Badge variant="outline" className="text-purple-600">
                                      <Bot className="mr-1 h-3 w-3" />
                                      {aiCriterion.score}/{aiCriterion.maxScore}
                                    </Badge>
                                  </TooltipTrigger>
                                  <TooltipContent className="max-w-sm">
                                    <p className="font-medium">AI Explanation:</p>
                                    <p>{aiCriterion.explanation}</p>
                                  </TooltipContent>
                                </Tooltip>
                              )}
                              <div className="flex items-center gap-1.5">
                                <Input type="number" aria-label={`Numeric score for ${field.criterionName}`} min={0} max={maxScore} step={1}
                                  value={currentScore} className="h-10 w-16 text-center font-semibold tabular-nums"
                                  onChange={event => changeScore(index, Math.min(maxScore, Math.max(0, Math.round(Number(event.target.value) || 0))))} />
                                <span className="text-sm text-muted-foreground">/ {maxScore}</span>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Badge variant="outline" className={scores[index]?.useHuman ? "text-blue-600" : "text-purple-600"}>
                              {scores[index]?.useHuman ? "Human score will be published" : "AI score will be published"}
                            </Badge>
                            {aiCriterion && <Button type="button" size="sm" variant="ghost"
                              aria-label={`${scores[index]?.useHuman ? "Use AI score" : "Use human score"} for ${field.criterionName}`}
                              onClick={() => {
                                const useHuman = !scores[index]?.useHuman;
                                setValue(`scores.${index}.useHuman`, useHuman, { shouldDirty: true });
                                if (!useHuman) setValue(`scores.${index}.score`, aiCriterion.score, { shouldDirty: true });
                              }}>{scores[index]?.useHuman ? "Use AI score" : "Use human score"}</Button>}
                          </div>

                          {/* Score Slider */}
                          <div className="px-2">
                            <Slider
                              data-testid={`score-slider-${field.criterionId}`}
                              value={[currentScore]}
                              thumbLabel={`Your score for ${field.criterionName}`}
                              thumbClassName="flex size-9 cursor-ew-resize items-center justify-center rounded-xl border-blue-600 bg-blue-600 text-white shadow-md ring-4 ring-blue-500/15 hover:bg-blue-700 focus-visible:ring-blue-500"
                              thumbContent={<MoveHorizontal aria-hidden className="size-4" />}
                              trackClassName="h-2.5 bg-blue-100 dark:bg-blue-950"
                              rangeClassName="bg-blue-600"
                              className="cursor-pointer py-4"
                              min={0}
                              max={maxScore}
                              step={1}
                              onValueChange={([value]) => changeScore(index, value)}
                            />
                            <div className="flex justify-between mt-1">
                              <span className="text-xs text-muted-foreground">0</span>
                              <span className="text-xs text-muted-foreground">{maxScore}</span>
                            </div>
                          </div>

                          {/* Score Comparison */}
                          {aiCriterion && (
                            <div className="flex items-center gap-2 text-sm">
                              <span className="text-muted-foreground">AI:</span>
                              <Progress
                                aria-label={`AI score for ${field.criterionName}`}
                                aria-valuetext={`${aiCriterion.score} out of ${aiCriterion.maxScore}`}
                                value={(aiCriterion.score / aiCriterion.maxScore) * 100}
                                className="h-2 flex-1"
                                indicatorClassName="bg-emerald-600 dark:bg-emerald-400"
                              />
                              <span className="text-muted-foreground">You:</span>
                              <Progress
                                aria-label={`Your score for ${field.criterionName}`}
                                aria-valuetext={`${currentScore} out of ${maxScore}`}
                                value={(currentScore / maxScore) * 100}
                                className="h-2 flex-1"
                                indicatorClassName="bg-blue-600 dark:bg-blue-400"
                              />
                            </div>
                          )}

                          {/* Comment */}
                          <Textarea
                            placeholder={`Add comments for ${field.criterionName} (optional)`}
                            {...register(`scores.${index}.comment`, { onChange: () => setValue(`scores.${index}.useHuman`, true, { shouldDirty: true }) })}
                            rows={2}
                          />
                        </div>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>

              {/* Overall Feedback */}
              <Card>
                <CardHeader>
                  <CardTitle>Overall Feedback</CardTitle>
                  <CardDescription>
                    Provide comprehensive feedback for the team
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Textarea
                    placeholder="Your overall assessment and recommendations..."
                    {...register("feedback")}
                    rows={5}
                  />
                </CardContent>
              </Card>

              {/* Submit Button */}
              <div className="flex justify-end gap-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => router.push("/staff/evaluations")}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={isSubmitting || !!evaluation.scoringError}>
                  {isSubmitting ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="mr-2 h-4 w-4" />
                  )}
                  Submit Human Scores
                </Button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}


function SubmissionResource({ label, url }: { label: string; url?: string }) {
  let href: string | null = null;
  try {
    const parsed = new URL(url || "");
    if (["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password) href = parsed.href;
  } catch { /* Missing or invalid links must never navigate back to the current page. */ }
  return href ? <a href={href} target="_blank" rel="noopener noreferrer" className="flex items-start justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-500/10 hover:underline dark:text-blue-300">
    <span className="break-words [overflow-wrap:anywhere]">{label}</span><ExternalLink aria-hidden className="mt-0.5 size-3.5 shrink-0" />
  </a> : <p className="text-xs text-muted-foreground">{url ? "Link unavailable." : "Not submitted."}</p>;
}
