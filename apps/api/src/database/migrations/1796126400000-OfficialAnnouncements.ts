import { MigrationInterface, QueryRunner } from "typeorm";

export class OfficialAnnouncements1796126400000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TYPE announcements_audience_enum ADD VALUE IF NOT EXISTS 'participant'`);
    await q.query(`ALTER TABLE announcements ALTER COLUMN "createdById" DROP NOT NULL`);
    await q.query(`CREATE TABLE announcement_reads (
      announcement_id uuid NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
      recipient_id uuid NOT NULL, recipient_type varchar NOT NULL CHECK(recipient_type IN ('participant','mentor','organization')),
      read_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(announcement_id,recipient_id,recipient_type)
    )`);
    // Historical open counts cannot be converted into unique reader counts.
    await q.query(`UPDATE announcements SET "readCount"=0`);
    await q.query(`CREATE TABLE announcement_deliveries (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      announcement_id uuid NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
      recipient_id uuid NOT NULL, recipient_type varchar NOT NULL CHECK(recipient_type IN ('participant','mentor','organization')),
      status varchar NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','cancelled','failed')),
      attempts integer NOT NULL DEFAULT 0, due_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(announcement_id,recipient_id,recipient_type)
    )`);
    await q.query(`CREATE INDEX announcement_delivery_due ON announcement_deliveries(status,due_at)`);
    await q.query(`CREATE INDEX announcement_schedule_due ON announcements("scheduledAt") WHERE status='scheduled'`);
  }
  async down(_q: QueryRunner): Promise<void> {
    throw new Error("Announcement delivery and reader history must be preserved; roll back application code without reverting this additive migration");
  }
}
