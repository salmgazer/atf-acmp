import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { Team, TeamStatus } from "@/database/entities/team.entity";
import { Submission } from "@/database/entities/stage.entity";

export async function rejectedBriefsForTeams(manager: EntityManager, teamIds: string[]): Promise<Map<string, string[]>> {
  if (!teamIds.length) return new Map();
  const rows: Array<{ team_id: string; brief_id: string }> = await manager.query(
    "SELECT team_id,brief_id FROM team_brief_rejections WHERE team_id=ANY($1::uuid[]) ORDER BY brief_id", [teamIds]);
  const result = new Map<string, string[]>();
  for (const row of rows) result.set(row.team_id, [...(result.get(row.team_id) || []), row.brief_id]);
  return result;
}

export async function assertBriefNotRejected(manager: EntityManager, teamId: string, briefId: string) {
  if ((await rejectedBriefsForTeams(manager, [teamId])).get(teamId)?.includes(briefId)) {
    throw new BadRequestException("This team has rejected that brief. Choose a different brief.");
  }
}

export async function briefRejectionIssue(manager: EntityManager, team: Team): Promise<string | null> {
  if (!team.briefId || !team.brief) return "Your team does not have an assigned brief.";
  if (team.briefPreference === "own" || team.brief.submittedByTeamId === team.id) return "Your team's own brief cannot be rejected here. Contact ATF if it needs to be replaced.";
  if (team.cohort?.status !== "active") return "Brief rejection requires an active cohort.";
  if (team.status !== TeamStatus.FORMING || team.challengeStartedAt) return "Contact ATF to change your brief after the challenge has started.";
  const submitted = await manager.getRepository(Submission).createQueryBuilder("submission")
    .where("submission.team_id=:teamId", { teamId: team.id })
    .andWhere("submission.content->>'briefId'=:briefId", { briefId: team.briefId })
    .andWhere("submission.submitted_at IS NOT NULL").getExists();
  if (submitted) return "Your team has already submitted work for this brief. Contact ATF to arrange a change.";
  return null;
}
