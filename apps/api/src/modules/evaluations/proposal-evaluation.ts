import { PROPOSAL_REVIEW_CRITERIA, PROPOSAL_REVIEW_RUBRIC_VERSION, type ProposalEvaluationContext } from "@acmp/shared";
import { EntityManager } from "typeorm";
import { EvaluationJob } from "@/database/entities/evaluation.entity";
import { Stage, Submission, SubmissionStatus } from "@/database/entities/stage.entity";
import { Team, TeamStatus } from "@/database/entities/team.entity";

export const PROPOSAL_EVALUATION_RUBRIC = {
  criteria: PROPOSAL_REVIEW_CRITERIA.map(criterion => ({ ...criterion, maxScore: 5, weight: 100 / PROPOSAL_REVIEW_CRITERIA.length })),
};

export const PROPOSAL_REVIEW_STATUSES = [SubmissionStatus.SUBMITTED, SubmissionStatus.PENDING_APPROVAL, SubmissionStatus.LATE, SubmissionStatus.EVALUATED];

export function proposalEvaluationContext(stage: Stage, team: Team, submission: Submission): ProposalEvaluationContext | undefined {
  if (!stage.isActive || !stage.requiresAiEvaluation || stage.workflowKey !== "proposal" || stage.cohortId !== team.cohortId ||
    team.status === TeamStatus.DISQUALIFIED || !team.registeredAt || !team.briefId || !team.briefAssignmentId ||
    submission.teamId !== team.id || submission.stageId !== stage.id || !submission.submittedAt ||
    (!PROPOSAL_REVIEW_STATUSES.includes(submission.status) && submission.status !== SubmissionStatus.APPROVED &&
      !(submission.status === SubmissionStatus.REJECTED && submission.feedback?.proposalDecisionSource === "ai")) ||
    submission.content?.briefId !== team.briefId) return;
  return { submissionId: submission.id, submissionVersion: submission.version, briefId: team.briefId,
    briefAssignmentId: team.briefAssignmentId, rubricVersion: PROPOSAL_REVIEW_RUBRIC_VERSION };
}

export function sameProposalEvaluation(a?: ProposalEvaluationContext, b?: ProposalEvaluationContext): boolean {
  return !!a && !!b && a.submissionId === b.submissionId && a.submissionVersion === b.submissionVersion &&
    a.briefId === b.briefId && a.briefAssignmentId === b.briefAssignmentId && a.rubricVersion === b.rubricVersion;
}

export function latestProposalEvaluationJob(manager: EntityManager, teamId: string, stageId: string, context: ProposalEvaluationContext) {
  return manager.createQueryBuilder(EvaluationJob, "job")
    .where("job.teamId = :teamId AND job.stageId = :stageId", { teamId, stageId })
    .andWhere("job.proposal_context = CAST(:context AS jsonb)", { context: JSON.stringify(context) })
    .orderBy("job.createdAt", "DESC").getOne();
}
