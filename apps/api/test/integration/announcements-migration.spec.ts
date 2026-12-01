import "reflect-metadata";
import { DataSource } from "typeorm";
import * as path from "path";
import { randomUUID } from "crypto";

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("Official announcement upgrade from deployed schema", () => {
  let admin: DataSource, db: DataSource, database: string, all: DataSource["migrations"];
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Disposable local regression database required");
    database = `acmp_regression_announcements_upgrade_${randomUUID().replace(/-/g, "").slice(0, 12)}_test`;
    url.pathname = "/postgres"; admin = await new DataSource({ type: "postgres", url: url.toString() }).initialize();
    await admin.query(`CREATE DATABASE "${database}"`); url.pathname = `/${database}`;
    db = await new DataSource({ type: "postgres", url: url.toString(), entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    all = [...db.migrations]; db.migrations = all.filter(m => Number(m.constructor.name.slice(-13)) < 1796126400000);
    await db.runMigrations();
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); if (admin?.isInitialized) { if (database) await admin.query(`DROP DATABASE "${database}"`); await admin.destroy(); } });
  it("preserves announcements and all community chat history, adds unique reads without replaying old notifications", async () => {
    const cohort = randomUUID(), user = randomUUID(), announcement = randomUUID(), channel = randomUUID(), message = randomUUID();
    await db.query("INSERT INTO cohorts(id,name,status) VALUES($1,'Synthetic cohort','active')", [cohort]);
    await db.query("INSERT INTO users(id,email,role) VALUES($1,$2,'program_manager')", [user, `${user}@example.test`]);
    await db.query(`INSERT INTO announcements(id,title,content,status,"cohortId","createdById","readCount") VALUES($1,'Existing update','Keep this content','published',$2,$3,9)`, [announcement, cohort, user]);
    await db.query("INSERT INTO chat_channels(id,name,type,cohort_id) VALUES($1,'Announcements','announcement',$2)", [channel, cohort]);
    await db.query("INSERT INTO chat_messages(id,channel_id,sender_id,sender_type,sender_name,content) VALUES($1,$2,$3,'participant','Synthetic learner','Join our team')", [message, channel, randomUUID()]);
    const before = (await db.query("SELECT * FROM announcements WHERE id=$1", [announcement]))[0];
    const beforeChannel = (await db.query("SELECT * FROM chat_channels WHERE id=$1", [channel]))[0];
    const beforeMessage = (await db.query("SELECT * FROM chat_messages WHERE id=$1", [message]))[0];
    db.migrations = all; await db.runMigrations();
    expect((await db.query("SELECT * FROM announcements WHERE id=$1", [announcement]))[0]).toEqual({ ...before, readCount: 0 });
    expect((await db.query("SELECT * FROM chat_channels WHERE id=$1", [channel]))[0]).toEqual(beforeChannel);
    expect((await db.query("SELECT * FROM chat_messages WHERE id=$1", [message]))[0]).toEqual(beforeMessage);
    expect(await db.query("SELECT * FROM announcement_deliveries")).toHaveLength(0);
    await db.query("DELETE FROM users WHERE id=$1", [user]);
    expect((await db.query('SELECT "createdById" FROM announcements WHERE id=$1', [announcement]))[0].createdById).toBeNull();
    expect((await db.driver.createSchemaBuilder().log()).upQueries.map(q => q.query)).toEqual([]);
    expect(await db.runMigrations()).toEqual([]);
    await expect(db.undoLastMigration()).rejects.toThrow("must be preserved");
  });
});
