import { MigrationInterface, QueryRunner } from "typeorm";
import { evaluationRubric, finalEvaluationScore } from "../../common/services/evaluation-scoring";

export class HumanCriterionOverrides1797508800000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE evaluations ADD COLUMN scoring_rubric jsonb`);
    // Preserve the original totals for an audit of this scoring-policy change.
    await q.query(`CREATE TABLE evaluation_score_policy_history AS
      SELECT id AS evaluation_id, final_score, human_overall_score, ai_weight, now() AS recorded_at
      FROM evaluations WHERE jsonb_array_length(COALESCE(human_scores, '[]'::jsonb)) > 0`);
    const rows = await q.query(`SELECT e.id, e.ai_scores AS "aiScores", e.human_scores AS "humanScores",
      e.ai_overall_score AS "aiOverallScore", e.human_overall_score AS "humanOverallScore",
      s.workflow_key AS "workflowKey", s.evaluation_criteria AS "evaluationCriteria"
      FROM evaluations e JOIN stages s ON s.id = e.stage_id WHERE s.workflow_key IS DISTINCT FROM 'proposal'`);
    for (const row of rows) {
      const evaluation = { ...row, stage: { workflowKey: row.workflowKey, evaluationCriteria: row.evaluationCriteria } };
      let rubric, score;
      try { rubric = evaluationRubric(evaluation); score = finalEvaluationScore({ ...evaluation, scoringRubric: rubric }); }
      catch {
        // Unknown historical rubrics retain their totals and source evidence.
        // The editor asks for re-evaluation instead of inventing new weights.
        continue;
      }
      await q.query(`UPDATE evaluations SET scoring_rubric=$2::jsonb, final_score=$3::numeric,
        human_overall_score=CASE WHEN jsonb_array_length(COALESCE(human_scores,'[]'::jsonb))>0 THEN $3::numeric ELSE NULL END WHERE id=$1`,
        [row.id, JSON.stringify(rubric), score]);
    }
  }
  async down(): Promise<void> { throw new Error("Evaluation rubric snapshots and scoring-policy audit history must be preserved"); }
}
