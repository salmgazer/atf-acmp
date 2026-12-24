import { submissionDecisionReleased } from "./evaluation-publication";
import { createHash } from "crypto";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { Stage, Submission, SubmissionStatus } from "@/database/entities/stage.entity";
import { Team } from "@/database/entities/team.entity";
import { teamRuleContext } from "./team-rules";
import { warmupAssignmentContext, warmupSubmissionMatchesTeam } from "./warmup-carryover";

/** Team-origin briefs are never part of the partner allocation pool, including legacy shared records. */
export const isPoolBrief = (brief: { source?: string; submittedByTeamId?: string | null; shareWithTeams?: boolean }) => brief.source !== "team" && !brief.submittedByTeamId;
export async function assertProblemChosen(manager: EntityManager, teamId: string) {
  const context = await teamRuleContext(manager, teamId);
  if (context.team.status === "disqualified") throw new ForbiddenException("Disqualified teams cannot progress");
  if (!context.team.briefId || context.team.brief?.status !== "approved") throw new BadRequestException("An approved brief must be assigned before continuing");
  if (!context.team.registeredAt) throw new BadRequestException("Register your team before continuing");
  return context;
}
export function proposalSubmittedAt(proposal: Submission | null | undefined, team: Team): Date | null {
  return proposal && team.briefId && proposal.status !== SubmissionStatus.DRAFT && proposal.content.briefId === team.briefId
    ? proposal.submittedAt ?? proposalApprovedAt(proposal, team)
    : null;
}
export function proposalApprovedAt(proposal: Submission | null | undefined, team: Team): Date | null {
  return proposal && team.briefId && proposal.content.briefId === team.briefId &&
    [SubmissionStatus.APPROVED, SubmissionStatus.EVALUATED].includes(proposal.status)
    ? proposal.approvedAt ?? null
    : null;
}
export function warmupIsPassed(warmup: Submission | null | undefined, stage: Stage | null | undefined, team: Team): boolean {
  return !!stage && !!warmup?.feedback?.warmup?.passed && warmup.status === SubmissionStatus.EVALUATED && !!warmup.evaluatedAt &&
    warmupEvidenceIsCurrent(warmup, stage, team);
}
export function warmupEvidenceIsCurrent(warmup: Submission, stage: Stage, team: Team): boolean {
  const result = warmup.feedback?.warmup;
  return !!result && result.briefId === warmupAssignmentContext(team, warmup).briefId && warmupSubmissionMatchesTeam(warmup, team) && result.submissionVersion === warmup.version &&
    result.deploymentUrl === warmup.content.deploymentUrl && result.repositoryUrl === warmup.githubUrl && warmupConfigIsCurrent(result.configHash, stage);
}
export async function assertProposalReadyForWarmup(manager: EntityManager, team: Team) {
  const stage = await manager.findOne(Stage, { where: { cohortId: team.cohortId, workflowKey: "proposal", isActive: true } });
  const proposal = stage && await manager.findOne(Submission, { where: { teamId: team.id, stageId: stage.id } });
  if (!proposalSubmittedAt(proposal, team)) throw new ForbiddenException("Submit the proposal for your current brief before starting team warmup");
}
export async function assertProposalPassed(manager: EntityManager, team: Team) {
  const stage = await manager.findOne(Stage, { where: { cohortId: team.cohortId, workflowKey: "proposal", isActive: true } });
  if (!stage) return; // Historical cohorts without the fixed workflow retain their existing access.
  const proposal = await manager.findOne(Submission, { where: { teamId: team.id, stageId: stage.id } });
  if (proposalApprovedAt(proposal, team) && !await submissionDecisionReleased(manager, stage, team, proposal)) throw new ForbiddenException("Your proposal is awaiting result publication before building can start");
  const warmupStage = await manager.findOne(Stage, { where: { cohortId: team.cohortId, workflowKey: "warmup", isActive: true } });
  if (!warmupStage) {
    if (!proposalApprovedAt(proposal, team)) throw new ForbiddenException("ATF must approve the proposal for your current brief before building starts");
    return;
  }
  if (!proposalSubmittedAt(proposal, team)) throw new ForbiddenException("Submit the proposal for your current brief before building starts");
  if (!proposalApprovedAt(proposal, team)) throw new ForbiddenException("Your proposal is awaiting approval before building can start");
  const warmup = await manager.findOne(Submission, { where: { teamId: team.id, stageId: warmupStage.id } });
  if (!warmupIsPassed(warmup, warmupStage, team) || !await submissionDecisionReleased(manager, warmupStage, team, warmup)) throw new ForbiddenException("Complete Team warmup with a published passing assessment to unlock the Build phase");
}

export const warmupConfigIsCurrent = (hash: string, stage: Stage) => hash === warmupConfigHash(stage) || !!stage.requirements?.warmupAcceptedConfigHashes?.includes(hash);
export const warmupConfigHash = (stage: Stage) => createHash("sha256").update(JSON.stringify([stage.instructions, stage.requirements?.exerciseUrl, stage.evaluationPrompt, stage.evaluationCriteria])).digest("hex");
