/* Audited, idempotent repair. Preview first; apply requires the exact previewed job IDs.
 * Does not enqueue work, contact providers, change deadlines, or publish decisions.
 * Run in the API's database environment:
 * node scripts/repair-unscored-warmup.cjs --cohort UUID
 * node scripts/repair-unscored-warmup.cjs --cohort UUID --apply --expected-jobs UUID,UUID
 */
const REPAIR = 'warmup-unscored-completion-2026-12-23';
const candidatesSql = `
SELECT j.id AS "jobId", e.id AS "evaluationId", s.id AS "submissionId", t.id AS "teamId",
  t.name AS "teamName", s.version, s.status AS "submissionStatus", s.feedback, s.rejection_reason AS "rejectionReason", s.score AS "submissionScore",
  j.status AS "jobStatus", j.progress, j.error, j.current_step AS "currentStep",
  s.feedback->'warmup'->>'summary' AS reason
FROM evaluations e
JOIN stages st ON st.id=e.stage_id AND st.deleted_at IS NULL AND st.workflow_key='warmup' AND st.is_active AND st.requires_ai_evaluation
JOIN teams t ON t.id=e.team_id AND t.deleted_at IS NULL AND t.status<>'disqualified'
JOIN cohorts c ON c.id=t.cohort_id AND c.deleted_at IS NULL AND c.status IN ('active','evaluation')
JOIN submissions s ON s.team_id=e.team_id AND s.stage_id=e.stage_id AND s.deleted_at IS NULL
JOIN LATERAL (SELECT x.* FROM evaluation_jobs x WHERE x.team_id=e.team_id AND x.stage_id=e.stage_id AND x.deleted_at IS NULL
  ORDER BY x.created_at DESC,x.id DESC LIMIT 1) j ON true
WHERE e.deleted_at IS NULL AND e.cohort_id=$1::uuid AND t.cohort_id=e.cohort_id AND st.cohort_id=e.cohort_id AND j.cohort_id=e.cohort_id
  AND j.status='completed' AND s.submitted_at IS NOT NULL AND s.approved_at IS NULL
  AND (s.status='pending_approval' OR (s.status='rejected' AND s.rejected_at IS NULL AND s.rejected_by IS NULL
    AND s.evaluated_by IS NULL AND (s.score IS NULL OR s.score=0) AND s.rejection_reason=s.feedback->'warmup'->>'summary'
    AND NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.entity_id=s.id::text AND a.action='rejection' AND a.actor_id IS NOT NULL)))
  AND e.ai_evaluated_at IS NULL AND e.human_evaluated_at IS NULL
  AND e.ai_overall_score IS NULL AND e.human_overall_score IS NULL AND e.final_score IS NULL
  AND COALESCE(e.ai_scores,'[]'::jsonb)='[]'::jsonb AND COALESCE(e.human_scores,'[]'::jsonb)='[]'::jsonb
  AND NOT e.is_published AND e.published_at IS NULL AND e.published_result IS NULL
  AND e.warmup_context->>'submissionId'=s.id::text AND e.warmup_context->>'submissionVersion'=s.version::text
  AND e.warmup_context->>'briefId'=t.brief_id::text AND s.content->>'briefId'=t.brief_id::text
  AND e.warmup_context->>'briefAssignmentId'=t.brief_assignment_id::text
  AND e.warmup_context->>'deploymentUrl'=s.content->>'deploymentUrl' AND e.warmup_context->>'repositoryUrl'=s.github_url
  AND (j.submission_context IS NULL OR (j.submission_context->>'submissionId'=s.id::text AND j.submission_context->>'submissionVersion'=s.version::text))
  AND s.feedback->'warmup'->>'passed'='false'
  AND s.feedback->'warmup'->>'summary' IN (
    'The deployment must serve a publicly accessible HTML web app (HTTP 200)',
    'Source was unavailable for automated scoring. The reviewer must inspect the repository directly.',
    'Too many deployment redirects', 'Use a public HTTPS deployment on port 443',
    'The deployment must resolve to public internet addresses')
ORDER BY t.id LIMIT 501`;

async function repairUnscoredWarmups(client, { cohortId, apply = false, expectedJobIds }) {
  if (!/^[a-f0-9-]{36}$/i.test(cohortId || '')) throw Error('An explicit cohort UUID is required');
  if (apply && (!Array.isArray(expectedJobIds) || expectedJobIds.length > 500)) throw Error('Apply requires the exact previewed job IDs');
  const query = async (sql, params) => { const result = await client.query(sql, params); return result.rows || result; };
  await query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
  try {
    await query("SET LOCAL lock_timeout='10s'");
    await query("SET LOCAL statement_timeout='60s'");
    let targets = await query(candidatesSql, [cohortId]);
    if (targets.length > 500) throw Error('More than 500 candidates; narrow the repair scope');
    if (apply) {
      const teamIds = targets.map(t => t.teamId).sort();
      await query('SELECT id FROM teams WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [teamIds]);
      for (const target of targets) {
        await query('SELECT id FROM evaluation_jobs WHERE id=$1 FOR UPDATE', [target.jobId]);
        await query('SELECT id FROM submissions WHERE id=$1 FOR UPDATE', [target.submissionId]);
        await query('SELECT id FROM evaluations WHERE id=$1 FOR UPDATE', [target.evaluationId]);
      }
      targets = await query(candidatesSql, [cohortId]);
      if (JSON.stringify(targets.map(t => t.jobId).sort()) !== JSON.stringify([...expectedJobIds].sort())) throw Error('Repair candidates changed; preview again before applying');
      for (const target of targets) {
        const error = `Warmup evidence could not be evaluated: ${target.reason}`;
        const changed = await query(`UPDATE evaluation_jobs SET status='failed',error=$2,current_step='evidence-unavailable',
          progress=CASE WHEN $3::text LIKE 'Source was unavailable%' THEN 40 ELSE 25 END,updated_at=now()
          WHERE id=$1 AND status='completed' RETURNING id,status,progress,error,current_step`, [target.jobId, error, target.reason]);
        if (changed.length !== 1) throw Error('Job changed during repair');
        const feedback = structuredClone(target.feedback);
        feedback.warmup.awaitingPublication = false;
        feedback.warmup.awaitingLiveReview = false;
        await query(`UPDATE submissions SET status='submitted',feedback=$2::jsonb,rejection_reason=NULL,score=NULL,updated_at=now()
          WHERE id=$1 AND status IN ('pending_approval','rejected')`, [target.submissionId, JSON.stringify(feedback)]);
        await query(`INSERT INTO audit_logs(action,entity_type,entity_id,entity_name,description,"before","after",metadata)
          VALUES ('status_change','EvaluationJob',$1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb)`, [target.jobId, target.teamName,
          'Corrected a warmup job incorrectly completed without assessment scores; no evaluation was published or queued.',
          JSON.stringify({ job: { status: target.jobStatus, progress: target.progress, error: target.error, currentStep: target.currentStep }, submission: { id: target.submissionId, status: target.submissionStatus, feedback: target.feedback, rejectionReason: target.rejectionReason, score: target.submissionScore } }),
          JSON.stringify({ job: changed[0], submission: { id: target.submissionId, status: 'submitted', feedback, rejectionReason: null, score: null } }),
          JSON.stringify({ repair: REPAIR, evaluationId: target.evaluationId, submissionVersion: target.version, scoresPreserved: true, queueActivated: false })]);
        await query("INSERT INTO evaluation_activity(job_id,kind,message) VALUES ($1,'evidence_unavailable',$2)", [target.jobId, error]);
      }
    }
    await query(apply ? 'COMMIT' : 'ROLLBACK');
    return { repair: REPAIR, committed: apply, changed: apply ? targets.length : 0,
      targets: targets.map(({ feedback, ...target }) => target) };
  } catch (error) { await query('ROLLBACK'); throw error; }
}

module.exports = { repairUnscoredWarmups, REPAIR };
if (require.main === module) {
  (async () => {
    const args = process.argv.slice(2), value = key => args[args.indexOf(key) + 1];
    const client = new (require('pg').Client)({ host: process.env.DATABASE_HOST, port: Number(process.env.DATABASE_PORT || 5432),
      user: process.env.DATABASE_USER, password: process.env.DATABASE_PASSWORD, database: process.env.DATABASE_NAME,
      ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false });
    await client.connect();
    try { console.log(JSON.stringify(await repairUnscoredWarmups(client, { cohortId: value('--cohort'), apply: args.includes('--apply'),
      expectedJobIds: args.includes('--expected-jobs') ? value('--expected-jobs').split(',').filter(Boolean) : undefined }))); }
    finally { await client.end(); }
  })().catch(error => { console.error(error.message); process.exitCode = 1; });
}
