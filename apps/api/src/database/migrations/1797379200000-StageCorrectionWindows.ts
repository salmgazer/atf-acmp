import { MigrationInterface, QueryRunner } from "typeorm";
export class StageCorrectionWindows1797379200000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> { await q.query("ALTER TABLE team_stage_timings ADD COLUMN correction_due_at timestamptz"); }
  async down(): Promise<void> { throw new Error("Stage correction deadlines must be preserved"); }
}
