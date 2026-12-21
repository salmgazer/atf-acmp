import { submissionDecisionReleased } from "./evaluation-publication";
import { ForbiddenException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { Team } from "@/database/entities/team.entity";
import { Stage, Submission, SubmissionStatus } from "@/database/entities/stage.entity";

export interface MentorAccess { unlocked: boolean; reason?: string; stageName?: string }

/** Mentor access requires approval of the current brief's proposal. */
export async function mentorAccessForTeam(manager: EntityManager, teamId: string, cohortId?: string): Promise<MentorAccess> {
  const locked = (reason: string, stageName = "Submit a proposal"): MentorAccess => ({ unlocked: false, reason, stageName });
  const team = await manager.findOne(Team, { where: { id: teamId, ...(cohortId ? { cohortId } : {}) }, relations: ["brief", "cohort"] });
  if (!team || team.status === "disqualified" || !team.cohort || ["draft", "archived"].includes(team.cohort.status)) return locked("Your team is not currently eligible to access mentors.");
  const stage = await manager.findOneBy(Stage, { cohortId: team.cohortId, workflowKey: "proposal", isActive: true });
  if (!stage) return locked("ATF must configure an active Submit a proposal stage before mentor access can open.");
  const reviewer = "ATF";
  if (!team.registeredAt || !team.briefId || team.brief?.status !== "approved") return locked("Register your team, choose an approved problem, and get your proposal approved to access mentors.", stage.name);
  const proposal = await manager.findOneBy(Submission, { teamId: team.id, stageId: stage.id });
  if (!proposal || !proposal.submittedAt || proposal.status === SubmissionStatus.DRAFT || proposal.content.briefId !== team.briefId) return locked(`Submit the proposal for your current brief and obtain ${reviewer} approval to access mentors.`, stage.name);
  if (!await submissionDecisionReleased(manager, stage, team, proposal)) return locked("Your proposal is awaiting result publication. Mentors become available once approval is published.", stage.name);
  if (proposal.status === SubmissionStatus.REJECTED) return locked(`ATF requested changes to your proposal. Resubmit it and obtain approval to access mentors.`, stage.name);
  if (!proposal.approvedAt || ![SubmissionStatus.APPROVED, SubmissionStatus.EVALUATED].includes(proposal.status)) return locked(`Your proposal is awaiting ${reviewer} approval. Mentors become available once it is approved.`, stage.name);
  return { unlocked: true, stageName: stage.name };
}

export async function assertMentorAccess(manager: EntityManager, teamId: string, cohortId?: string): Promise<void> {
  const access = await mentorAccessForTeam(manager, teamId, cohortId);
  if (!access.unlocked) throw new ForbiddenException(access.reason);
}
