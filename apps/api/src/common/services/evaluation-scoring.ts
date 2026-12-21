import { BadRequestException } from "@nestjs/common";
import { PROPOSAL_REVIEW_CRITERIA } from "@acmp/shared";
import { DEFAULT_EVALUATION_CRITERIA, RubricCriterion, scoreAgainstRubric } from "./rubric-scoring";

type Score = { criterionId: string; criterionName?: string; score: number; maxScore: number; comment?: string; explanation?: string };
export interface ScoredEvaluation {
  scoringRubric?: RubricCriterion[] | null;
  aiScores?: Score[] | null;
  humanScores?: Score[] | null;
  aiOverallScore?: number | string | null;
  humanOverallScore?: number | string | null;
  stage?: { workflowKey?: string | null; evaluationCriteria?: RubricCriterion[] | null };
}

// Retain the weights actually used by older warmup evaluators. Never apply a
// new rubric to scores produced by an earlier version.
const warmupRubrics: RubricCriterion[][] = [
  [["deployment", 10], ["authentication", 15], ["lists", 15], ["items", 20], ["data", 20], ["security", 10], ["usability", 10]],
  [["deployment", 20], ["create_task", 20], ["complete_task", 20], ["delete_task", 15], ["persistence", 15], ["usability", 10]],
  [["warmup_web_app", 100]],
].map(items => items.map(([id, weight]) => ({ id: String(id), name: String(id), maxScore: id === "warmup_web_app" ? 1 : 3, weight: Number(weight) })));

function matches(criteria: RubricCriterion[], scores: Score[]): boolean {
  return criteria.length === scores.length && new Set(scores.map(s => s.criterionId)).size === scores.length &&
    criteria.every(c => scores.some(s => s.criterionId === c.id && Number(s.maxScore) === c.maxScore));
}

export function evaluationRubric(e: ScoredEvaluation): RubricCriterion[] {
  if (e.scoringRubric?.length) return e.scoringRubric;
  const scores = e.aiScores?.length ? e.aiScores : e.humanScores || [];
  const configured = e.stage?.evaluationCriteria;
  const candidates = [
    ...(e.stage?.workflowKey === "proposal" ? [PROPOSAL_REVIEW_CRITERIA.map(c => ({ ...c, maxScore: 5, weight: 100 / PROPOSAL_REVIEW_CRITERIA.length }))] : []),
    ...(e.stage?.workflowKey === "warmup" ? warmupRubrics : []),
    ...(configured?.length ? [configured] : []), DEFAULT_EVALUATION_CRITERIA,
  ];
  const rubric = candidates.find(c => matches(c, scores));
  if (!rubric) throw new BadRequestException("The rubric for this older evaluation is unavailable. Re-run the evaluation before editing scores.");
  return rubric.map(c => ({ ...c, name: scores.find(s => s.criterionId === c.id)?.criterionName || c.name }));
}

export function resolvedEvaluationScores(e: ScoredEvaluation, criteria = evaluationRubric(e)) {
  const overrides = e.humanScores || [];
  if (new Set(overrides.map(s => s.criterionId)).size !== overrides.length || overrides.some(s => !criteria.some(c => c.id === s.criterionId))) {
    throw new BadRequestException("Score each selected rubric criterion once; unknown criteria are not allowed");
  }
  const scores = criteria.map(c => {
    const human = overrides.find(s => s.criterionId === c.id);
    const score = human || e.aiScores?.find(s => s.criterionId === c.id);
    if (!score) throw new BadRequestException(`Provide a score for ${c.name}; no AI score is available`);
    return { ...score, criterionName: c.name, source: human ? "human" as const : "ai" as const, weight: c.weight };
  });
  scoreAgainstRubric(criteria, scores);
  return scores;
}

export function finalEvaluationScore(e: ScoredEvaluation): number | null {
  // An untouched AI result remains exactly the result that was evaluated.
  if (!e.humanScores?.length) return e.aiOverallScore != null ? Number(e.aiOverallScore) : null;
  const criteria = evaluationRubric(e);
  return scoreAgainstRubric(criteria, resolvedEvaluationScores(e, criteria));
}

export function evaluationScoreView(e: ScoredEvaluation) {
  try {
    const scoringRubric = evaluationRubric(e);
    // A new human-only assessment has a valid rubric but no scores yet.
    if (!e.aiScores?.length && !e.humanScores?.length) return { scoringRubric, effectiveScores: [] };
    return { scoringRubric, effectiveScores: resolvedEvaluationScores(e, scoringRubric) };
  } catch (error) {
    // An old, unrecognised rubric must not break the results page or guess weights.
    return { scoringError: error instanceof Error ? error.message : "The evaluation rubric is unavailable" };
  }
}
