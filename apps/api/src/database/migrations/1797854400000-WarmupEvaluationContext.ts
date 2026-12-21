import { MigrationInterface, QueryRunner } from "typeorm";

/** Snapshot the submission behind an assessment; never infer it after a revision. */
export class WarmupEvaluationContext1797854400000 implements MigrationInterface {
  name = "WarmupEvaluationContext1797854400000";
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE evaluations ADD COLUMN warmup_context jsonb`);
    await runner.query(`UPDATE evaluations e SET warmup_context = jsonb_build_object(
      'submissionId',s.id,'submissionVersion',s.version,'briefId',t.brief_id,'briefAssignmentId',t.brief_assignment_id,
      'configHash',s.feedback->'warmup'->>'configHash',
      'deploymentUrl',s.content->>'deploymentUrl','repositoryUrl',s.github_url)
      FROM submissions s JOIN teams t ON t.id=s.team_id JOIN stages st ON st.id=s.stage_id
      WHERE e.team_id=s.team_id AND e.stage_id=s.stage_id AND st.workflow_key='warmup' AND e.warmup_context IS NULL
        AND e.cohort_id=t.cohort_id AND st.cohort_id=t.cohort_id
        AND e.deleted_at IS NULL AND s.deleted_at IS NULL AND t.deleted_at IS NULL
        AND s.status <> 'draft' AND s.submitted_at IS NOT NULL AND e.ai_evaluated_at >= s.submitted_at
        AND (t.problem_chosen_at IS NULL OR e.ai_evaluated_at >= t.problem_chosen_at)
        AND s.content->>'briefId'=t.brief_id::text
        AND s.feedback->'warmup'->>'briefId'=t.brief_id::text
        AND s.feedback->'warmup'->>'submissionVersion'=s.version::text
        AND s.feedback->'warmup'->>'deploymentUrl'=s.content->>'deploymentUrl'
        AND s.feedback->'warmup'->>'repositoryUrl'=s.github_url
        AND s.feedback->'warmup'->>'configHash' IS NOT NULL
        AND s.feedback->'warmup'->>'checkedAt' IS NOT NULL
        AND s.feedback->'warmup'->>'checkedAt' <= to_char(e.ai_evaluated_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        AND CASE WHEN jsonb_typeof(s.feedback->'warmup'->'qualityScore')='number'
          THEN (s.feedback->'warmup'->>'qualityScore')::numeric END = e.ai_overall_score`);
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE evaluations DROP COLUMN warmup_context`);
  }
}
