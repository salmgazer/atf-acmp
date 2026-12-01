import "reflect-metadata";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import * as path from "path";
import { AnnouncementAudience as Audience } from "@/database/entities/announcement.entity";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { User, Role } from "@/database/entities/user.entity";
import { Participant } from "@/database/entities/participant.entity";
import { Team, TeamMember, TeamMemberStatus } from "@/database/entities/team.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Vertical } from "@/database/entities/vertical.entity";
import { Organization, OrganizationStatus } from "@/database/entities/organization.entity";
import { Mentor } from "@/database/entities/mentor.entity";
import { AnnouncementsService } from "@/modules/announcements/announcements.service";
import { AnnouncementDeliveryService } from "@/modules/announcements/announcement-delivery.service";

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("Official announcements with durable publishing and audience isolation", () => {
  let db: DataSource, service: AnnouncementsService, delivery: AnnouncementDeliveryService;
  let cohort: Cohort, other: Cohort, author: User, p: Participant, pending: Participant, outsider: Participant, team: Team, vertical: Vertical, org: Organization, mentor: Mentor;
  const notifications = { create: jest.fn(), deliverQueuedPush: jest.fn() };
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["localhost", "127.0.0.1", "postgres"].includes(url.hostname)) throw new Error("Disposable regression database required");
    db = await new DataSource({ type: "postgres", url: databaseUrl, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await db.runMigrations(); service = new AnnouncementsService(db); delivery = new AnnouncementDeliveryService(db, service, notifications as any);
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  beforeEach(async () => {
    jest.restoreAllMocks(); notifications.create.mockReset().mockResolvedValue({}); notifications.deliverQueuedPush.mockReset().mockResolvedValue("sent");
    await db.query("DELETE FROM announcements");
    cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    other = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    author = await db.getRepository(User).save({ email: `${randomUUID()}@example.test`, role: Role.PROGRAM_MANAGER });
    const person = (cohortId: string) => db.getRepository(Participant).save({ participantId: randomUUID(), email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Reader", country: "Ghana", cohortId });
    p = await person(cohort.id); pending = await person(cohort.id); outsider = await person(other.id);
    vertical = await db.getRepository(Vertical).save({ cohortId: cohort.id, name: "Health" });
    org = await db.getRepository(Organization).save({ cohortId: cohort.id, name: "Synthetic partner", email: `${randomUUID()}@example.test`, status: OrganizationStatus.APPROVED, isActive: true });
    mentor = await db.getRepository(Mentor).save({ cohortId: cohort.id, email: `${randomUUID()}@example.test`, firstName: "Synthetic", lastName: "Mentor" });
    const brief = await db.getRepository(Brief).save({ cohortId: cohort.id, organizationId: org.id, verticalId: vertical.id, title: "Health challenge", description: "Challenge description", problemStatement: "Problem statement", expectedOutcomes: "Working solution", status: BriefStatus.APPROVED });
    team = await db.getRepository(Team).save({ cohortId: cohort.id, name: "Synthetic team", inviteCode: randomUUID().slice(0, 8), briefId: brief.id });
    await db.getRepository(TeamMember).save({ teamId: team.id, participantId: p.id, status: TeamMemberStatus.CONFIRMED });
    await db.getRepository(TeamMember).save({ teamId: team.id, participantId: pending.id, status: TeamMemberStatus.PENDING });
  });
  const recipient = () => ({ id: p.id, type: "participant" as const });
  const make = (extra: any = {}) => service.create({ cohortId: cohort.id, title: "Official update", content: "Read this programme update", audience: Audience.PARTICIPANT, ...extra }, author.id);

  it("publishes cohort-scoped records while drafts stay private and author details are minimal", async () => {
    const draft = await make(); const live = await make({ publishImmediately: true });
    expect((await service.feed(recipient())).data.map(a => a.id)).toEqual([live.id]);
    expect((await service.feed({ id: outsider.id, type: "participant" })).meta.total).toBe(0);
    await expect(service.visibleOne(draft.id, recipient())).rejects.toThrow("not found");
    expect((await service.visibleOne(live.id, recipient())).createdBy).toEqual(expect.objectContaining({ id: author.id }));
    expect((await service.visibleOne(live.id, recipient())).createdBy.email).toBeUndefined();
  });
  it.each([Audience.TEAM, Audience.VERTICAL])("uses valid JSONB filtering and confirmed membership for %s targeting", async audience => {
    const item = await make({ audience, audienceValue: [audience === Audience.TEAM ? team.id : vertical.id], publishImmediately: true });
    expect((await service.feed(recipient())).data.map(a => a.id)).toEqual([item.id]);
    expect((await service.feed({ id: pending.id, type: "participant" })).meta.total).toBe(0);
    expect(await db.query("SELECT recipient_id FROM announcement_deliveries WHERE announcement_id=$1", [item.id])).toEqual([{ recipient_id: p.id }]);
    await db.getRepository(TeamMember).softDelete({ teamId: team.id, participantId: p.id });
    await expect(service.markRead(item.id, recipient())).rejects.toThrow("not found");
  });
  it("isolates participant, mentor, partner and everyone audiences", async () => {
    await make({ publishImmediately: true });
    expect((await service.feed({ id: mentor.id, type: "mentor" })).meta.total).toBe(0);
    expect((await service.feed({ id: org.id, type: "organization" })).meta.total).toBe(0);
    await make({ audience: Audience.MENTOR, publishImmediately: true });
    await make({ audience: Audience.ORGANIZATION, publishImmediately: true });
    await make({ audience: Audience.ALL, publishImmediately: true });
    expect((await service.feed(recipient())).meta.total).toBe(2);
    expect((await service.feed({ id: mentor.id, type: "mentor" })).meta.total).toBe(2);
    expect((await service.feed({ id: org.id, type: "organization" })).meta.total).toBe(2);
  });
  it("previews the actual audience, excludes disabled and opted-out participants", async () => {
    await db.getRepository(Participant).update(pending.id, { programmeOptedOut: true });
    expect(await service.preview({ cohortId: cohort.id, title: "Update", content: "Details", audience: Audience.ALL })).toEqual({ total: 3, participants: 1, mentors: 1, organizations: 1 });
    await db.getRepository(Participant).softDelete(p.id);
    expect((await service.preview({ cohortId: cohort.id, title: "Update", content: "Details", audience: Audience.PARTICIPANT })).total).toBe(0);
  });
  it("rejects missing and foreign targets, empty messages and ambiguous or past schedules", async () => {
    await expect(make({ audience: Audience.TEAM })).rejects.toThrow("Select at least one");
    await expect(make({ audience: Audience.VERTICAL, audienceValue: [randomUUID()] })).rejects.toThrow("belong to this cohort");
    await expect(make({ content: "<script>alert(1)</script>" })).rejects.toThrow("title and message");
    await expect(make({ scheduledAt: "2040-01-01T12:00" })).rejects.toThrow("time zone");
    await expect(make({ scheduledAt: "2020-01-01T12:00:00Z" })).rejects.toThrow("future");
    await expect(make({ scheduledAt: "2040-01-01T12:00:00Z", publishImmediately: true })).rejects.toThrow("Choose publish now");
  });
  it("publishes schedules once under concurrent workers and survives a new service instance", async () => {
    const scheduled = await make({ scheduledAt: "2040-01-01T12:00:00Z" });
    expect((await service.feed(recipient())).meta.total).toBe(0);
    expect(await service.publishScheduledAnnouncements(new Date("2040-01-01T11:59:00Z"))).toBe(0);
    const counts = await Promise.all([service.publishScheduledAnnouncements(new Date("2040-01-01T12:00:01Z")), new AnnouncementsService(db).publishScheduledAnnouncements(new Date("2040-01-01T12:00:01Z"))]);
    expect(counts.reduce((sum, value) => sum + value, 0)).toBe(1);
    expect((await db.query("SELECT * FROM announcement_deliveries WHERE announcement_id=$1", [scheduled.id]))).toHaveLength(2);
  });
  it("does not publish into archived cohorts and allows cancelling a schedule", async () => {
    const item = await make({ scheduledAt: "2040-01-01T12:00:00Z" });
    await service.update(item.id, { scheduledAt: null });
    expect(await service.publishScheduledAnnouncements(new Date("2040-01-02T12:00:00Z"))).toBe(0);
    await db.getRepository(Cohort).update(cohort.id, { status: CohortStatus.ARCHIVED });
    await expect(service.publish(item.id)).rejects.toThrow("accessible cohort");
  });
  it("keeps first publication and audience stable and does not duplicate notifications on edits", async () => {
    const item = await make({ publishImmediately: true });
    const first = item.publishedAt;
    expect((await service.publish(item.id)).publishedAt).toEqual(first);
    await service.update(item.id, { title: "Corrected title", content: "Corrected message", isPinned: true });
    expect((await db.query("SELECT * FROM announcement_deliveries WHERE announcement_id=$1", [item.id]))).toHaveLength(2);
    await expect(service.update(item.id, { audience: Audience.MENTOR })).rejects.toThrow("cannot change");
    await service.archive(item.id);
    await expect(service.publish(item.id)).rejects.toThrow("republishing");
  });
  it("records unique readers atomically and prevents reads outside the audience", async () => {
    const item = await make({ publishImmediately: true });
    await Promise.all(Array.from({ length: 5 }, () => service.markRead(item.id, recipient())));
    expect((await service.findOne(item.id)).readCount).toBe(1);
    expect((await service.feed(recipient())).data[0].isRead).toBe(true);
    await service.markRead(item.id, { id: pending.id, type: "participant" });
    expect((await service.findOne(item.id)).readCount).toBe(2);
    await expect(service.markRead(item.id, { id: outsider.id, type: "participant" })).rejects.toThrow("not found");
    await expect(service.markRead(item.id, { id: mentor.id, type: "mentor" })).rejects.toThrow("not found");
  });
  it("preserves pin order and paginates without duplicate or missing announcements", async () => {
    const first = await make({ publishImmediately: true, isPinned: true });
    const second = await make({ publishImmediately: true });
    const a = await service.feed(recipient(), 1, 0), b = await service.feed(recipient(), 1, 1);
    expect(a.data.map(i => i.id)).toEqual([first.id]); expect(b.data.map(i => i.id)).toEqual([second.id]); expect(a.meta.total).toBe(2);
  });
  it("resumes deferred push after restart with a stable notification ID", async () => {
    const item = await make({ audience: Audience.TEAM, audienceValue: [team.id], publishImmediately: true });
    notifications.deliverQueuedPush.mockResolvedValueOnce("deferred");
    await delivery.processDue();
    const job = (await db.query("SELECT * FROM announcement_deliveries WHERE announcement_id=$1", [item.id]))[0];
    expect(job).toMatchObject({ status: "pending", attempts: 1 });
    await db.query("UPDATE announcement_deliveries SET due_at=now()-interval '1 minute' WHERE id=$1", [job.id]);
    await new AnnouncementDeliveryService(db, service, notifications as any).processDue();
    expect(notifications.create).toHaveBeenNthCalledWith(2, expect.objectContaining({ recipientId: p.id, actionUrl: `https://build.atfchallenge.org/participant/announcements?id=${item.id}` }), { id: job.id, sendPush: false });
    expect((await db.query("SELECT status FROM announcement_deliveries WHERE id=$1", [job.id]))[0].status).toBe("sent");
    await delivery.processDue(); expect(notifications.create).toHaveBeenCalledTimes(2);
  });
  it.each(["removed", "archived", "cohort-archived", "opted-out", "inactive"])("revokes queued delivery when the audience becomes %s", async reason => {
    const item = await make({ audience: Audience.TEAM, audienceValue: [team.id], publishImmediately: true });
    if (reason === "removed") await db.getRepository(TeamMember).softDelete({ teamId: team.id, participantId: p.id });
    if (reason === "archived") await service.archive(item.id);
    if (reason === "cohort-archived") await db.getRepository(Cohort).update(cohort.id, { status: CohortStatus.ARCHIVED });
    if (reason === "opted-out") await db.getRepository(Participant).update(p.id, { programmeOptedOut: true });
    if (reason === "inactive") await db.getRepository(Participant).update(p.id, { status: "inactive" as any });
    await delivery.processDue(); expect(notifications.create).not.toHaveBeenCalled();
    expect((await db.query("SELECT status FROM announcement_deliveries WHERE announcement_id=$1", [item.id]))[0].status).toBe("cancelled");
  });
  it("cascades read receipts and pending deliveries when an announcement is deleted", async () => {
    const item = await make({ publishImmediately: true }); await service.markRead(item.id, recipient()); await service.delete(item.id);
    expect(await db.query("SELECT * FROM announcement_reads WHERE announcement_id=$1", [item.id])).toHaveLength(0);
    expect(await db.query("SELECT * FROM announcement_deliveries WHERE announcement_id=$1", [item.id])).toHaveLength(0);
  });
});
