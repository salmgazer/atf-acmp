import { MigrationInterface, QueryRunner } from "typeorm";

export class EvaluationTelemetry1797465600000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    // Usage is an append-only accounting record. Keep it even if a job is removed.
    await q.query(`CREATE TABLE evaluation_ai_calls (
      id uuid PRIMARY KEY, job_id uuid NOT NULL, cohort_id uuid NOT NULL, stage_id uuid NOT NULL,
      team_id uuid NOT NULL, model text NOT NULL, purpose text NOT NULL, attempt integer NOT NULL,
      status text NOT NULL DEFAULT 'started', started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
      input_tokens bigint, output_tokens bigint, thinking_tokens bigint, cached_tokens bigint,
      estimated_usd numeric(18,10), rates jsonb
    )`);
    await q.query(`CREATE INDEX evaluation_ai_calls_scope ON evaluation_ai_calls (cohort_id, stage_id)`);
    await q.query(`CREATE INDEX evaluation_ai_calls_job ON evaluation_ai_calls (job_id, started_at)`);
    await q.query(`CREATE INDEX evaluation_ai_calls_team_stage ON evaluation_ai_calls (team_id, stage_id, cohort_id)`);
    await q.query(`CREATE TABLE evaluation_activity (
      id bigserial PRIMARY KEY, job_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
      kind text NOT NULL, message text NOT NULL
    )`);
    await q.query(`CREATE INDEX evaluation_activity_job ON evaluation_activity (job_id, id)`);
  }
  async down(): Promise<void> { throw new Error("Evaluation usage and activity must be preserved"); }
}
