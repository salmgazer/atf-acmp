import { MigrationInterface, QueryRunner } from "typeorm";

export class BriefUndertakingAcceptances1796731200000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query("ALTER TABLE teams ADD COLUMN brief_assignment_id uuid");
    await q.query("UPDATE teams SET brief_assignment_id=gen_random_uuid() WHERE brief_id IS NOT NULL");
    await q.query("CREATE UNIQUE INDEX team_current_brief_assignment ON teams(brief_assignment_id) WHERE brief_assignment_id IS NOT NULL");
    await q.query(`ALTER TABLE teams ADD CONSTRAINT team_brief_assignment_context CHECK ((brief_id IS NULL AND brief_assignment_id IS NULL) OR (brief_id IS NOT NULL AND brief_assignment_id IS NOT NULL))`);
    await q.query(`CREATE FUNCTION maintain_team_brief_assignment() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.brief_id IS NULL THEN NEW.brief_assignment_id := NULL;
      ELSIF TG_OP='INSERT' THEN NEW.brief_assignment_id := gen_random_uuid();
      ELSIF NEW.brief_id IS DISTINCT FROM OLD.brief_id OR OLD.brief_assignment_id IS NULL THEN NEW.brief_assignment_id := gen_random_uuid();
      ELSE NEW.brief_assignment_id := OLD.brief_assignment_id;
      END IF;
      RETURN NEW;
    END $$`);
    await q.query("CREATE TRIGGER team_brief_assignment_identity BEFORE INSERT OR UPDATE OF brief_id,brief_assignment_id ON teams FOR EACH ROW EXECUTE FUNCTION maintain_team_brief_assignment()");
    await q.query(`CREATE TABLE brief_undertaking_acceptances (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      participant_id uuid NOT NULL REFERENCES participants(id) ON DELETE RESTRICT,
      team_id uuid NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
      brief_id uuid NOT NULL REFERENCES briefs(id) ON DELETE RESTRICT,
      assignment_id uuid NOT NULL,
      participant_name text NOT NULL, participant_code text NOT NULL, team_name text NOT NULL, brief_title text NOT NULL,
      document_version varchar(40) NOT NULL, document_sha256 varchar(64) NOT NULL,
      age_confirmed boolean NOT NULL CHECK(age_confirmed), information_confirmed boolean NOT NULL CHECK(information_confirmed), terms_accepted boolean NOT NULL CHECK(terms_accepted),
      accepted_at timestamptz NOT NULL DEFAULT now(), ip_address varchar(100), user_agent text,
      created_at timestamp NOT NULL DEFAULT now(),updated_at timestamp NOT NULL DEFAULT now(),deleted_at timestamp,
      CONSTRAINT brief_undertaking_document_hash CHECK(document_sha256 ~ '^[a-f0-9]{64}$'),
      CONSTRAINT brief_undertaking_version_nonempty CHECK(length(btrim(document_version)) > 0),
      CONSTRAINT brief_undertaking_name_nonempty CHECK(length(btrim(participant_name)) > 0)
    )`);
    await q.query("CREATE UNIQUE INDEX brief_undertaking_participant_assignment_version ON brief_undertaking_acceptances(participant_id,assignment_id,document_version)");
    await q.query("CREATE INDEX brief_undertaking_team_assignment ON brief_undertaking_acceptances(team_id,assignment_id)");
    await q.query(`CREATE FUNCTION preserve_brief_undertaking_acceptance() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION 'Undertaking acceptances are permanent audit records';
    END $$`);
    await q.query("CREATE TRIGGER brief_undertaking_immutable BEFORE UPDATE OR DELETE ON brief_undertaking_acceptances FOR EACH ROW EXECUTE FUNCTION preserve_brief_undertaking_acceptance()");
  }
  async down(): Promise<void> { throw new Error("Undertaking acceptances and assignment identities must be preserved; use a forward migration"); }
}
