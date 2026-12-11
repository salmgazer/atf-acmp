import { MigrationInterface, QueryRunner } from "typeorm";

export class ProposalAiEvaluation1796947200000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE evaluations ADD COLUMN proposal_context jsonb, ADD COLUMN evidence_limitations jsonb");
    await queryRunner.query("ALTER TABLE evaluation_jobs ADD COLUMN proposal_context jsonb");
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE evaluation_jobs DROP COLUMN proposal_context");
    await queryRunner.query("ALTER TABLE evaluations DROP COLUMN evidence_limitations, DROP COLUMN proposal_context");
  }
}
