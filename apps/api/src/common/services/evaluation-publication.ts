import { resolvedEvaluationScores } from "./evaluation-scoring";
import { publicReviewText, publicStageView } from "./public-review-text";
import { warmupConfigIsCurrent } from "./team-workflow";
import { EntityManager } from "typeorm";
import { Evaluation } from "../../database/entities/evaluation.entity";
import { Stage, Submission, SubmissionStatus } from "../../database/entities/stage.entity";
import { Team } from "../../database/entities/team.entity";
import { warmupAssignmentContext } from "./warmup-carryover";

/** An immutable released copy is separate from the mutable staff assessment. */
export function releasedEvaluation(evaluation: Evaluation): Evaluation | null {
  if (!evaluation.publishedResult) return null;
  return Object.assign(new Evaluation(), evaluation.publishedResult, { stage: evaluation.stage, isPublished: true,
    finalScore: evaluation.publishedResult.finalScore == null ? null : Number(evaluation.publishedResult.finalScore) });
}
export function snapshotEvaluation(evaluation: Evaluation, submission: Submission) {
  const fields = ["id", "teamId", "stageId", "cohortId", "aiScores", "aiOverallScore", "aiFeedback", "aiStrengths", "aiImprovements", "aiEvaluatedAt", "humanScores", "humanOverallScore", "humanFeedback", "humanEvaluatedAt", "scoringRubric", "finalScore", "publishedAt", "proposalContext", "warmupContext", "evidenceLimitations"] as const;
  return { ...Object.fromEntries(fields.map(key => [key, evaluation[key]])), isPublished: true,
    submissionResult: { id: submission.id, version: submission.version, status: submission.status, score: submission.score,
      feedback: submission.feedback, evaluationNotes: submission.evaluationNotes, evaluatedAt: submission.evaluatedAt,
      approvedAt: submission.approvedAt, approvalNotes: submission.approvalNotes, rejectedAt: submission.rejectedAt, rejectionReason: submission.rejectionReason } };
}

export function releasedForSubmission(evaluation: Evaluation | null | undefined, submission: Submission, team: Team | null, stage: Stage | null) {
  const released = evaluation?.publishedResult, context = released?.proposalContext || released?.warmupContext;
  const identity = team && released?.warmupContext ? warmupAssignmentContext(team, submission) : team;
  return !!released && released.submissionResult?.id === submission.id && released.submissionResult.version === submission.version &&
    (!context || (context.briefId === identity?.briefId && context.briefAssignmentId === identity?.briefAssignmentId)) &&
    (!released.warmupContext || (!!stage && warmupConfigIsCurrent(released.warmupContext.configHash, stage)));
}

export async function participantSubmissionView(manager: EntityManager, submission: Submission | null): Promise<Submission | null> {
  if (!submission) return null;
  const stage = submission.stage || await manager.findOneBy(Stage, { id: submission.stageId });
  const privateAssessment = stage?.requiresAiEvaluation || submission.feedback?.proposalDecisionSource || submission.feedback?.warmup;
  if (!privateAssessment) return neutralSubmission(Object.assign(new Submission(), submission, { stage: publicStageView(submission.stage) }));
  const evaluation = await manager.findOneBy(Evaluation, { teamId: submission.teamId, stageId: submission.stageId });
  const released = evaluation?.publishedResult;
  const team = submission.team || await manager.findOneBy(Team, { id: submission.teamId });
  const current = releasedForSubmission(evaluation, submission, team, stage);
  const view = Object.assign(new Submission(), submission);
  // Do not return reviewer identities, internal job errors or unreleased assessment fields.
  Object.assign(view, { score: null, feedback: null, evaluationNotes: null, evaluatedAt: null, evaluatedBy: null,
    approvedAt: null, approvedBy: null, approvalNotes: null, rejectedAt: null, rejectedBy: null, rejectionReason: null });
  if (current) {
    Object.assign(view, structuredClone(released!.submissionResult));
  } else if (![SubmissionStatus.DRAFT, SubmissionStatus.SUBMITTED, SubmissionStatus.LATE].includes(view.status)) {
    view.status = SubmissionStatus.PENDING_APPROVAL;
  }
  view.stage = publicStageView(view.stage);
  return neutralSubmission(view);
}

function neutralSubmission(view: Submission): Submission {
  view.approvalNotes = publicReviewText(view.approvalNotes) as string;
  view.rejectionReason = publicReviewText(view.rejectionReason) as string;
  view.evaluationNotes = publicReviewText(view.evaluationNotes) as string;
  if (view.feedback) {
    view.feedback = structuredClone(view.feedback);
    delete view.feedback.proposalDecisionSource;
    view.feedback.comments = publicReviewText(view.feedback.comments) as string;
    if (view.feedback.warmup) {
      delete view.feedback.warmup.decisionSource;
      view.feedback.warmup.summary = publicReviewText(view.feedback.warmup.summary) || "";
    }
    view.feedback.strengths = view.feedback.strengths?.map(v => publicReviewText(v) || "");
    view.feedback.improvements = view.feedback.improvements?.map(v => publicReviewText(v) || "");
  }
  return view;
}

/** Public DTO contains outcomes, never evaluator/provider details or mutable drafts. */
export function participantEvaluationView(evaluation: Evaluation) {
  const scores = resolvedEvaluationScores(evaluation);
  return { id: evaluation.id, stageId: evaluation.stageId, teamId: evaluation.teamId, isPublished: true,
    publishedAt: evaluation.publishedAt, overallScore: evaluation.finalScore,
    feedback: publicReviewText(evaluation.humanFeedback || evaluation.aiFeedback),
    criteria: scores.map(c => ({ criterionId: c.criterionId, criterionName: c.criterionName, score: c.score, maxScore: c.maxScore,
      feedback: publicReviewText(c.comment || c.explanation) })),
  };
}

export async function submissionDecisionReleased(manager: EntityManager, stage: Stage, team: Team, submission: Submission | null | undefined): Promise<boolean> {
  if (!submission) return false;
  if (!stage.requiresAiEvaluation) return true; // Explicit manual approval is the release action for manual-only stages.
  const evaluation = await manager.findOneBy(Evaluation, { teamId: team.id, stageId: stage.id });
  return releasedForSubmission(evaluation, submission, team, stage) && evaluation!.publishedResult!.submissionResult.status === submission.status;
}
