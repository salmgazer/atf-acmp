/* Run in the deployed API container, after both releases are verified.
 * Preview: --cohort UUID --actor UUID
 * Apply:   --cohort UUID --actor UUID --apply --snapshot EXACT_PREVIEW_HASH
 * Verify:  --actor UUID --verify --batch UUID
 * Release: --actor UUID --release --batch UUID
 * In-app:  --actor UUID --release-in-app --batch UUID (after email delivery)
 * Status:  --actor UUID --status --batch UUID (read-only delivery counts)
 * No email or notification delivery is enabled by preview or apply.
 */
require('reflect-metadata');
const path = require('path');
const root = process.env.ACMP_RUNTIME_ROOT || '/app/dist/apps/api/src';
const { DataSource } = require('typeorm');
const { dataSourceOptions } = require(path.join(root, 'database/data-source.js'));
const { correctCrossTeamBriefs } = require(path.join(root, 'common/services/team-brief-correction.js'));
const { verifyBriefCorrection, releaseBriefCorrectionNotices, releaseBriefCorrectionInApp } = require(path.join(root, 'common/services/brief-correction-verification.js'));
async function main() {
  const args = process.argv.slice(2);
  const value = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  const actorId = value('--actor'), cohortId = value('--cohort'), batchId = value('--batch');
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
  if (!uuid.test(actorId || '')) throw Error('An explicit staff actor UUID is required');
  const modes = ['--apply', '--verify', '--release', '--release-in-app', '--status'].filter(x => args.includes(x));
  if (modes.length > 1) throw Error('Run preview, apply, verify and release as separate operations');
  const batchMode = args.includes('--verify') || args.includes('--release') || args.includes('--release-in-app') || args.includes('--status');
  if (!uuid.test((batchMode ? batchId : cohortId) || '')) throw Error('An explicit cohort or batch UUID is required');
  const db = await new DataSource({ ...dataSourceOptions, synchronize: false, migrationsRun: false, logging: false,
    extra: { max: 2, statement_timeout: 120000 } }).initialize();
  try {
    const result = args.includes('--status') ? await db.transaction(async manager => {
      await manager.query('SET TRANSACTION READ ONLY');
      const [batch] = await manager.query(`SELECT a."after" FROM audit_logs a JOIN users u ON u.id=$2 AND u.is_active AND u.deleted_at IS NULL AND u.role IN ('super_admin','program_manager')
        WHERE a.entity_type='BriefCorrectionBatch' AND a.entity_id=$1 AND a.metadata->>'repairKey'='private-team-briefs-2026-12-24'`, [batchId, actorId]);
      if (!batch) throw Error('A valid correction batch and staff identity are required');
      const ids = batch.after.rows.map(row => row.correctionId);
      const counts = await manager.query(`SELECT count(*)::int AS total,count(*) FILTER(WHERE email_sent_at IS NOT NULL)::int AS "emailsSent",
        count(*) FILTER(WHERE notification_sent_at IS NOT NULL)::int AS "notificationsSent",count(*) FILTER(WHERE status='cancelled')::int AS cancelled,
        count(*) FILTER(WHERE last_error IS NOT NULL AND status<>'cancelled')::int AS "deliveryErrors"
        FROM brief_correction_notices WHERE correction_id=ANY($1::uuid[])`, [ids]);
      const errors = await manager.query(`SELECT team_id AS "teamId",status,last_error AS error,count(*)::int AS count
        FROM brief_correction_notices WHERE correction_id=ANY($1::uuid[]) AND last_error IS NOT NULL GROUP BY team_id,status,last_error`, [ids]);
      return {batchId, ...counts[0], errors};
    }) : args.includes('--release-in-app') ? await releaseBriefCorrectionInApp(db, batchId, actorId) : args.includes('--release') ? await releaseBriefCorrectionNotices(db, batchId, actorId)
      : args.includes('--verify') ? await verifyBriefCorrection(db, batchId, actorId)
      : await correctCrossTeamBriefs(db, { cohortId, actorId, apply: args.includes('--apply'), expectedSnapshot: value('--snapshot') });
    const { results, ...summary } = result;
    console.log('BRIEF_CORRECTION_RESULT ' + JSON.stringify(summary));
    for (const row of results || []) console.log('BRIEF_CORRECTION_ROW ' + JSON.stringify(row));
  } finally { await db.destroy(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
