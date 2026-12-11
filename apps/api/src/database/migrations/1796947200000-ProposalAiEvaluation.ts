import { MigrationInterface, QueryRunner } from "typeorm";

export class ProposalAiEvaluation1796947200000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("ALTER TABLE evaluations ADD COLUMN proposal_context jsonb, ADD COLUMN evidence_limitations jsonb");
    await queryRunner.query("ALTER TABLE evaluation_jobs ADD COLUMN proposal_context jsonb");
  }

  async down(): Promise<void> {
    throw new Error("Proposal AI review history and its submission context must be preserved. Roll back the application without reverting this migration.");
  }
}
