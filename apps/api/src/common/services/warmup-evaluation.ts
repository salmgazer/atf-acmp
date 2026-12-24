import { snapshotEvaluation } from "./evaluation-publication";
import { BadRequestException } from "@nestjs/common";
import { Stage, Submission, SubmissionStatus } from "../../database/entities/stage.entity";
import { Team } from "../../database/entities/team.entity";
import type { WarmupEvaluationContext } from "../../database/entities/evaluation.entity";
import { warmupConfigHash, warmupConfigIsCurrent } from "./team-workflow";
import { assertProposalReadyForWarmup } from "./team-workflow";
import { EntityManager } from "typeorm";
import type { Evaluation } from "../../database/entities/evaluation.entity";
import { AuditAction, AuditLog } from "../../database/entities/audit-log.entity";
import { CohortStatus } from "../../database/entities/cohort.entity";
import { WARMUP_RUBRIC } from "../../modules/evaluations/warmup-rubric";
import { evaluationRubric, finalEvaluationScore, resolvedEvaluationScores } from "./evaluation-scoring";
import { grantStageCorrection } from "./stage-corrections";
import { reconcileTeamBuildActivation } from "./team-rules";
import { hasWarmupCarryover, warmupAssignmentContext, warmupSubmissionMatchesTeam } from "./warmup-carryover";

export const WARMUP_MINIMUM_CRITERION_SCORE = 2;

export function warmupScoreDecision(evaluation: Evaluation) {
  const rubric = evaluationRubric(evaluation);
  if (rubric.length !== WARMUP_RUBRIC.criteria.length || !WARMUP_RUBRIC.criteria.every(criterion =>
    rubric.some(item => item.id === criterion.id && item.maxScore === criterion.maxScore))) {
    throw new BadRequestException("Score all seven current warmup criteria before publishing; older rubrics require a new assessment");
  }
  const scores = resolvedEvaluationScores(evaluation, rubric);
  const score = finalEvaluationScore(evaluation);
  if (score == null || !Number.isFinite(score)) throw new BadRequestException("Complete the warmup scores before publishing");
  const gaps = scores.filter(item => item.score < WARMUP_MINIMUM_CRITERION_SCORE);
  const source = scores.every(item => item.source === "ai") ? "ai" as const : scores.every(item => item.source === "human") ? "human" as const : "mixed" as const;
  return { passed: gaps.length === 0, score, scores, gaps, source };
}

export function warmupEvaluationContext(stage: Stage, team: Team, submission: Submission): WarmupEvaluationContext {
  if (stage.workflowKey !== "warmup" || !stage.isActive || stage.cohortId !== team.cohortId ||
      submission.teamId !== team.id || submission.stageId !== stage.id || !submission.submittedAt ||
      submission.status === SubmissionStatus.DRAFT || !team.briefId || !team.briefAssignmentId || !warmupSubmissionMatchesTeam(submission, team) ||
      !submission.content.deploymentUrl || !submission.githubUrl) {
    throw new BadRequestException("Submit the warmup for the team's current brief before scoring it");
  }
  const identity = warmupAssignmentContext(team, submission);
  return { submissionId: submission.id, submissionVersion: submission.version, briefId: identity.briefId!,
    briefAssignmentId: identity.briefAssignmentId!, configHash: warmupConfigHash(stage), deploymentUrl: submission.content.deploymentUrl, repositoryUrl: submission.githubUrl };
}

export function sameWarmupEvaluation(context: WarmupEvaluationContext | null | undefined, stage: Stage, team: Team, submission: Submission): boolean {
  if (!context) return false;
  try {
    const current = warmupEvaluationContext(stage, team, submission);
    return context.submissionId === current.submissionId && context.submissionVersion === current.submissionVersion &&
      context.briefId === current.briefId && context.briefAssignmentId === current.briefAssignmentId && context.deploymentUrl === current.deploymentUrl && context.repositoryUrl === current.repositoryUrl &&
      warmupConfigIsCurrent(context.configHash, stage);
  } catch { return false; }
}

/** The published assessment is the decision. Saving scores alone never changes team eligibility. */
export async function applyPublishedWarmupDecision(manager: EntityManager, evaluation: Evaluation, publisherId?: string) {
  const stage = await manager.findOneByOrFail(Stage, { id: evaluation.stageId });
  const team = await manager.findOneOrFail(Team, { where: { id: evaluation.teamId }, relations: ["cohort", "brief"] });
  const submission = await manager.findOne(Submission, { where: { teamId: team.id, stageId: stage.id }, lock: { mode: "pessimistic_write" } });
  if (!evaluation.isPublished || !submission || !sameWarmupEvaluation(evaluation.warmupContext, stage, team, submission) ||
      !team.registeredAt || team.status === "disqualified" || team.brief?.status !== "approved" || team.brief.cohortId !== team.cohortId ||
      ![CohortStatus.ACTIVE, CohortStatus.EVALUATION].includes(team.cohort.status)) {
    throw new BadRequestException("Only the current warmup for an ongoing registered team can be published");
  }
  if (!hasWarmupCarryover(team, submission)) await assertProposalReadyForWarmup(manager, team);
  const decision = warmupScoreDecision(evaluation);
  const previous = submission.feedback?.warmup;
  const wasPassed = !!previous?.passed && submission.status === SubmissionStatus.EVALUATED;
  const now = evaluation.publishedAt || new Date();
  const reason = decision.gaps.map(item => `${item.criterionName} (${item.score}/${item.maxScore}): ${item.comment || item.explanation || "At least 2/3 is required."}`).join("\n");
  const before = { status: submission.status, passed: !!previous?.passed, score: submission.score };
  submission.feedback = { ...submission.feedback, warmup: {
    ...evaluation.warmupContext!, summary: evaluation.humanFeedback || evaluation.aiFeedback || "Warmup assessment published.",
    passed: decision.passed, awaitingLiveReview: false, awaitingPublication: false,
    qualityScore: decision.score, checkedAt: now.toISOString(), evaluationId: evaluation.id,
    publishedAt: now.toISOString(), decisionSource: decision.source, minimumCriterionScore: WARMUP_MINIMUM_CRITERION_SCORE,
  } };
  submission.score = decision.score;
  submission.status = decision.passed ? SubmissionStatus.EVALUATED : SubmissionStatus.REJECTED;
  submission.evaluatedAt = decision.passed && wasPassed ? submission.evaluatedAt || now : now;
  submission.evaluatedBy = publisherId ?? null as any;
  submission.approvedAt = decision.passed ? wasPassed ? submission.approvedAt || now : now : null as any;
  submission.approvedBy = decision.passed ? publisherId ?? null as any : null as any;
  submission.approvalNotes = decision.passed ? "Passed published warmup assessment: every criterion met 2/3." : null as any;
  submission.rejectedAt = decision.passed ? null as any : now;
  submission.rejectedBy = !decision.passed ? publisherId ?? null as any : null as any;
  submission.rejectionReason = decision.passed ? null as any : reason.slice(0, 5000);
  if (!decision.passed && !(previous?.evaluationId === evaluation.id && previous.passed === false)) await grantStageCorrection(manager, team, stage);
  await manager.save(Submission, submission);
  await manager.save(AuditLog, manager.create(AuditLog, {
    actorId: publisherId, action: decision.passed ? AuditAction.APPROVAL : AuditAction.REJECTION,
    entityType: "Submission", entityId: submission.id, description: "Applied published warmup assessment",
    before, after: { status: submission.status, passed: decision.passed, score: decision.score,
      criteria: decision.scores.map(item => ({ criterionId: item.criterionId, score: item.score, maxScore: item.maxScore, source: item.source })) },
    metadata: { source: "warmup_publication", evaluationId: evaluation.id, teamId: team.id,
      submissionVersion: submission.version, scoreSource: decision.source, minimumCriterionScore: WARMUP_MINIMUM_CRITERION_SCORE },
  }));
  evaluation.publishedResult = snapshotEvaluation(evaluation, submission);
  await manager.update("Evaluation", evaluation.id, { publishedResult: evaluation.publishedResult });
  await reconcileTeamBuildActivation(manager, team.id, "warmup_publication");
  return submission;
}
