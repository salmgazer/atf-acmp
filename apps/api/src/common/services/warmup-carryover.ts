import type { Team } from "../../database/entities/team.entity";
import type { Submission } from "../../database/entities/stage.entity";

/** A credit is valid only for its exact submission and authorised target assignment. */
export function hasWarmupCarryover(team: Team, submission: Submission | null | undefined): boolean {
  const credit = team.warmupCarryover;
  return !!credit && !!submission && !!credit.correctionId && !!credit.sourceBriefId && !!credit.sourceAssignmentId &&
    credit.targetBriefId === (team.briefId || null) && credit.targetAssignmentId === (team.briefAssignmentId || null) &&
    credit.submissionId === submission.id && credit.submissionVersion === submission.version &&
    submission.content?.briefId === credit.sourceBriefId && Number.isFinite(Date.parse(credit.completedAt));
}

export function warmupAssignmentContext(team: Team, submission: Submission) {
  return hasWarmupCarryover(team, submission)
    ? { briefId: team.warmupCarryover!.sourceBriefId, briefAssignmentId: team.warmupCarryover!.sourceAssignmentId }
    : { briefId: team.briefId, briefAssignmentId: team.briefAssignmentId };
}

export const warmupSubmissionMatchesTeam = (submission: Submission, team: Team) =>
  submission.content?.briefId === team.briefId || hasWarmupCarryover(team, submission);
