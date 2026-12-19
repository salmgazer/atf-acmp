import { MigrationInterface, QueryRunner } from "typeorm";

/** Repair only current AI passes returned exclusively for learning/certification. */
export class SeparateProposalCertification1797688800000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    // Serialize with roster edits, brief changes, proposal revisions and AI commits.
    await q.query(`SELECT t.id FROM teams t WHERE t.deleted_at IS NULL AND EXISTS (
      SELECT 1 FROM submissions s JOIN stages p ON p.id=s.stage_id
      WHERE s.team_id=t.id AND s.deleted_at IS NULL AND s.status='rejected'
        AND p.workflow_key='proposal' AND s.feedback->>'proposalDecisionSource'='ai'
    ) ORDER BY t.id FOR UPDATE`);
    const certificateReasons = [
      "Complete all 40 lessons and hold the learning certificate before starting",
      "The learning certificate must have been issued by the certification deadline and cannot be dated in the future",
      "Record the learning certificate date to confirm it was held by the certification deadline",
      "Staff must select a learning-certification deadline stage for this cohort",
    ];
    const ids = ["problem", "solution", "feasibility", "responsible_ai", "impact", "capacity"];
    const rows = await q.query(`SELECT s.id, s.status, s.rejection_reason, s.rejected_at, s.approved_at,
        s.score, s.version, s.team_id, s.stage_id, e.id AS evaluation_id, e.proposal_context
      FROM submissions s JOIN stages p ON p.id=s.stage_id AND p.deleted_at IS NULL
      JOIN teams t ON t.id=s.team_id AND t.deleted_at IS NULL
      JOIN cohorts c ON c.id=t.cohort_id AND c.deleted_at IS NULL
      JOIN briefs b ON b.id=t.brief_id AND b.deleted_at IS NULL AND b.status='approved' AND b.cohort_id=t.cohort_id
      JOIN evaluations e ON e.team_id=t.id AND e.stage_id=p.id AND e.deleted_at IS NULL
      JOIN LATERAL (SELECT j.* FROM evaluation_jobs j WHERE j.team_id=t.id AND j.stage_id=p.id AND j.deleted_at IS NULL
        ORDER BY j.created_at DESC,j.id DESC LIMIT 1) latest ON latest.status='completed' AND latest.proposal_context=e.proposal_context
      WHERE s.deleted_at IS NULL AND s.status='rejected' AND s.approved_at IS NULL
        AND s.rejected_by IS NULL AND s.evaluated_by IS NULL AND s.feedback->>'proposalDecisionSource'='ai'
        AND p.workflow_key='proposal' AND p.is_active=true AND p.requires_ai_evaluation=true
        AND p.requirements->>'proposalAiAutoApproval'='true' AND p.cohort_id=t.cohort_id
        AND c.status IN ('active','evaluation') AND t.status<>'disqualified' AND t.registered_at IS NOT NULL
        AND s.submitted_at IS NOT NULL AND s.content->>'briefId'=t.brief_id::text
        AND e.proposal_context->>'submissionId'=s.id::text AND e.proposal_context->>'submissionVersion'=s.version::text
        AND e.proposal_context->>'briefId'=t.brief_id::text AND e.proposal_context->>'briefAssignmentId'=t.brief_assignment_id::text
        AND e.proposal_context->>'rubricVersion'='1' AND e.ai_evaluated_at IS NOT NULL
        AND e.human_evaluated_at IS NULL AND (e.human_scores IS NULL OR e.human_scores='[]'::jsonb)
        AND COALESCE(trim(s.rejection_reason),'')<>'' AND NOT EXISTS (
          SELECT 1 FROM unnest(string_to_array(s.rejection_reason,chr(10))) reason
          WHERE trim(reason)<>'' AND NOT (trim(reason)=ANY($1::text[])))
        AND jsonb_array_length(CASE WHEN jsonb_typeof(e.ai_scores)='array' THEN e.ai_scores ELSE '[]'::jsonb END)=6
        AND NOT EXISTS (SELECT 1 FROM unnest($2::text[]) criterion WHERE NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(e.ai_scores)='array' THEN e.ai_scores ELSE '[]'::jsonb END) v
          WHERE v->>'criterionId'=criterion AND v->'maxScore'='5'::jsonb
            AND CASE WHEN jsonb_typeof(v->'score')='number' THEN (v->>'score')::numeric BETWEEN 3 AND 5 ELSE false END))
      ORDER BY s.id FOR UPDATE OF s,e`, [certificateReasons, ids]);
    for (const row of rows) {
      const [saved] = await q.query(`UPDATE submissions SET status='approved', approved_at=statement_timestamp(), approved_by=NULL,
          approval_notes='Approved from the existing AI assessment; certification is enforced at the final build stage.',
          rejected_at=NULL, rejected_by=NULL, rejection_reason=NULL, updated_at=statement_timestamp()
        WHERE id=$1 AND status='rejected' AND version=$2 RETURNING approved_at`, [row.id, row.version]);
      if (!saved) throw new Error("Proposal changed during certification repair");
      await q.query(`INSERT INTO audit_logs(action,entity_type,entity_id,description,before,after,metadata)
        VALUES ('approval','Submission',$1,'Corrected an AI-passing proposal blocked only by certification',$2::jsonb,$3::jsonb,$4::jsonb)`, [row.id,
        JSON.stringify({ status: row.status, approvedAt: row.approved_at, rejectedAt: row.rejected_at, rejectionReason: row.rejection_reason }),
        JSON.stringify({ status: "approved", approvedAt: saved.approved_at, rejectionReason: null, score: row.score }),
        JSON.stringify({ source: "proposal_certification_repair", teamId: row.team_id, stageId: row.stage_id,
          evaluationId: row.evaluation_id, submissionVersion: row.version, proposalContext: row.proposal_context, certificationStillRequiredForBuild: true }),
      ]);
    }
  }

  async down(): Promise<void> {
    throw new Error("Approved proposals and their decision audit must be preserved");
  }
}
