import { MigrationInterface, QueryRunner } from "typeorm";

/** Keep a separate clock for each assigned brief and record when learning eligibility is established. */
export class PreserveRollingStageHistory1795910500000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE team_stage_timings DROP CONSTRAINT team_stage_timing_unique`);
    await q.query(`CREATE UNIQUE INDEX team_stage_timing_without_brief ON team_stage_timings(team_id,stage_id) WHERE context_brief_id IS NULL`);
    await q.query(`CREATE UNIQUE INDEX team_stage_timing_with_brief ON team_stage_timings(team_id,stage_id,context_brief_id) WHERE context_brief_id IS NOT NULL`);
    await q.query(`ALTER TABLE participants ADD COLUMN learning_completed_at timestamptz`);
    await q.query(`UPDATE participants SET learning_completed_at = GREATEST(learning_imported_at, learning_certificate_date::timestamp AT TIME ZONE 'UTC', created_at AT TIME ZONE 'UTC')
      WHERE learning_finished_all_lessons IS TRUE AND learning_certificate_issued IS TRUE AND NULLIF(btrim(learning_certificate_id),'') IS NOT NULL`);
    await q.query(`CREATE FUNCTION acmp_record_learning_completion() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.learning_finished_all_lessons IS TRUE AND NEW.learning_certificate_issued IS TRUE AND NULLIF(btrim(NEW.learning_certificate_id),'') IS NOT NULL THEN
        IF TG_OP='INSERT' THEN NEW.learning_completed_at=clock_timestamp();
        ELSIF OLD.learning_finished_all_lessons IS NOT TRUE OR OLD.learning_certificate_issued IS NOT TRUE OR NULLIF(btrim(OLD.learning_certificate_id),'') IS NULL OR OLD.learning_completed_at IS NULL
          THEN NEW.learning_completed_at=clock_timestamp();
        ELSE NEW.learning_completed_at=OLD.learning_completed_at; END IF;
      ELSE NEW.learning_completed_at=NULL; END IF; RETURN NEW;
    END $$`);
    await q.query(`CREATE TRIGGER acmp_learning_completion BEFORE INSERT OR UPDATE OF learning_finished_all_lessons,learning_certificate_issued,learning_certificate_id,learning_completed_at
      ON participants FOR EACH ROW EXECUTE FUNCTION acmp_record_learning_completion()`);
  }

  async down(): Promise<void> {
    throw new Error("Per-brief clocks and learning-completion history must be preserved. Use cohort timing settings to disable rolling deadlines.");
  }
}
