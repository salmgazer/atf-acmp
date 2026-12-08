import { EntityManager } from "typeorm";
import { PARTICIPANT_UNDERTAKING_VERSION, PARTICIPANT_UNDERTAKING_SHA256, PARTICIPANT_UNDERTAKING_PDF, ParticipantBriefUndertakingStatus } from "@acmp/shared";

/** Read-only: GETs and support views must never manufacture an acceptance. */
export async function participantBriefUndertaking(manager: EntityManager, participantId: string): Promise<ParticipantBriefUndertakingStatus> {
  const [row] = await manager.query(`SELECT t.id AS team_id,t.name AS team_name,t.brief_id,t.brief_assignment_id,b.title AS brief_title,a.accepted_at
    FROM team_members m JOIN teams t ON t.id=m.team_id AND t.deleted_at IS NULL
    JOIN briefs b ON b.id=t.brief_id AND b.deleted_at IS NULL
    LEFT JOIN brief_undertaking_acceptances a ON a.participant_id=m.participant_id AND a.assignment_id=t.brief_assignment_id AND a.document_version=$2 AND a.document_sha256=$3
    WHERE m.participant_id=$1 AND m.status='confirmed' AND m.deleted_at IS NULL`, [participantId, PARTICIPANT_UNDERTAKING_VERSION, PARTICIPANT_UNDERTAKING_SHA256]);
  return { required: !!row && !row.accepted_at, documentVersion: PARTICIPANT_UNDERTAKING_VERSION, documentSha256: PARTICIPANT_UNDERTAKING_SHA256, pdfPath: PARTICIPANT_UNDERTAKING_PDF,
    assignment: row ? { id: row.brief_assignment_id, teamId: row.team_id, teamName: row.team_name, briefId: row.brief_id, briefTitle: row.brief_title } : null,
    acceptedAt: row?.accepted_at ? new Date(row.accepted_at).toISOString() : null };
}
