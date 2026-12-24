import "reflect-metadata";
import { DataSource } from "typeorm";
import * as path from "path";
import { randomUUID } from "crypto";

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("Team recruitment migration from the deployed schema", () => {
  let admin: DataSource, db: DataSource, database: string, all: DataSource["migrations"];
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Disposable local regression database required");
    database = `acmp_regression_recruitment_upgrade_${randomUUID().replace(/-/g, '').slice(0, 12)}_test`;
    url.pathname = '/postgres'; admin = await new DataSource({ type: 'postgres', url: url.toString() }).initialize();
    await admin.query(`CREATE DATABASE "${database}"`); url.pathname = '/' + database;
    db = await new DataSource({ type: 'postgres', url: url.toString(), entities: [path.join(__dirname, '../../src/database/entities/*.entity.ts')], migrations: [path.join(__dirname, '../../src/database/migrations/*.ts')] }).initialize();
    all = [...db.migrations]; db.migrations = all.filter(m => Number(m.constructor.name.slice(-13)) < 1796299200000); await db.runMigrations();
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); if (admin?.isInitialized) { if (database) await admin.query(`DROP DATABASE "${database}"`); await admin.destroy(); } });
  it('preserves existing teams and pending requests, defaults recruitment to open and retains a subsequent explicit closure', async () => {
    const cohort = randomUUID(), team = randomUUID();
    await db.query("INSERT INTO cohorts(id,name,status) VALUES($1,'Synthetic cohort','active')", [cohort]);
    await db.query("INSERT INTO teams(id,name,cohort_id,invite_code,registered_at) VALUES($1,'Synthetic existing team',$2,$3,now())", [team, cohort, randomUUID()]);
    for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
      const person = randomUUID();
      await db.query("INSERT INTO participants(id,participant_id,email,first_name,last_name,country,cohort_id) VALUES($1::uuid,$1::text,$2,'Synthetic','Learner','Ghana',$3)", [person, `${person}@example.test`, cohort]);
      await db.query("INSERT INTO team_members(team_id,participant_id,role,status) VALUES($1,$2,$3,$4)", [team, person, index === 0 ? 'lead' : 'member', index < 4 ? 'confirmed' : 'pending']);
    }
    const [before] = await db.query('SELECT * FROM teams WHERE id=$1', [team]);
    const members = await db.query('SELECT * FROM team_members WHERE team_id=$1 ORDER BY id', [team]);
    db.migrations = all; await db.runMigrations();
    expect((await db.query('SELECT * FROM teams WHERE id=$1', [team]))[0]).toEqual({ ...before, recruitment_open: true, brief_assignment_id: null, warmup_carryover: null, brief_correction: null });
    expect(await db.query('SELECT * FROM team_members WHERE team_id=$1 ORDER BY id', [team])).toEqual(members);
    await db.query('UPDATE teams SET recruitment_open=false WHERE id=$1', [team]);
    expect(await db.runMigrations()).toEqual([]);
    expect((await db.query('SELECT recruitment_open FROM teams WHERE id=$1', [team]))[0].recruitment_open).toBe(false);
    expect((await db.driver.createSchemaBuilder().log()).upQueries).toEqual([]);
    await expect(db.undoLastMigration()).rejects.toThrow('must be preserved');
  });
});
