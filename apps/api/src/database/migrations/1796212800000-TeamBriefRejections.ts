import { MigrationInterface, QueryRunner } from "typeorm";

export class TeamBriefRejections1796212800000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE team_brief_rejections (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      brief_id uuid NOT NULL REFERENCES briefs(id),
      brief_title text NOT NULL,
      rejected_by uuid REFERENCES participants(id) ON DELETE SET NULL,
      rejected_by_name text NOT NULL,
      reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 10 AND 2000),
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(team_id,brief_id)
    )`);
  }
  async down(_q: QueryRunner): Promise<void> {
    throw new Error("Brief rejection history must be preserved; roll back application code without reverting this additive migration");
  }
}
