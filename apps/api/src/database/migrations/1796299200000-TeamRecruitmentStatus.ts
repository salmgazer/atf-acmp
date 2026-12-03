import { MigrationInterface, QueryRunner } from "typeorm";

export class TeamRecruitmentStatus1796299200000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query("ALTER TABLE teams ADD COLUMN recruitment_open boolean NOT NULL DEFAULT true");
  }
  async down(_q: QueryRunner): Promise<void> {
    throw new Error("Team recruitment decisions must be preserved; roll back application code without removing this additive migration");
  }
}
