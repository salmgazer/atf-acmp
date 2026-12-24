import { EntityManager } from "typeorm";
import { Team } from "../../database/entities/team.entity";
import { Stage, Submission, TeamStageTiming } from "../../database/entities/stage.entity";

export const BRIEF_CORRECTION_CONTACT = "samuel@africantechnologyforum.org";
export const BRIEF_CORRECTION_SENDER = "noreply@atfchallenge.org";
export interface BriefCorrectionMessage {
  firstName: string;
  email: string;
  teamName: string;
  previousBriefTitle: string;
  briefTitle: string | null;
  briefId: string | null;
  deadline: string | null;
  warmupPreserved: boolean;
}

export function correctionMessage(payload: BriefCorrectionMessage, root: string) {
  const actionUrl = payload.briefId ? `${root}/participant/briefs/${payload.briefId}` : `${root}/participant/submissions`;
  const title = payload.briefTitle ? `Your team's new brief: ${payload.briefTitle}` : "Your team's brief assignment is being reviewed";
  const deadline = payload.deadline ? new Date(payload.deadline).toISOString().replace('T', ' ').replace(/:\d\d\.\d{3}Z$/, ' UTC') : null;
  const paragraphs = [
    `Hi ${payload.firstName || "there"},`,
    `We are updating how team-created briefs are handled in the ATF Build platform. These briefs are now reserved for the team that created them. Your team, ${payload.teamName}, was previously assigned “${payload.previousBriefTitle}”, which was created by another team. That assignment has now been removed.`,
    payload.briefTitle
      ? `Your team has now been assigned the partner brief “${payload.briefTitle}”. Please review it and begin preparing a proposal for this new brief.`
      : "We have not yet found a suitable replacement partner brief for your team. ATF staff will review your team’s matching information and help arrange an appropriate brief. You do not need to submit a replacement proposal until a new brief is assigned.",
    payload.briefTitle
      ? `Your previous proposal has been archived and your proposal form has been reset. You have seven days from this replacement assignment to submit the new proposal${deadline ? `: your deadline is ${deadline}` : ""}.`
      : "Your previous proposal has been archived and your proposal form has been reset. Your fresh seven-day proposal window will start when your replacement brief is assigned.",
    payload.warmupPreserved
      ? "Your completed team warmup, its assessment and published results have been kept intact. You do not need to repeat the warmup."
      : "Any saved warmup work has been retained. Please follow your team’s programme roadmap for the next available step.",
    `If you need clarification, help with the new brief or additional time, please reply to this email or contact ${BRIEF_CORRECTION_CONTACT}. We appreciate your flexibility and are here to help your team continue.`,
    "Samuel\nAfrican Technology Forum",
  ];
  return { title, actionUrl, paragraphs, text: paragraphs.join("\n\n") + `\n\nOpen the Build platform: ${actionUrl}` };
}

/** Durable, disabled-by-default outbox. Explicit release happens only after correction verification. */
export async function enqueueBriefCorrectionNotices(manager: EntityManager, team: Team, previousBriefTitle: string, briefTitle: string | null, deadline: Date | null) {
  if (!team.briefCorrection) return;
  await manager.query(`INSERT INTO brief_correction_notices(team_id,participant_id,correction_id,phase,target_assignment_id,payload)
    SELECT t.id,p.id,$2::uuid,$3,t.brief_assignment_id,jsonb_build_object(
      'firstName',p.first_name,'email',p.email,'teamName',t.name,'previousBriefTitle',$4::text,
      'briefTitle',$5::text,'briefId',t.brief_id,'deadline',$6::text,'warmupPreserved',t.warmup_carryover IS NOT NULL)
    FROM teams t JOIN team_members m ON m.team_id=t.id AND m.status='confirmed' AND m.deleted_at IS NULL
    JOIN participants p ON p.id=m.participant_id AND p.deleted_at IS NULL AND NOT p.programme_opted_out
    WHERE t.id=$1 AND t.deleted_at IS NULL
    ON CONFLICT(correction_id,participant_id,phase) DO NOTHING`,
  [team.id, team.briefCorrection.id, briefTitle ? 'assigned' : 'awaiting_assignment', previousBriefTitle, briefTitle, deadline?.toISOString() || null]);
}

/** Applied to the initial replacement and to a previously unmatched team's later staff/automatic assignment. */
export async function finishBriefCorrectionAssignment(manager: EntityManager, teamId: string) {
  const team = await manager.findOne(Team, { where: { id: teamId }, relations: ["brief"] });
  const correction = team?.briefCorrection;
  if (!team?.briefId || !team.briefAssignmentId || !correction || correction.status !== "awaiting_assignment") return;
  if (team.brief?.source !== "partner" || team.brief.submittedByTeamId) throw new Error("A corrected team requires a partner brief");
  const now = new Date(), deadline = new Date(now.getTime() + correction.proposalDays * 86400000);
  team.briefCorrection = { ...correction, status: "assigned", replacementBriefId: team.briefId,
    replacementAssignmentId: team.briefAssignmentId, assignedAt: now.toISOString() };
  if (team.warmupCarryover) team.warmupCarryover = { ...team.warmupCarryover, targetBriefId: team.briefId, targetAssignmentId: team.briefAssignmentId };
  await manager.update(Team, team.id, { briefCorrection: team.briefCorrection, warmupCarryover: team.warmupCarryover || null });
  const proposal = await manager.findOneBy(Stage, { cohortId: team.cohortId, workflowKey: "proposal" });
  if (!proposal) throw new Error("Configure the proposal stage before replacing a corrected brief");
  const draft = await manager.findOneBy(Submission, { teamId: team.id, stageId: proposal.id });
  if (draft?.status === "draft" && !draft.content?.briefId) {
    draft.content = { ...draft.content, briefId: team.briefId };
    await manager.save(draft);
  }
  let clock = await manager.findOneBy(TeamStageTiming, { teamId: team.id, stageId: proposal.id, contextBriefId: team.briefId });
  clock ||= manager.create(TeamStageTiming, { teamId: team.id, stageId: proposal.id, contextBriefId: team.briefId });
  Object.assign(clock, { startedAt: now, dueAt: deadline, completedAt: null, correctionDueAt: deadline, allowanceDays: correction.proposalDays });
  await manager.save(clock);
  if (team.warmupCarryover) {
    for (const key of ['warmup', 'evaluation']) {
      const stage = await manager.findOneBy(Stage, { cohortId: team.cohortId, workflowKey: key as 'warmup' | 'evaluation' });
      const original = stage && await manager.findOneBy(TeamStageTiming, { teamId: team.id, stageId: stage.id, contextBriefId: correction.sourceBriefId });
      if (stage) {
        const copied = manager.create(TeamStageTiming, { teamId: team.id, stageId: stage.id, contextBriefId: team.briefId,
          startedAt: original?.startedAt || new Date(team.warmupCarryover.completedAt), dueAt: original?.dueAt || null,
          completedAt: new Date(team.warmupCarryover.completedAt), allowanceDays: original?.allowanceDays || null });
        const existing = await manager.findOneBy(TeamStageTiming, { teamId: team.id, stageId: stage.id, contextBriefId: team.briefId });
        if (existing) copied.id = existing.id;
        await manager.save(copied);
      }
    }
  }
  const previous = await manager.query("SELECT title FROM briefs WHERE id=$1", [correction.sourceBriefId]);
  await enqueueBriefCorrectionNotices(manager, team, previous[0]?.title || 'the previous team-created brief', team.brief!.title, deadline);
  // A later assignment should notify immediately if the verified first correction was already released.
  await manager.query(`UPDATE brief_correction_notices n SET enabled=true, notifications_enabled=true WHERE n.team_id=$1 AND n.correction_id=$2
    AND n.phase='assigned' AND EXISTS(SELECT 1 FROM brief_correction_notices earlier WHERE earlier.correction_id=n.correction_id AND earlier.phase='awaiting_assignment' AND earlier.enabled AND earlier.notifications_enabled)`, [team.id, correction.id]);
}
