import { MigrationInterface, QueryRunner } from "typeorm";

export class IndependentEvaluationQueues1797940800000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query("ALTER TABLE evaluation_queue_control DROP CONSTRAINT IF EXISTS evaluation_queue_control_id_check");
    await q.query("ALTER TABLE evaluation_queue_control ALTER COLUMN id TYPE varchar(36)");
    // Preserve only the previously selected stage and its activation state. Other stages stay inactive.
    await q.query("UPDATE evaluation_queue_control SET id = stage_id::text WHERE id = 'global' AND stage_id IS NOT NULL AND cohort_id IS NOT NULL");
    await q.query("DELETE FROM evaluation_queue_control WHERE id = 'global'");
  }
  async down(): Promise<void> { throw new Error("Independent queue activation history must be preserved"); }
}
