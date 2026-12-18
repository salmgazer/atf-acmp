import { MigrationInterface, QueryRunner } from "typeorm";

export class EvaluationStageActivation1797595200000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE evaluation_queue_control (
      id varchar(16) PRIMARY KEY, is_active boolean NOT NULL DEFAULT false,
      cohort_id uuid REFERENCES cohorts(id) ON DELETE SET NULL,
      stage_id uuid REFERENCES stages(id) ON DELETE SET NULL,
      updated_at timestamptz NOT NULL DEFAULT now(), CHECK (id = 'global')
    )`);
    // Existing pending jobs remain intact, but need explicit staff activation before consuming AI.
    await q.query("INSERT INTO evaluation_queue_control (id, is_active) VALUES ('global', false)");
  }
  async down(): Promise<void> { throw new Error("Evaluation queue activation controls must be preserved"); }
}
