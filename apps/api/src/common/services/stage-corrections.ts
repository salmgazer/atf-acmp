import { EntityManager } from "typeorm";
import { Stage, TeamStageTiming } from "@/database/entities/stage.entity";
import { Team } from "@/database/entities/team.entity";
import { Cohort } from "@/database/entities/cohort.entity";
import { AuditAction, AuditLog } from "@/database/entities/audit-log.entity";
import { resolveTeamStageTiming } from "./team-stage-timing";

export const CORRECTION_DAYS = 3;
export const stageBriefContext = (stage: Stage, team: Team) => ["proposal", "warmup", "evaluation", "build"].includes(stage.workflowKey || "") ? team.briefId : null;

/** Caller holds the team lock. Never reduce a previously granted deadline. */
export async function grantStageCorrection(manager: EntityManager, team: Team, stage: Stage, actorId?: string): Promise<void> {
  const cohort = team.cohort || await manager.findOneByOrFail(Cohort, { id: team.cohortId });
  const rolling = cohort.stageTimingMode === "rolling";
  if (rolling) await resolveTeamStageTiming(manager, team);
  const context = stageBriefContext(stage, team);
  const saved = (await manager.find(TeamStageTiming, { where: { teamId: team.id, stageId: stage.id } })).find(x => x.contextBriefId === context);
  const currentDeadline = rolling ? saved?.dueAt : stage.deadline;
  const previous = Math.max(currentDeadline?.getTime() || 0, saved?.correctionDueAt?.getTime() || 0);
  const before = previous ? new Date(previous) : null;
  const due = new Date(Math.max(Date.now(), previous) + CORRECTION_DAYS * 86400000);
  const timing = saved || manager.create(TeamStageTiming, { teamId: team.id, stageId: stage.id, contextBriefId: context, startedAt: null, dueAt: null, completedAt: null, allowanceDays: null });
  timing.correctionDueAt = due;
  if (rolling) timing.dueAt = due;
  await manager.save(timing);
  await manager.save(AuditLog, manager.create(AuditLog, { actorId, action: AuditAction.STATUS_CHANGE, entityType: "TeamStageTiming", entityId: timing.id,
    before: { deadline: before?.toISOString() || null }, after: { deadline: due.toISOString() }, description: "Extended the correction deadline by three days",
    metadata: { teamId: team.id, stageId: stage.id, days: CORRECTION_DAYS, source: "review_correction" } }));
}
