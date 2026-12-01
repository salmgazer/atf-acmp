import { MigrationInterface, QueryRunner } from "typeorm";

export class BriefAssignmentNotices1796133600000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    // Historical assignments are intentionally not queued here: staff review their preview first.
    await q.query(`CREATE TABLE brief_assignment_notices (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      brief_id uuid NOT NULL REFERENCES briefs(id) ON DELETE CASCADE,
      participant_id uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      assignment_key text NOT NULL,
      status varchar NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','cancelled','failed')),
      attempts integer NOT NULL DEFAULT 0, due_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(team_id,brief_id,participant_id,assignment_key)
    )`);
    await q.query(`CREATE INDEX brief_assignment_notice_due ON brief_assignment_notices(status,due_at)`);
  }
  async down(_q: QueryRunner): Promise<void> {
    throw new Error("Brief assignment notification history must be preserved; roll back application code without reverting this additive migration");
  }
}
