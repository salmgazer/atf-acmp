import "reflect-metadata";
import { randomUUID } from "crypto";
import { DataSource } from "typeorm";
import * as path from "path";
import { ConfigService } from "@nestjs/config";
import { saveBriefContacts } from "@/common/services/brief-contacts";
import { BriefContact } from "@/database/entities/brief-contact.entity";
import { BriefEventsService } from "@/modules/brief-events/brief-events.service";
import { ZoomService } from "@/modules/calendar/zoom.service";
import { NotificationsService } from "@/modules/notifications/notifications.service";
import { Cohort } from "@/database/entities/cohort.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { BriefEvent, BriefEventAttendee } from "@/database/entities/brief-event.entity";
import { Organization, OrganizationStatus, OrganizationUser, OrganizationUserRole } from "@/database/entities/organization.entity";
import { User, Role } from "@/database/entities/user.entity";
import { Participant, ParticipantStatus } from "@/database/entities/participant.entity";
import { Team, TeamMember, TeamMemberStatus, TeamStatus } from "@/database/entities/team.entity";
import { Notification, NotificationPreference, PushToken } from "@/database/entities/notification.entity";

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("Brief events with PostgreSQL", () => {
  let db: DataSource;
  let service: BriefEventsService;
  let cohort: Cohort;
  let org: Organization;
  let brief: Brief;
  let owner: User;
  let zoom: any;
  let email: any;
  let push: any;
  let input: { title: string; description: string; startAt: string; timezone: string; durationMinutes: number };
  let index = 0;
  const runHost = "atf-" + randomUUID();
  const config = new ConfigService({ email: { fromEmail: "invite@example.test" }, FRONTEND_URL: "http://localhost:3000" });
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["localhost", "127.0.0.1", "postgres"].includes(url.hostname)) throw new Error("A disposable local regression database is required");
    db = new DataSource({ type: "postgres", url: databaseUrl, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")], synchronize: false });
    await db.initialize();
    await db.runMigrations();
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  beforeEach(async () => {
    index++;
    cohort = await db.getRepository(Cohort).save({ name: "Events " + randomUUID() });
    org = await db.getRepository(Organization).save({ name: "Test partner", email: randomUUID() + "@example.test", cohortId: cohort.id, status: OrganizationStatus.APPROVED, isActive: true });
    owner = await db.getRepository(User).save({ email: org.email, role: Role.ORGANIZATION, firstName: "Org", lastName: "Owner" });
    await db.getRepository(OrganizationUser).save({ organizationId: org.id, userId: owner.id, role: OrganizationUserRole.OWNER });
    brief = await newBrief();
    zoom = { hostId: runHost, isReady: () => true, createMeeting: jest.fn(async () => ({ id: randomUUID(), joinUrl: "https://zoom.us/j/123456789" })), updateMeeting: jest.fn(async () => {}), deleteMeeting: jest.fn(async () => {}), getHostUrl: jest.fn(async () => "https://zoom.us/s/123?zak=host-only-secret") };
    // Legacy participant assertions count participant invitations separately from host invitations.
    email = { sendCalendarInvitation: jest.fn(async () => {}) };
    push = { sendToExternalUserIds: jest.fn(async () => ({ success: true })) };
    const notifications = new NotificationsService(db.getRepository(Notification), db.getRepository(NotificationPreference), db.getRepository(PushToken), { sendNotification: jest.fn() } as any, push);
    service = new BriefEventsService(db, zoom, email, notifications, push, config);
    jest.spyOn(service as any, "scheduleSync").mockImplementation(() => {});
    input = { title: "Brief discussion", description: "Review the problem and answer team questions", startAt: new Date(Date.now() + (index * 3 + 40) * 86400000).toISOString(), timezone: "Africa/Accra", durationMinutes: 60 };
  });
  async function newBrief() { return db.getRepository(Brief).save({ title: "Test brief", description: "Description", problemStatement: "Problem", expectedOutcomes: "Outcomes", cohortId: cohort.id, organizationId: org.id, status: BriefStatus.APPROVED }); }
  async function person() { return db.getRepository(Participant).save({ participantId: randomUUID(), email: randomUUID() + "@example.test", firstName: "Test", lastName: "Participant", country: "GH", cohortId: cohort.id, status: ParticipantStatus.READY, onboardingComplete: true }); }
  async function team(briefId = brief.id, status = TeamStatus.ACTIVE) { return db.getRepository(Team).save({ name: "Team " + randomUUID(), inviteCode: randomUUID(), cohortId: cohort.id, briefId, status }); }
  async function member(t: Team, p: Participant, status = TeamMemberStatus.CONFIRMED) { return db.getRepository(TeamMember).save({ teamId: t.id, participantId: p.id, status }); }
  const actor = (p: Participant) => ({ id: p.id, email: p.email, role: "participant", cohortId: p.cohortId });

  it("returns no partner events for an assigned team-created brief without an organization", async () => {
    const sharedBrief = await db.getRepository(Brief).save({ title: "Shared team problem", description: "Description", problemStatement: "Problem", expectedOutcomes: "Outcomes", cohortId: cohort.id, source: "team", shareWithTeams: true, status: BriefStatus.APPROVED });
    const p = await person(); await member(await team(sharedBrief.id), p);
    const empty = { events: [], canManage: false, canHost: false, zoomConfigured: false };
    expect(await service.list(sharedBrief.id, actor(p))).toEqual(empty);
    expect(await service.list(sharedBrief.id, { id: randomUUID(), role: "program_manager" })).toEqual(empty);
    expect(await service.list(sharedBrief.id, { id: randomUUID(), role: "viewer" })).toEqual(empty);
    expect(zoom.createMeeting).not.toHaveBeenCalled();
    expect(email.sendCalendarInvitation).not.toHaveBeenCalled();
  });
  it("keeps event writes and organization access restricted for team-created briefs", async () => {
    const ownBrief = await db.getRepository(Brief).save({ title: "Private team problem", description: "Description", problemStatement: "Problem", expectedOutcomes: "Outcomes", cohortId: cohort.id, source: "team", status: BriefStatus.APPROVED });
    await expect(service.list(ownBrief.id, owner)).rejects.toThrow("another organization");
    await expect(service.list(ownBrief.id, { id: randomUUID(), role: "mentor" })).rejects.toThrow("cannot access brief events");
    await expect(service.create(ownBrief.id, input, { id: randomUUID(), role: "program_manager" })).rejects.toThrow("Brief not found");
    await expect(service.create(ownBrief.id, input, actor(await person()))).rejects.toThrow("Brief not found");
    await expect(service.list(randomUUID(), { id: randomUUID(), role: "program_manager" })).rejects.toThrow("Brief not found");
    expect(zoom.createMeeting).not.toHaveBeenCalled();
    expect(await db.getRepository(BriefEvent).countBy({ briefId: ownBrief.id })).toBe(0);
  });

  it("creates a Zoom event and invites only confirmed members of all assigned active teams", async () => {
    const a = await person(), b = await person(), pending = await person(), unrelated = await person(), disqualified = await person();
    await member(await team(), a); await member(await team(), b);
    await member(await team(), pending, TeamMemberStatus.PENDING);
    await member(await team((await newBrief()).id), unrelated);
    await member(await team(brief.id, TeamStatus.DISQUALIFIED), disqualified);
    const event = await service.create(brief.id, input, owner);
    expect(event).toMatchObject({ title: input.title, status: "scheduled", zoomJoinUrl: "https://zoom.us/j/123456789" });
    expect(event).not.toHaveProperty("zoomHostId");
    await service.syncEvent(event.id);
    expect(email.sendCalendarInvitation.mock.calls.filter(call => call[0] !== org.email).map(call => call[0]).sort()).toEqual([a.email, b.email].sort());
    expect(push.sendToExternalUserIds.mock.calls.map(call => call[0][0]).sort()).toEqual([`participant:${a.id}`, `participant:${b.id}`].sort());
    expect(await db.getRepository(Notification).countBy({ recipientId: a.id })).toBe(1);
    expect((await service.list(brief.id, actor(pending))).events).toEqual([]);
    expect((await service.list(brief.id, actor(unrelated))).events).toEqual([]);
    expect((await service.list(brief.id, actor(a))).events[0].id).toBe(event.id);
    await service.syncEvent(event.id);
    expect(email.sendCalendarInvitation.mock.calls.filter(call => call[0] !== org.email)).toHaveLength(2);
    expect(push.sendToExternalUserIds).toHaveBeenCalledTimes(2);
  });
  it("isolates organizations and denies participant writes and read-only organization members", async () => {
    const stranger = await db.getRepository(User).save({ email: randomUUID() + "@example.test", role: Role.ORGANIZATION });
    await expect(service.list(brief.id, stranger)).rejects.toThrow("another organization");
    await expect(service.create(brief.id, input, actor(await person()))).rejects.toThrow();
    await db.getRepository(OrganizationUser).update({ userId: owner.id }, { role: OrganizationUserRole.MEMBER });
    expect((await service.list(brief.id, owner)).canManage).toBe(false);
    await expect(service.create(brief.id, input, owner)).rejects.toThrow("owners and admins");
    await expect(service.create(brief.id, input, { ...owner, role: "viewer" })).rejects.toThrow("program managers");
    expect(zoom.createMeeting).not.toHaveBeenCalled();
  });
  it("reschedules the same calendar invitation and synchronizes the Zoom meeting", async () => {
    const p = await person(); await member(await team(), p);
    const event = await service.create(brief.id, input, owner);
    await service.syncEvent(event.id);
    const updated = await service.update(event.id, { startAt: new Date(Date.parse(input.startAt) + 86400000).toISOString(), description: "New agenda" }, owner);
    expect(updated.revision).toBe(1);
    await service.syncEvent(event.id);
    expect(zoom.updateMeeting).toHaveBeenCalledTimes(1);
    const originalCalendar = email.sendCalendarInvitation.mock.calls.filter(call => call[0] !== org.email)[0][4];
    const updatedCalendar = email.sendCalendarInvitation.mock.calls.filter(call => call[0] !== org.email)[1][4];
    expect(originalCalendar.content.match(/UID:[^\r]+/)[0]).toBe(updatedCalendar.content.match(/UID:[^\r]+/)[0]);
    expect(updatedCalendar.content).toContain("SEQUENCE:1");
    expect(updatedCalendar.content).toContain("New agenda");
  });
  it("invites newly assigned teams and cancels invitations when participants leave", async () => {
    const old = await person(), fresh = await person();
    await member(await team(), old);
    const event = await service.create(brief.id, input, owner);
    await service.syncEvent(event.id);
    const newTeam = await team((await newBrief()).id); await member(newTeam, fresh);
    await db.getRepository(Team).update(newTeam.id, { briefId: brief.id });
    await db.getRepository(TeamMember).softDelete({ participantId: old.id });
    await service.syncEvent(event.id);
    const calls = email.sendCalendarInvitation.mock.calls.filter(call => call[0] !== org.email);
    expect(calls).toHaveLength(3);
    expect(calls.find(call => call[0] === fresh.email)[4].method).toBe("REQUEST");
    expect(calls.filter(call => call[0] === old.email)[1][4].method).toBe("CANCEL");
    expect((await service.list(brief.id, actor(old))).events).toEqual([]);
    await expect(service.download(event.id, actor(old))).rejects.toThrow();
  });
  it("retries each failed delivery channel without repeating successful email or push deliveries", async () => {
    const p = await person(); await member(await team(), p);
    const event = await service.create(brief.id, input, owner);
    email.sendCalendarInvitation.mockRejectedValueOnce(new Error("Email offline"));
    await service.syncEvent(event.id);
    expect(push.sendToExternalUserIds).toHaveBeenCalledTimes(1);
    expect((await service.list(brief.id, owner)).events[0].deliveryPending).toBe(true);
    await service.syncEvent(event.id);
    expect(email.sendCalendarInvitation.mock.calls.filter(call => call[0] !== org.email)).toHaveLength(2);
    expect(push.sendToExternalUserIds).toHaveBeenCalledTimes(1);
    expect(await db.getRepository(Notification).countBy({ recipientId: p.id })).toBe(1);
    expect((await service.list(brief.id, owner)).events[0].deliveryPending).toBe(false);
  });
  it("retries push independently and honors participant push preferences", async () => {
    const p = await person(); await member(await team(), p);
    const event = await service.create(brief.id, input, owner);
    push.sendToExternalUserIds.mockResolvedValueOnce({ success: false });
    await service.syncEvent(event.id); await service.syncEvent(event.id);
    expect(push.sendToExternalUserIds).toHaveBeenCalledTimes(2);
    expect(email.sendCalendarInvitation.mock.calls.filter(call => call[0] !== org.email)).toHaveLength(1);
    await db.getRepository(NotificationPreference).update({ userId: p.id }, { pushEnabled: false });
    await service.update(event.id, { title: "Updated title" }, owner); await service.syncEvent(event.id);
    expect(push.sendToExternalUserIds).toHaveBeenCalledTimes(2);
    expect(email.sendCalendarInvitation.mock.calls.filter(call => call[0] !== org.email)).toHaveLength(2);
  });
  it("cancels invitations even when Zoom is unavailable, then retries Zoom cancellation", async () => {
    const p = await person(); await member(await team(), p);
    const event = await service.create(brief.id, input, owner); await service.syncEvent(event.id);
    zoom.deleteMeeting.mockRejectedValueOnce(new Error("Zoom unavailable"));
    await service.cancel(event.id, owner); await service.syncEvent(event.id);
    expect(email.sendCalendarInvitation.mock.calls.filter(call => call[0] !== org.email)[1][4].method).toBe("CANCEL");
    expect((await service.list(brief.id, owner)).events[0]).toMatchObject({ status: "cancelled", zoomJoinUrl: null, deliveryPending: true });
    await service.syncEvent(event.id);
    expect(zoom.deleteMeeting).toHaveBeenCalledTimes(2);
    expect(email.sendCalendarInvitation.mock.calls.filter(call => call[0] !== org.email)).toHaveLength(2);
    await expect(service.update(event.id, { title: "Reopen" }, owner)).rejects.toThrow("Cancelled events");
  });
  it("prevents concurrent overlapping meetings in the shared host across different briefs", async () => {
    const other = await newBrief();
    const result = await Promise.allSettled([service.create(brief.id, input, owner), service.create(other.id, input, owner)]);
    expect(result.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(zoom.createMeeting).toHaveBeenCalledTimes(1);
    await expect(service.create(brief.id, { ...input, startAt: new Date(Date.parse(input.startAt) + 3600000).toISOString() }, owner)).resolves.toBeDefined();
  });
  it("cleans up the Zoom meeting when database persistence fails", async () => {
    await expect(service.create(brief.id, { ...input, title: "x".repeat(201) }, owner)).rejects.toThrow();
    expect(zoom.deleteMeeting).toHaveBeenCalledTimes(1);
    expect(await db.getRepository(BriefEvent).countBy({ briefId: brief.id })).toBe(0);
  });
  it("rejects invalid dates, offsets and timezones before creating a Zoom meeting", async () => {
    for (const change of [{ startAt: new Date(0).toISOString() }, { startAt: "2030-01-01T12:00:00" }, { timezone: "Invalid/Zone" }, { durationMinutes: 0 }]) {
      await expect(service.create(brief.id, { ...input, ...change }, owner)).rejects.toThrow();
    }
    expect(zoom.createMeeting).not.toHaveBeenCalled();
  });
  it("does not expose Zoom links or invitation downloads to unassigned participants", async () => {
    const event = await service.create(brief.id, input, owner);
    const p = await person();
    expect((await service.list(brief.id, actor(p))).events).toEqual([]);
    await expect(service.download(event.id, actor(p))).rejects.toThrow();
    expect(await db.getRepository(BriefEventAttendee).countBy({ eventId: event.id })).toBe(0);
  });
  it("authorizes a fresh host link for owners only and keeps it out of persisted events and invitations", async () => {
    const p = await person(); await member(await team(), p);
    const event = await service.create(brief.id, input, owner); await service.syncEvent(event.id);
    await expect(service.start(event.id, actor(p))).rejects.toThrow();
    expect(zoom.getHostUrl).not.toHaveBeenCalled();
    expect(await service.start(event.id, owner)).toEqual({ startUrl: "https://zoom.us/s/123?zak=host-only-secret" });
    await service.start(event.id, owner);
    expect(zoom.getHostUrl).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(await db.getRepository(BriefEvent).findOneBy({ id: event.id }))).not.toContain("host-only-secret");
    expect(JSON.stringify(email.sendCalendarInvitation.mock.calls)).not.toContain("host-only-secret");
    expect(JSON.stringify((await service.list(brief.id, actor(p))).events)).not.toContain("host-only-secret");
    const hostCalendar = (await service.download(event.id, owner)).replace(/\r\n /g, "");
    expect(hostCalendar).toContain(`LOCATION:http://localhost:3000/partners/events/${event.id}/host`);
    expect(hostCalendar).toContain("Start as host:");
    expect(hostCalendar).not.toContain(event.zoomJoinUrl);
    expect(hostCalendar).not.toContain("host-only-secret");
    const attendeeCalendar = await service.download(event.id, actor(p));
    expect(attendeeCalendar).toContain(event.zoomJoinUrl);
    expect(attendeeCalendar).not.toContain(`/partners/events/${event.id}/host`);
    await db.getRepository(OrganizationUser).update({ userId: owner.id }, { role: OrganizationUserRole.MEMBER });
    expect((await service.list(brief.id, owner)).canManage).toBe(false);
    expect((await service.list(brief.id, owner)).canHost).toBe(true);
    await expect(service.start(event.id, owner)).resolves.toHaveProperty("startUrl");
  });
  it("does not grant host access to another partner or to an expired or cancelled event", async () => {
    const event = await service.create(brief.id, input, owner);
    const otherOrg = await db.getRepository(Organization).save({ name: "Another partner", email: randomUUID() + "@example.test", cohortId: cohort.id, status: OrganizationStatus.APPROVED, isActive: true });
    const otherOwner = await db.getRepository(User).save({ email: otherOrg.email, role: Role.ORGANIZATION });
    await db.getRepository(OrganizationUser).save({ organizationId: otherOrg.id, userId: otherOwner.id, role: OrganizationUserRole.OWNER });
    await expect(service.start(event.id, otherOwner)).rejects.toThrow("another organization");
    await service.cancel(event.id, owner);
    await expect(service.start(event.id, owner)).rejects.toThrow("upcoming or ongoing");
    await db.getRepository(BriefEvent).update(event.id, { status: "scheduled", startAt: new Date("2000-01-01T10:00:00Z"), endAt: new Date("2000-01-01T11:00:00Z") });
    await expect(service.start(event.id, owner)).rejects.toThrow("upcoming or ongoing");
    expect(zoom.getHostUrl).not.toHaveBeenCalled();
  });
  it("defers pushes during quiet hours and delivers them later without repeating email", async () => {
    const p = await person(); await member(await team(), p);
    const event = await service.create(brief.id, input, owner);
    const quiet = jest.spyOn((service as any).notifications, "isInQuietHours").mockReturnValue(true);
    await service.syncEvent(event.id);
    expect(email.sendCalendarInvitation.mock.calls.filter(call => call[0] !== org.email)).toHaveLength(1);
    expect(push.sendToExternalUserIds).not.toHaveBeenCalled();
    expect((await service.list(brief.id, owner)).events[0].deliveryPending).toBe(true);
    quiet.mockRestore(); await service.syncEvent(event.id);
    expect(email.sendCalendarInvitation.mock.calls.filter(call => call[0] !== org.email)).toHaveLength(1);
    expect(push.sendToExternalUserIds).toHaveBeenCalledTimes(1);
  });
  it("avoids duplicate deliveries when two application instances synchronize the same event", async () => {
    const p = await person(); await member(await team(), p);
    const event = await service.create(brief.id, input, owner);
    await Promise.all([service.syncEvent(event.id), service.syncEvent(event.id)]);
    expect(email.sendCalendarInvitation.mock.calls.filter(call => call[0] !== org.email)).toHaveLength(1);
    expect(push.sendToExternalUserIds).toHaveBeenCalledTimes(1);
  });
  it("cancels hosted meetings and invitations when the brief is deleted", async () => {
    const p = await person(); await member(await team(), p);
    const event = await service.create(brief.id, input, owner); await service.syncEvent(event.id);
    await db.getRepository(Brief).softDelete(brief.id);
    await service.syncEvent(event.id);
    expect(zoom.deleteMeeting).toHaveBeenCalledTimes(1);
    expect(email.sendCalendarInvitation.mock.calls.filter(call => call[0] !== org.email)[1][4].method).toBe("CANCEL");
    expect((await db.getRepository(BriefEvent).findOneByOrFail({ id: event.id })).status).toBe("cancelled");
  });
  it("keeps scheduling disabled until the shared Zoom account is configured", async () => {
    (service as any).zoom = new ZoomService(new ConfigService());
    expect((await service.list(brief.id, owner)).zoomConfigured).toBe(false);
    await expect(service.create(brief.id, input, owner)).rejects.toThrow("shared ATF Zoom account");
    expect(await db.getRepository(BriefEvent).countBy({ briefId: brief.id })).toBe(0);
  });
  it("staff calendar includes every overlapping event with safe partner/brief details and no table pagination", async () => {
    const startAt = new Date("2030-06-01T00:00:00Z"), endAt = new Date("2030-07-01T00:00:00Z");
    const save = (start: string, values: Partial<BriefEvent> = {}) => db.getRepository(BriefEvent).save({
      briefId: brief.id, title: "Calendar event", description: "Discussion agenda", startAt: new Date(start), endAt: new Date(new Date(start).getTime() + 3600000),
      timezone: "Africa/Accra", durationMinutes: 60, zoomMeetingId: randomUUID(), zoomHostId: runHost, zoomJoinUrl: "https://zoom.us/j/calendar", createdBy: owner.id, ...values,
    });
    const crossing = await save("2030-05-31T23:30:00Z"), onStart = await save(startAt.toISOString());
    const cancelled = await save("2030-06-10T12:00:00Z", { status: "cancelled" });
    const many = await Promise.all(Array.from({ length: 21 }, (_, index) => save(`2030-06-15T${String(index).padStart(2, "0")}:00:00Z`)));
    await save("2030-05-31T23:00:00Z"); // Ends exactly at the range start.
    await save(endAt.toISOString()); // Starts exactly at the exclusive range end.
    const deleted = await save("2030-06-20T12:00:00Z"); await db.getRepository(BriefEvent).softDelete(deleted.id);
    const deletedBrief = await newBrief(); await save("2030-06-21T12:00:00Z", { briefId: deletedBrief.id }); await db.getRepository(Brief).softDelete(deletedBrief.id);
    const otherCohort = await db.getRepository(Cohort).save({ name: "Other calendar cohort" });
    const outside = await db.getRepository(Brief).save({ title: "Other cohort brief", description: "Description", problemStatement: "Problem", expectedOutcomes: "Outcomes", cohortId: otherCohort.id, organizationId: org.id });
    await save("2030-06-22T12:00:00Z", { briefId: outside.id });
    const result = await service.staffCalendar({ cohortId: cohort.id, startAt: startAt.toISOString(), endAt: endAt.toISOString() }, { id: randomUUID(), role: "viewer", cohortId: otherCohort.id });
    expect(result.events.map(event => event.id)).toEqual([crossing.id, onStart.id, cancelled.id, ...many.map(event => event.id)]);
    expect(result.events[0]).toMatchObject({ description: "Discussion agenda", organization: { id: org.id, name: org.name }, brief: { id: brief.id, title: brief.title } });
    expect(result.events.find(event => event.id === cancelled.id)?.zoomJoinUrl).toBeNull();
    for (const field of ["zoomHostId", "zoomMeetingId", "createdBy", "syncError"]) expect(result.events[0]).not.toHaveProperty(field);
    expect(zoom.getHostUrl).not.toHaveBeenCalled();
    expect(email.sendCalendarInvitation).not.toHaveBeenCalled();
  });

  it("staff calendar filters by partner name and excludes deleted partners", async () => {
    const first = await service.create(brief.id, input, owner);
    const another = await db.getRepository(Organization).save({ name: "Different calendar partner", email: randomUUID() + "@example.test", cohortId: cohort.id, status: OrganizationStatus.APPROVED });
    const anotherBrief = await db.getRepository(Brief).save({ title: "Another brief", description: "Description", problemStatement: "Problem", expectedOutcomes: "Outcomes", cohortId: cohort.id, organizationId: another.id });
    await db.getRepository(BriefEvent).save({ briefId: anotherBrief.id, title: "Other event", description: "Other discussion", startAt: new Date(input.startAt), endAt: new Date(new Date(input.startAt).getTime() + 3600000), durationMinutes: 60, timezone: input.timezone, zoomMeetingId: randomUUID(), zoomHostId: runHost, zoomJoinUrl: "https://zoom.us/j/other", createdBy: owner.id });
    const query = { cohortId: cohort.id, startAt: new Date(new Date(input.startAt).getTime() - 86400000).toISOString(), endAt: new Date(new Date(input.startAt).getTime() + 86400000).toISOString() };
    expect((await service.staffCalendar(query, { id: owner.id, role: "program_manager" })).events).toHaveLength(2);
    expect((await service.staffCalendar({ ...query, search: "TEST PARTNER" }, { id: owner.id, role: "evaluator" })).events.map(event => event.id)).toEqual([first.id]);
    await db.getRepository(Organization).softDelete(org.id);
    expect((await service.staffCalendar({ ...query, search: "Test partner" }, { id: owner.id, role: "evaluator" })).events).toEqual([]);
  });

  it("allows a brief's main contact to host through a member login without granting event-management rights", async () => {
    const emailAddress = randomUUID() + "@example.test";
    const primary = { name: "Brief main contact", email: emailAddress, role: "Research lead" };
    await db.transaction(manager => saveBriefContacts(manager, brief, primary));
    const memberUser = await db.getRepository(User).findOneByOrFail({ email: emailAddress });
    expect(await db.getRepository(OrganizationUser).findOneBy({ organizationId: org.id, userId: memberUser.id })).toMatchObject({ role: OrganizationUserRole.MEMBER, isPrimary: false });
    const event = await service.create(brief.id, input, owner);
    expect(await service.list(brief.id, memberUser)).toMatchObject({ canManage: false, canHost: true, host: { name: primary.name, email: emailAddress, source: "brief" } });
    expect((await service.list(brief.id, owner)).canHost).toBe(false);
    await expect(service.start(event.id, memberUser)).resolves.toHaveProperty("startUrl");
    await expect(service.start(event.id, owner)).rejects.toThrow("designated host");
    await expect(service.create(brief.id, input, memberUser)).rejects.toThrow("owners and admins");
    await expect(service.update(event.id, { title: "Unauthorized edit" }, memberUser)).rejects.toThrow("owners and admins");
    const otherBrief = await newBrief();
    expect((await service.list(otherBrief.id, memberUser)).canHost).toBe(false);
    await service.syncEvent(event.id);
    const hostMail = email.sendCalendarInvitation.mock.calls.find(call => call[0] === emailAddress);
    expect(hostMail[3]).toContain("designated host");
    expect(hostMail[3]).toContain(`/partners/events/${event.id}/host`);
    expect(hostMail[2]).toContain(`href="http://localhost:3000/partners/events/${event.id}/host"`);
    expect(hostMail[3]).not.toContain("host-only-secret");
    const hostCalendar = hostMail[4].content.replace(/\r\n /g, "");
    expect(hostCalendar).toContain("METHOD:REQUEST");
    expect(hostCalendar).toContain(`LOCATION:http://localhost:3000/partners/events/${event.id}/host`);
    expect(hostCalendar).not.toContain(event.zoomJoinUrl);
    const otherPartnerCalendar = await service.download(event.id, owner);
    expect(otherPartnerCalendar).toContain(event.zoomJoinUrl);
    expect(otherPartnerCalendar).not.toContain(`/partners/events/${event.id}/host`);
  });

  it("reassigns host invitations and falls back to the partner contact when the brief main contact is cleared", async () => {
    const first = { name: "First host", email: randomUUID() + "@example.test" }, second = { name: "Second host", email: randomUUID() + "@example.test" };
    await db.transaction(manager => saveBriefContacts(manager, brief, first));
    const event = await service.create(brief.id, input, owner);
    await service.syncEvent(event.id);
    await db.transaction(manager => saveBriefContacts(manager, brief, second));
    const previousHost = await db.getRepository(User).findOneByOrFail({ email: first.email });
    await expect(service.start(event.id, previousHost)).rejects.toThrow("designated host");
    const currentHost = await db.getRepository(User).findOneByOrFail({ email: second.email });
    await expect(service.start(event.id, currentHost)).resolves.toHaveProperty("startUrl");
    await service.syncEvent(event.id);
    const oldMails = email.sendCalendarInvitation.mock.calls.filter(call => call[0] === first.email);
    expect(oldMails).toHaveLength(2);
    expect(oldMails[1][4].content).toContain("METHOD:CANCEL");
    expect(email.sendCalendarInvitation.mock.calls.filter(call => call[0] === second.email)).toHaveLength(1);
    await db.transaction(manager => saveBriefContacts(manager, brief, null));
    expect(await db.getRepository(BriefContact).countBy({ briefId: brief.id, isPrimary: true })).toBe(0);
    expect(await service.list(brief.id, owner)).toMatchObject({ canHost: true, host: { email: org.email, source: "partner" } });
    await service.syncEvent(event.id);
    expect(email.sendCalendarInvitation.mock.calls.filter(call => call[0] === org.email)).toHaveLength(1);
    await service.syncEvent(event.id);
    expect(email.sendCalendarInvitation.mock.calls.filter(call => call[0] === org.email)).toHaveLength(1);
  });

});
