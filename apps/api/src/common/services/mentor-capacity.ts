import type { EntityManager } from 'typeorm';

/** Claims and staff assignments consume the same capacity; one team consumes one place. */
export function mentorConnectedTeamCount(mentor: {
  claims?: Array<{ teamId: string; status: string; deletedAt?: Date | null }>;
  assignments?: Array<{ teamId: string; isActive: boolean; deletedAt?: Date | null }>;
}): number {
  return new Set([
    ...(mentor.claims || []).filter(c => c.status === 'active' && !c.deletedAt).map(c => c.teamId),
    ...(mentor.assignments || []).filter(a => a.isActive && !a.deletedAt).map(a => a.teamId),
  ]).size;
}

export async function mentorConnectionCounts(manager: EntityManager, mentorIds: string[], excludeTeamId: string | null = null): Promise<Map<string, number>> {
  if (!mentorIds.length) return new Map();
  const rows: Array<{ id: string; used: string | number }> = await manager.query(
    'SELECT id, acmp_mentor_connected_team_count(id, $2::uuid) AS used FROM mentors WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL',
    [mentorIds, excludeTeamId],
  );
  return new Map(rows.map(row => [row.id, Number(row.used)]));
}
