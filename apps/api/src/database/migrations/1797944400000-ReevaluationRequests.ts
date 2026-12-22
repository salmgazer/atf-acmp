import { MigrationInterface, QueryRunner } from "typeorm";
export class ReevaluationRequests1797944400000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE reevaluation_requests (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now(), deleted_at timestamp,
      team_id uuid NOT NULL REFERENCES teams(id), stage_id uuid NOT NULL REFERENCES stages(id), requested_by uuid NOT NULL REFERENCES participants(id),
      submission_id uuid NOT NULL REFERENCES submissions(id), submission_version integer NOT NULL, brief_assignment_id uuid,
      reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),
      status varchar NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','re_enqueued','human_review','completed','declined')),
      reviewed_by uuid REFERENCES users(id), reviewed_at timestamptz, notes text, job_id uuid REFERENCES evaluation_jobs(id), evaluation_id uuid REFERENCES evaluations(id))`);
    await q.query("CREATE UNIQUE INDEX reevaluation_open_team_stage ON reevaluation_requests(team_id,stage_id) WHERE status IN ('pending','human_review') AND deleted_at IS NULL");
    await q.query("CREATE INDEX reevaluation_history ON reevaluation_requests(team_id,stage_id,created_at)");
    await q.query("ALTER TABLE evaluation_jobs ADD COLUMN reevaluation_request_id uuid REFERENCES reevaluation_requests(id)");
  }
  async down(): Promise<void> { throw new Error("Re-evaluation request history must be preserved"); }
}
