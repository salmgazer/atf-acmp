import { MigrationInterface, QueryRunner } from "typeorm";

export class EvaluationJobSubmissionContext1797616800000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    // Existing jobs intentionally remain null: their original version cannot be inferred safely.
    await q.query("ALTER TABLE evaluation_jobs ADD COLUMN submission_context jsonb");
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query("ALTER TABLE evaluation_jobs DROP COLUMN submission_context");
  }
}
