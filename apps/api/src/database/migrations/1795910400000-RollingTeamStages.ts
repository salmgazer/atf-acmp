import { MigrationInterface, QueryRunner } from "typeorm";
export class RollingTeamStages1795910400000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE cohorts ADD COLUMN stage_timing_mode varchar NOT NULL DEFAULT 'fixed', ADD COLUMN formation_open boolean NOT NULL DEFAULT true, ADD COLUMN rolling_started_at timestamptz,
      ADD CONSTRAINT cohort_stage_timing_mode_check CHECK (stage_timing_mode IN ('fixed','rolling'))`);
    await q.query(`ALTER TABLE teams ADD COLUMN problem_chosen_at timestamptz`);
    await q.query(`ALTER TABLE stages ADD COLUMN previous_stage_id uuid CONSTRAINT stage_previous_stage_fk REFERENCES stages(id) ON DELETE RESTRICT, ADD COLUMN allowed_days integer, ADD COLUMN allowance_history jsonb NOT NULL DEFAULT '[]'::jsonb,
      ADD CONSTRAINT stage_allowed_days_check CHECK (allowed_days BETWEEN 1 AND 3650)`);
    await q.query(`UPDATE stages s SET previous_stage_id=p.id FROM stages p WHERE s.cohort_id=p.cohort_id AND s.deleted_at IS NULL AND p.deleted_at IS NULL AND
      (s.workflow_key,p.workflow_key) IN (('problem','team'),('proposal','problem'),('warmup','proposal'),('evaluation','warmup'),('build','evaluation'))`);
    await q.query(`CREATE TABLE team_stage_timings (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now(), deleted_at timestamp,
      team_id uuid NOT NULL CONSTRAINT team_timing_team_fk REFERENCES teams(id) ON DELETE CASCADE, stage_id uuid NOT NULL CONSTRAINT team_timing_stage_fk REFERENCES stages(id) ON DELETE CASCADE,
      context_brief_id uuid, started_at timestamptz, due_at timestamptz, completed_at timestamptz, allowance_days integer,
      CONSTRAINT team_stage_timing_unique UNIQUE(team_id,stage_id), CONSTRAINT team_stage_allowance_check CHECK(allowance_days BETWEEN 1 AND 3650))`);
    await q.query(`CREATE INDEX team_stage_timing_due_idx ON team_stage_timings(due_at) WHERE completed_at IS NULL AND deleted_at IS NULL`);
  }
  async down(): Promise<void> { throw new Error("Team timing history must be preserved. Switch a cohort back to fixed timing instead of dropping recorded deadlines."); }
}
