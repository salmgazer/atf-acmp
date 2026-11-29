import { MigrationInterface, QueryRunner } from "typeorm";
export class GroupsAsParticipantBatches1795910300000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    // Keep cohort/participant batch integrity. Teams retain historical labels only.
    await q.query(`CREATE OR REPLACE FUNCTION acmp_validate_cohort_groups() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF jsonb_typeof(NEW.groups)<>'array' OR jsonb_array_length(NEW.groups)>100 OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.groups) item
        WHERE jsonb_typeof(item)<>'string' OR length(btrim(item #>> '{}')) NOT BETWEEN 1 AND 100 OR item #>> '{}'<>btrim(item #>> '{}'))
        OR (SELECT count(*) FROM jsonb_array_elements_text(NEW.groups))<>(SELECT count(DISTINCT lower(item)) FROM jsonb_array_elements_text(NEW.groups) item)
      THEN RAISE EXCEPTION 'Groups must be unique nonempty names' USING ERRCODE='23514'; END IF;
      IF EXISTS(SELECT 1 FROM participants p WHERE p.cohort_id=NEW.id AND p.deleted_at IS NULL AND p.group_name IS NOT NULL AND NOT(NEW.groups ? p.group_name))
      THEN RAISE EXCEPTION 'A group assigned to participants cannot be removed' USING ERRCODE='23514'; END IF; RETURN NEW; END $$`);
    await q.query(`CREATE OR REPLACE FUNCTION acmp_validate_participant_group() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE tags jsonb; BEGIN
      IF NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
      SELECT groups INTO tags FROM cohorts WHERE id=NEW.cohort_id FOR SHARE;
      IF NEW.group_name IS NOT NULL AND NOT(tags ? NEW.group_name) THEN RAISE EXCEPTION 'Participant group must belong to their cohort' USING ERRCODE='23514'; END IF;
      IF jsonb_array_length(tags)>0 AND NEW.group_name IS NULL AND (TG_OP='INSERT' OR OLD.deleted_at IS NOT NULL OR OLD.cohort_id IS DISTINCT FROM NEW.cohort_id)
      THEN RAISE EXCEPTION 'A group is required for participants in this cohort' USING ERRCODE='23514'; END IF;
      IF TG_OP='UPDATE' AND OLD.cohort_id IS DISTINCT FROM NEW.cohort_id AND EXISTS(SELECT 1 FROM team_members m JOIN teams t ON t.id=m.team_id
        WHERE m.participant_id=NEW.id AND m.deleted_at IS NULL AND t.deleted_at IS NULL AND t.cohort_id<>NEW.cohort_id)
      THEN RAISE EXCEPTION 'Remove the participant from their team before changing cohort' USING ERRCODE='23514'; END IF; RETURN NEW; END $$`);
    await q.query(`CREATE OR REPLACE FUNCTION acmp_validate_team_group() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
      IF EXISTS(SELECT 1 FROM team_members m JOIN participants p ON p.id=m.participant_id WHERE m.team_id=NEW.id AND m.deleted_at IS NULL AND p.deleted_at IS NULL AND p.cohort_id<>NEW.cohort_id)
      THEN RAISE EXCEPTION 'Team members must belong to the same cohort' USING ERRCODE='23514'; END IF; RETURN NEW; END $$`);
    await q.query(`CREATE OR REPLACE FUNCTION acmp_validate_group_membership() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE pc uuid; tc uuid; BEGIN
      IF NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
      SELECT cohort_id INTO pc FROM participants WHERE id=NEW.participant_id FOR UPDATE;
      SELECT cohort_id INTO tc FROM teams WHERE id=NEW.team_id FOR UPDATE;
      IF pc IS DISTINCT FROM tc THEN RAISE EXCEPTION 'Team members must belong to the same cohort' USING ERRCODE='23514'; END IF; RETURN NEW; END $$`);
  }
  async down(): Promise<void> { throw new Error("Mixed-group teams must be preserved; restoring same-group constraints would invalidate them."); }
}
