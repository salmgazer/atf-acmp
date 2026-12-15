import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as path from 'path';
import { randomUUID } from 'crypto';

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)('Rolling deadline migration upgrade from the deployed schema', () => {
  let admin: DataSource, db: DataSource, database: string, all: DataSource['migrations'];
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('Disposable local regression database required');
    database = `acmp_regression_rolling_upgrade_${randomUUID().replace(/-/g, '').slice(0, 12)}_test`;
    url.pathname = '/postgres'; admin = await new DataSource({ type: 'postgres', url: url.toString() }).initialize();
    await admin.query(`CREATE DATABASE "${database}"`); url.pathname = `/${database}`;
    db = await new DataSource({ type: 'postgres', url: url.toString(), entities: [path.join(__dirname, '../../src/database/entities/*.entity.ts')], migrations: [path.join(__dirname, '../../src/database/migrations/*.ts')] }).initialize();
    all = [...db.migrations]; db.migrations = all.filter(m => Number(m.constructor.name.slice(-13)) < 1795910300000);
    await db.runMigrations();
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); if (admin?.isInitialized) { if (database) await admin.query(`DROP DATABASE "${database}"`); await admin.destroy(); } });
  it('preserves existing data and dates, relaxes only group boundaries, and upgrades recorded clocks without losing history', async () => {
    const cohort = randomUUID(), team = randomUUID(), brief = randomUUID(), person = randomUUID(), other = randomUUID();
    await db.query(`INSERT INTO cohorts(id,name,groups,deadlines) VALUES($1,'Migration fixture','["A","B"]','{"briefSelectionEnd":"2030-01-31T23:59:00Z"}')`, [cohort]);
    for (const [id, group, qualified] of [[person, 'A', true], [other, 'B', false]]) {
      await db.query(`INSERT INTO participants(id,participant_id,email,first_name,last_name,country,cohort_id,group_name,learning_finished_all_lessons,learning_certificate_issued,learning_certificate_id)
        VALUES($1::uuid,$1::text,$2,'Synthetic','Learner','Ghana',$3,$4,$5,$5,$6)`, [id, `${id}@example.test`, cohort, group, qualified, qualified ? randomUUID() : null]);
    }
    await db.query(`INSERT INTO briefs(id,cohort_id,title,description,problem_statement,expected_outcomes,status) VALUES($1,$2,'Preserved brief','Description','Problem','Outcome','approved')`, [brief, cohort]);
    await db.query(`INSERT INTO teams(id,name,cohort_id,invite_code,group_name,brief_id) VALUES($1,'Existing team',$2,$3,'A',$4)`, [team, cohort, randomUUID(), brief]);
    await db.query(`INSERT INTO team_members(team_id,participant_id,role) VALUES($1,$2,'lead')`, [team, person]);
    const ids: string[] = [];
    for (const [index, key] of ['team', 'problem', 'proposal', 'warmup', 'evaluation', 'build'].entries()) {
      const id = randomUUID(); ids.push(id);
      await db.query(`INSERT INTO stages(id,cohort_id,number,name,workflow_key,deadline) VALUES($1,$2,$3,$4,$4,$5)`, [id, cohort, index + 1, key, new Date(Date.UTC(2030, index, 1))]);
    }
    const submission = randomUUID();
    await db.query(`INSERT INTO submissions(id,team_id,stage_id,content,status) VALUES($1,$2,$3,$4,'draft')`, [submission, team, ids[2], { projectName: 'Preserve proposal', briefId: brief }]);
    const [beforeCohort] = await db.query('SELECT * FROM cohorts WHERE id=$1', [cohort]);
    const beforeStages = await db.query('SELECT * FROM stages WHERE cohort_id=$1 ORDER BY number', [cohort]);
    const [beforeSubmission] = await db.query('SELECT * FROM submissions WHERE id=$1', [submission]);
    db.migrations = all.filter(m => Number(m.constructor.name.slice(-13)) < 1795910500000); await db.runMigrations();
    expect((await db.query('SELECT * FROM cohorts WHERE id=$1', [cohort]))[0]).toMatchObject({ ...beforeCohort, stage_timing_mode: 'fixed', formation_open: true, rolling_started_at: null });
    const afterStages = await db.query('SELECT * FROM stages WHERE cohort_id=$1 ORDER BY number', [cohort]);
    for (const [index, stage] of afterStages.entries()) expect(stage).toMatchObject({ ...beforeStages[index], previous_stage_id: index ? ids[index - 1] : null, allowed_days: null });
    expect((await db.query('SELECT * FROM submissions WHERE id=$1', [submission]))[0]).toEqual(beforeSubmission);
    await db.query('INSERT INTO team_members(team_id,participant_id) VALUES($1,$2)', [team, other]);
    const foreign = randomUUID(), outsider = randomUUID();
    await db.query(`INSERT INTO cohorts(id,name) VALUES($1,'Other cohort')`, [foreign]);
    await db.query(`INSERT INTO participants(id,participant_id,email,first_name,last_name,country,cohort_id) VALUES($1::uuid,$1::text,$2,'Other','Learner','Ghana',$3)`, [outsider, `${outsider}@example.test`, foreign]);
    await expect(db.query('INSERT INTO team_members(team_id,participant_id) VALUES($1,$2)', [team, outsider])).rejects.toThrow('same cohort');
    await expect(db.query(`UPDATE cohorts SET groups='["A"]' WHERE id=$1`, [cohort])).rejects.toThrow('cannot be removed');
    const [clock] = await db.query(`INSERT INTO team_stage_timings(team_id,stage_id,context_brief_id,started_at,due_at,allowance_days) VALUES($1,$2,$3,now(),now()+interval '7 days',7) RETURNING *`, [team, ids[2], brief]);
    db.migrations = all; await db.runMigrations();
    expect((await db.query('SELECT * FROM team_stage_timings WHERE id=$1', [clock.id]))[0]).toEqual({ ...clock, correction_due_at: null });
    expect((await db.query('SELECT learning_completed_at FROM participants WHERE id=$1', [person]))[0].learning_completed_at).toBeInstanceOf(Date);
    expect((await db.query('SELECT learning_completed_at FROM participants WHERE id=$1', [other]))[0].learning_completed_at).toBeNull();
    await db.query('INSERT INTO team_stage_timings(team_id,stage_id,context_brief_id) VALUES($1,$2,$3)', [team, ids[2], randomUUID()]);
    await expect(db.query('INSERT INTO team_stage_timings(team_id,stage_id,context_brief_id) VALUES($1,$2,$3)', [team, ids[2], brief])).rejects.toThrow('team_stage_timing_with_brief');
    await db.query('INSERT INTO team_stage_timings(team_id,stage_id) VALUES($1,$2)', [team, ids[0]]);
    await expect(db.query('INSERT INTO team_stage_timings(team_id,stage_id) VALUES($1,$2)', [team, ids[0]])).rejects.toThrow('team_stage_timing_without_brief');
    expect((await db.driver.createSchemaBuilder().log()).upQueries.map(q => q.query)).toEqual([]);
    expect(await db.runMigrations()).toEqual([]);
    await expect(db.undoLastMigration()).rejects.toThrow('must be preserved');
  }, 120000);
});
