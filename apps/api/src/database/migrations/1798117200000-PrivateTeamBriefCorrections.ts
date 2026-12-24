import { MigrationInterface, QueryRunner } from "typeorm";

/** Schema only. The separately reviewed correction runs after both code releases. */
export class PrivateTeamBriefCorrections1798117200000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query("ALTER TABLE teams ADD COLUMN IF NOT EXISTS warmup_carryover jsonb, ADD COLUMN IF NOT EXISTS brief_correction jsonb");
    await q.query(`CREATE TABLE brief_correction_notices (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), created_at timestamptz NOT NULL DEFAULT now(),
      team_id uuid NOT NULL REFERENCES teams(id), participant_id uuid NOT NULL REFERENCES participants(id),
      correction_id uuid NOT NULL, phase varchar NOT NULL CHECK(phase IN ('assigned','awaiting_assignment')),
      target_assignment_id uuid, payload jsonb NOT NULL,
      enabled boolean NOT NULL DEFAULT false, notifications_enabled boolean NOT NULL DEFAULT false,
      status varchar NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','cancelled','failed')),
      email_sent_at timestamptz, notification_sent_at timestamptz, attempts integer NOT NULL DEFAULT 0,
      due_at timestamptz NOT NULL DEFAULT now(), last_error text,
      UNIQUE(correction_id,participant_id,phase))`);
    await q.query("CREATE INDEX brief_correction_notice_due ON brief_correction_notices(due_at) WHERE status='pending' AND enabled");
  }
  async down(): Promise<void> { throw new Error("Brief correction history and delivery records must be preserved"); }
}
