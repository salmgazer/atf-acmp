import { EntityManager } from "typeorm";

// Keep PostgreSQL microseconds: JavaScript Date truncation must not change the event key.
const assignmentKey = `to_char(COALESCE(t.problem_chosen_at,t.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.US')`;

/** Current confirmed recipients of partner-origin assignments, independently of builder status. */
export const BRIEF_ASSIGNMENT_RECIPIENTS_SQL = `SELECT t.id AS team_id,t.name AS team_name,b.id AS brief_id,b.title AS brief_title,
  p.id AS participant_id,${assignmentKey} AS assignment_key
  FROM teams t
  JOIN cohorts c ON c.id=t.cohort_id AND c.deleted_at IS NULL AND c.status NOT IN ('draft','archived')
  JOIN briefs b ON b.id=t.brief_id AND b.cohort_id=t.cohort_id AND b.deleted_at IS NULL
    AND b.status='approved' AND b.source='partner' AND b.submitted_by_team_id IS NULL
  JOIN team_members tm ON tm.team_id=t.id AND tm.status='confirmed' AND tm.deleted_at IS NULL
  JOIN participants p ON p.id=tm.participant_id AND p.cohort_id=t.cohort_id AND p.deleted_at IS NULL
    AND p.status<>'inactive' AND NOT p.programme_opted_out
  WHERE t.deleted_at IS NULL AND t.status IN ('forming','active') AND t.brief_preference<>'own'
    AND NOT (t.brief_correction IS NOT NULL AND t.brief_correction->>'replacementAssignmentId'=t.brief_assignment_id::text)
    AND ($1::uuid IS NULL OR t.cohort_id=$1) AND ($2::uuid[] IS NULL OR t.id=ANY($2))`;

/** Called through the assigning service's transaction-bound manager. */
export async function enqueueBriefAssignmentNotices(manager: EntityManager, teamIds: string[], cohortId: string | null = null, participantIds: string[] | null = null): Promise<number> {
  if (!teamIds.length || !manager?.query) return 0;
  const rows = await manager.query(`INSERT INTO brief_assignment_notices(team_id,brief_id,participant_id,assignment_key)
    SELECT team_id,brief_id,participant_id,assignment_key FROM (${BRIEF_ASSIGNMENT_RECIPIENTS_SQL}) recipients
    WHERE ($3::uuid[] IS NULL OR participant_id=ANY($3))
    ON CONFLICT(team_id,brief_id,participant_id,assignment_key) DO NOTHING RETURNING id`, [cohortId, teamIds, participantIds]);
  return rows.length;
}
