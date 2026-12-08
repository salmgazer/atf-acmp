import { MigrationInterface, QueryRunner } from "typeorm";

export class StageDeadlineExtensions1796716800000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE stage_extension_requests (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      team_id uuid NOT NULL CONSTRAINT extension_team_fk REFERENCES teams(id) ON DELETE CASCADE,
      stage_id uuid NOT NULL CONSTRAINT extension_stage_fk REFERENCES stages(id) ON DELETE CASCADE,
      timing_id uuid NOT NULL CONSTRAINT extension_timing_fk REFERENCES team_stage_timings(id) ON DELETE CASCADE,
      requested_by uuid NOT NULL CONSTRAINT extension_requester_fk REFERENCES participants(id) ON DELETE RESTRICT,
      reason text NOT NULL, requested_days integer NOT NULL,
      status varchar(16) NOT NULL DEFAULT 'pending', deadline_before timestamptz NOT NULL,
      deadline_after timestamptz, approved_days integer,
      resolved_by uuid CONSTRAINT extension_reviewer_fk REFERENCES users(id) ON DELETE RESTRICT,
      resolved_at timestamptz, notes text,
      created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now(), deleted_at timestamp,
      CONSTRAINT stage_extension_requested_days CHECK(requested_days BETWEEN 1 AND 3650),
      CONSTRAINT stage_extension_reason CHECK(length(btrim(reason)) BETWEEN 1 AND 2000),
      CONSTRAINT stage_extension_decision CHECK(
        (status = 'pending' AND resolved_by IS NULL AND resolved_at IS NULL AND approved_days IS NULL AND deadline_after IS NULL) OR
        (status = 'declined' AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND approved_days IS NULL AND deadline_after IS NULL) OR
        (status = 'approved' AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND approved_days IS NOT NULL AND approved_days BETWEEN 1 AND 3650 AND deadline_after IS NOT NULL))
    )`);
    await q.query("CREATE UNIQUE INDEX stage_extension_pending_clock ON stage_extension_requests(timing_id) WHERE status='pending' AND deleted_at IS NULL");
    await q.query("CREATE INDEX stage_extension_team_stage ON stage_extension_requests(team_id,stage_id,created_at)");
  }
  async down(): Promise<void> { throw new Error("Deadline extension decisions must be preserved; use a forward migration"); }
}
