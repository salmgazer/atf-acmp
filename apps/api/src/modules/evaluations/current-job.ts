/** A retry preserves its predecessors; only the latest attempt represents current work. */
export const CURRENT_EVALUATION_JOB = `NOT EXISTS (
  SELECT 1 FROM evaluation_jobs newer
  WHERE newer.team_id = job.team_id AND newer.stage_id = job.stage_id AND newer.deleted_at IS NULL
    AND (newer.created_at > job.created_at OR (newer.created_at = job.created_at AND newer.id > job.id))
)`;
