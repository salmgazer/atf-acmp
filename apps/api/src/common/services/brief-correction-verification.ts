import { DataSource, EntityManager, In } from "typeorm";
import { createHash } from "crypto";
import { Team } from "../../database/entities/team.entity";
import { Brief } from "../../database/entities/brief.entity";
import { Stage, Submission, SubmissionStatus, TeamStageTiming } from "../../database/entities/stage.entity";
import { Evaluation } from "../../database/entities/evaluation.entity";
import { AuditLog, AuditAction } from "../../database/entities/audit-log.entity";
import { Role, User } from "../../database/entities/user.entity";
import { PRIVATE_BRIEF_REPAIR } from "./team-brief-correction";

async function verify(manager: EntityManager, batchId: string, actorId: string) {
  const actor = await manager.findOneBy(User, { id: actorId, isActive: true });
  if (!actor || ![Role.SUPER_ADMIN, Role.PROGRAM_MANAGER].includes(actor.role)) throw new Error("An active super admin or programme manager is required");
  const audit = await manager.findOneByOrFail(AuditLog, { entityType: "BriefCorrectionBatch", entityId: batchId });
  if (audit.metadata?.repairKey !== PRIVATE_BRIEF_REPAIR || !audit.after?.rows?.length) throw new Error("A committed correction manifest is required");
  const manifest = audit.after;
  const submissions = manifest.warmupSubmissionIds.length ? await manager.find(Submission, { where: { id: In(manifest.warmupSubmissionIds) }, order: { id: "ASC" } }) : [];
  const evaluations = manifest.warmupEvaluationIds.length ? await manager.find(Evaluation, { where: { id: In(manifest.warmupEvaluationIds) }, order: { id: "ASC" } }) : [];
  const hash = createHash("sha256").update(JSON.stringify([submissions, evaluations])).digest("hex");
  if (hash !== manifest.warmupHash) throw new Error("Warmup records differ from the pre-correction snapshot; investigate before releasing notices");
  for (const row of manifest.rows) {
    const team = await manager.findOneByOrFail(Team, { id: row.teamId });
    if (team.briefId !== row.briefId || team.briefAssignmentId !== row.assignmentId || team.briefCorrection?.id !== row.correctionId) throw new Error("An assignment changed after correction; review a fresh notification plan");
    const proposal = await manager.findOneByOrFail(Submission, { id: row.proposalId });
    if (proposal.version !== row.proposalVersion || proposal.status !== SubmissionStatus.DRAFT || proposal.submittedAt || Object.keys(proposal.content || {}).some(k => k !== "briefId")) throw new Error("The proposal changed after correction; review it before releasing notices");
    if (row.briefId) {
      const brief = await manager.findOneByOrFail(Brief, { id: row.briefId });
      if (brief.source !== "partner" || brief.submittedByTeamId) throw new Error("A replacement is not a partner brief");
      const stage = await manager.findOneByOrFail(Stage, { cohortId: team.cohortId, workflowKey: "proposal" });
      const timing = await manager.findOneByOrFail(TeamStageTiming, { teamId: team.id, stageId: stage.id, contextBriefId: brief.id });
      if (!timing.startedAt || !timing.dueAt || timing.dueAt.getTime() - timing.startedAt.getTime() !== 7 * 86400000 || timing.dueAt.toISOString() !== row.dueAt) throw new Error("The fresh seven-day proposal window was not preserved");
    }
  }
  const remaining = await manager.query(`SELECT count(*)::int AS count FROM teams t JOIN briefs b ON b.id=t.brief_id
    WHERE t.cohort_id=$1 AND t.deleted_at IS NULL AND b.source='team' AND b.submitted_by_team_id IS DISTINCT FROM t.id`, [manifest.cohortId]);
  if (remaining[0].count) throw new Error("Cross-team brief assignments remain; investigate before releasing notices");
  const counts = await manager.query(`SELECT phase,status,enabled,count(*)::int AS count FROM brief_correction_notices
    WHERE correction_id=ANY($1::uuid[]) GROUP BY phase,status,enabled ORDER BY phase,status,enabled`, [manifest.rows.map((r: any) => r.correctionId)]);
  return { batchId, verified: true, affected: manifest.rows.length, warmupRecordsUnchanged: true, counts, correctionIds: manifest.rows.map((r: any) => r.correctionId) };
}

/** This read-only check must pass after the apply transaction has committed. */
export async function verifyBriefCorrection(db: DataSource, batchId: string, actorId: string) {
  return db.transaction("REPEATABLE READ", async manager => {
    await manager.query("SET TRANSACTION READ ONLY");
    return verify(manager, batchId, actorId);
  });
}

/** Explicit final step. Database correction never enables delivery on its own. */
export async function releaseBriefCorrectionNotices(db: DataSource, batchId: string, actorId: string) {
  return db.transaction("REPEATABLE READ", async manager => {
    await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`brief-correction-release:${batchId}`]);
    const checked = await verify(manager, batchId, actorId);
    const update = await manager.query(`UPDATE brief_correction_notices SET enabled=true
      WHERE correction_id=ANY($1::uuid[]) AND NOT enabled AND status='pending' RETURNING id`, [checked.correctionIds]);
    const enabled = Array.isArray(update[0]) ? update[0] : update;
    await manager.save(AuditLog, manager.create(AuditLog, { actorId, action: AuditAction.BULK_ACTION, entityType: "BriefCorrectionDelivery", entityId: batchId,
      description: "Enabled personalized emails after committed correction verification; in-app notices remain disabled", metadata: { repairKey: PRIVATE_BRIEF_REPAIR, enabled: enabled.length } }));
    return { ...checked, newlyEnabled: enabled.length };
  });
}

/** The separate final communication phase begins only after every active email was delivered. */
export async function releaseBriefCorrectionInApp(db: DataSource, batchId: string, actorId: string) {
  return db.transaction(async manager => {
    await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`brief-correction-release:${batchId}`]);
    const actor = await manager.findOneBy(User, {id: actorId, isActive: true});
    if (!actor || ![Role.SUPER_ADMIN, Role.PROGRAM_MANAGER].includes(actor.role)) throw new Error("An active manager is required");
    const batch = await manager.findOneByOrFail(AuditLog, {entityType: "BriefCorrectionBatch", entityId: batchId});
    if (batch.metadata?.repairKey !== PRIVATE_BRIEF_REPAIR || !batch.after?.rows?.length) throw new Error("A committed correction manifest is required");
    const ids = batch.after.rows.map((row: any) => row.correctionId);
    const [pending] = await manager.query("SELECT count(*)::int AS count FROM brief_correction_notices WHERE correction_id=ANY($1::uuid[]) AND status<>'cancelled' AND (NOT enabled OR email_sent_at IS NULL)", [ids]);
    if (pending.count) throw new Error("Complete email delivery before releasing in-app notices");
    const update = await manager.query("UPDATE brief_correction_notices SET notifications_enabled=true,due_at=now() WHERE correction_id=ANY($1::uuid[]) AND enabled AND NOT notifications_enabled AND status='pending' RETURNING id", [ids]);
    const rows = Array.isArray(update[0]) ? update[0] : update;
    await manager.save(AuditLog, manager.create(AuditLog, {actorId, action: AuditAction.BULK_ACTION, entityType: "BriefCorrectionInApp", entityId: batchId,
      description: "Enabled in-app notices after personalized email delivery completed", metadata: {repairKey: PRIVATE_BRIEF_REPAIR, enabled: rows.length}}));
    return {batchId, newlyEnabled: rows.length};
  });
}
