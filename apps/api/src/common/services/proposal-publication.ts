import { snapshotEvaluation } from "./evaluation-publication";
import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { isLearningCertificationIssue } from "@acmp/shared";
import { Evaluation } from "../../database/entities/evaluation.entity";
import { Submission, SubmissionStatus } from "../../database/entities/stage.entity";
import { AuditAction, AuditLog } from "../../database/entities/audit-log.entity";
import { resolvedEvaluationScores, finalEvaluationScore } from "./evaluation-scoring";
import { PROPOSAL_EVALUATION_RUBRIC, proposalEvaluationContext, sameProposalEvaluation } from "../../modules/evaluations/proposal-evaluation";
import { grantStageCorrection } from "./stage-corrections";
import { teamRuleContext, reconcileTeamBuildActivation } from "./team-rules";

/** No approval, correction allowance or participant notice exists before publication. */
export async function applyPublishedProposalDecision(manager: EntityManager, evaluation: Evaluation, publisherId?: string) {
  const { team, report } = await teamRuleContext(manager, evaluation.teamId);
  const stage = evaluation.stage;
  const submission = await manager.findOne(Submission, { where: { teamId: team.id, stageId: evaluation.stageId }, lock: { mode: "pessimistic_write" } });
  if (!stage || !submission || !sameProposalEvaluation(evaluation.proposalContext, proposalEvaluationContext(stage, team, submission))) {
    throw new BadRequestException("Only the current proposal assessment can be published");
  }
  const scores = resolvedEvaluationScores(evaluation, PROPOSAL_EVALUATION_RUBRIC.criteria);
  const gaps = scores.filter(c => c.score < 3);
  const eligibilityIssues = report.challengeIssues.filter(issue => !isLearningCertificationIssue(issue));
  const passed = !gaps.length && !eligibilityIssues.length;
  const before = { status: submission.status, score: submission.score };
  const alreadyPassed = !!submission.approvedAt && [SubmissionStatus.APPROVED, SubmissionStatus.EVALUATED].includes(submission.status);
  const now = evaluation.publishedAt || new Date();
  const reason = [...gaps.map(c => `${c.criterionName} (${c.score}/5): ${c.comment || c.explanation || "At least 3/5 is required."}`), ...eligibilityIssues.map(i => i.message), ...(evaluation.evidenceLimitations || [])].join("\n").slice(0, 5000);
  Object.assign(submission, { status: passed ? SubmissionStatus.APPROVED : SubmissionStatus.REJECTED,
    score: finalEvaluationScore(evaluation), evaluatedAt: now, evaluatedBy: publisherId || null,
    evaluationNotes: evaluation.humanFeedback || evaluation.aiFeedback,
    feedback: { proposalDecisionSource: "ai", proposalScores: Object.fromEntries(scores.map(c => [c.criterionId, c.score])),
      strengths: evaluation.aiStrengths, improvements: evaluation.aiImprovements },
    approvedAt: passed ? alreadyPassed ? submission.approvedAt : now : null, approvedBy: passed ? publisherId || null : null,
    approvalNotes: passed ? "Published proposal assessment: all six criteria met 3/5." : null,
    rejectedAt: passed ? null : now, rejectedBy: passed ? null : publisherId || null, rejectionReason: passed ? null : reason });
  if (!passed && before.status !== SubmissionStatus.REJECTED) await grantStageCorrection(manager, team, stage);
  await manager.save(Submission, submission);
  await manager.save(AuditLog, manager.create(AuditLog, { actorId: publisherId, action: passed ? AuditAction.APPROVAL : AuditAction.REJECTION,
    entityType: "Submission", entityId: submission.id, description: "Applied published proposal assessment", before,
    after: { status: submission.status, score: submission.score }, metadata: { source: "proposal_publication", evaluationId: evaluation.id,
      submissionVersion: submission.version, minimumCriterionScore: 3, criteria: scores.map(c => ({ id: c.criterionId, score: c.score, source: c.source })) } }));
  evaluation.publishedResult = snapshotEvaluation(evaluation, submission);
  await manager.update(Evaluation, evaluation.id, { publishedResult: evaluation.publishedResult });
  await reconcileTeamBuildActivation(manager, team.id, "proposal_publication");
  return submission;
}
