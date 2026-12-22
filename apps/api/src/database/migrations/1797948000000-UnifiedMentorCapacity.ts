import { MigrationInterface, QueryRunner } from 'typeorm';

export class UnifiedMentorCapacity1797948000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    // Keep old API instances compatible during a rolling deployment. This column
    // is a compatibility mirror, never a separately configurable limit.
    await q.query(`CREATE OR REPLACE FUNCTION acmp_sync_mentor_capacity() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW.max_claims := NEW.max_teams; RETURN NEW; END $$`);
    await q.query(`CREATE TRIGGER acmp_sync_mentor_capacity BEFORE INSERT OR UPDATE OF max_teams, max_claims ON mentors
      FOR EACH ROW EXECUTE FUNCTION acmp_sync_mentor_capacity()`);
    await q.query('UPDATE mentors SET max_claims = max_teams WHERE max_claims IS DISTINCT FROM max_teams');
    await q.query(`CREATE OR REPLACE FUNCTION acmp_mentor_connected_team_count(mentor_uuid uuid, excluded_team uuid DEFAULT NULL)
      RETURNS bigint LANGUAGE sql STABLE AS $$
        SELECT count(*) FROM (
          SELECT team_id FROM mentor_claims WHERE mentor_id = mentor_uuid AND status = 'active' AND deleted_at IS NULL
          UNION
          SELECT team_id FROM mentor_assignments WHERE mentor_id = mentor_uuid AND is_active = true AND deleted_at IS NULL
        ) connections WHERE excluded_team IS NULL OR team_id <> excluded_team
      $$`);
    await q.query(`CREATE OR REPLACE FUNCTION acmp_check_mentor_claim() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE mentor_cohort uuid; team_cohort uuid; capacity integer; mentor_state text;
      BEGIN
        IF NEW.status <> 'active' OR NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
        SELECT cohort_id, max_teams, status::text INTO mentor_cohort, capacity, mentor_state FROM mentors WHERE id = NEW.mentor_id FOR UPDATE;
        SELECT cohort_id INTO team_cohort FROM teams WHERE id = NEW.team_id;
        IF team_cohort IS DISTINCT FROM mentor_cohort OR mentor_state <> 'active' THEN RAISE EXCEPTION 'Mentor must be active in the team cohort'; END IF;
        IF TG_OP = 'UPDATE' THEN
          IF OLD.status = 'active' AND OLD.deleted_at IS NULL AND OLD.mentor_id = NEW.mentor_id AND OLD.team_id = NEW.team_id THEN RETURN NEW; END IF;
        END IF;
        IF acmp_mentor_connected_team_count(NEW.mentor_id, NEW.team_id) >= capacity THEN RAISE EXCEPTION 'Mentor has reached maximum team capacity'; END IF;
        RETURN NEW;
      END $$`);
    await q.query(`CREATE OR REPLACE FUNCTION acmp_check_mentor_assignment_capacity() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE mentor_cohort uuid; team_cohort uuid; capacity integer; mentor_state text;
      BEGIN
        IF NOT NEW.is_active OR NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
        SELECT cohort_id, max_teams, status::text INTO mentor_cohort, capacity, mentor_state FROM mentors WHERE id = NEW.mentor_id FOR UPDATE;
        SELECT cohort_id INTO team_cohort FROM teams WHERE id = NEW.team_id;
        IF team_cohort IS DISTINCT FROM mentor_cohort OR mentor_state <> 'active' THEN RAISE EXCEPTION 'Mentor must be active in the team cohort'; END IF;
        IF TG_OP = 'UPDATE' THEN
          IF OLD.is_active AND OLD.deleted_at IS NULL AND OLD.mentor_id = NEW.mentor_id AND OLD.team_id = NEW.team_id THEN RETURN NEW; END IF;
        END IF;
        IF acmp_mentor_connected_team_count(NEW.mentor_id, NEW.team_id) >= capacity THEN RAISE EXCEPTION 'Mentor has reached maximum team capacity'; END IF;
        RETURN NEW;
      END $$`);
    await q.query(`CREATE TRIGGER acmp_mentor_assignment_capacity BEFORE INSERT OR UPDATE ON mentor_assignments
      FOR EACH ROW EXECUTE FUNCTION acmp_check_mentor_assignment_capacity()`);
  }
  async down(): Promise<void> { throw new Error('Mentor capacity corrections and booking history must be preserved; use a follow-up migration'); }
}
