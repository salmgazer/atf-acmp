import { MigrationInterface, QueryRunner } from "typeorm";

export class ParticipantViewSessions1796688000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE participant_view_sessions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      staff_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      staff_session_id uuid NOT NULL REFERENCES refresh_tokens(id) ON DELETE CASCADE,
      participant_id uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      expires_at timestamptz NOT NULL, ended_at timestamptz,
      created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now(), deleted_at timestamp
    )`);
    await q.query("CREATE INDEX participant_view_staff_expiry ON participant_view_sessions(staff_id, expires_at)");
  }
  async down(): Promise<void> { throw new Error("Participant view session history must be preserved; use a forward migration"); }
}
