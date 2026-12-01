import "reflect-metadata";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import * as path from "path";
import { Organization, OrganizationStatus, OrganizationUser } from "@/database/entities/organization.entity";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { User, Role } from "@/database/entities/user.entity";
import { Vertical } from "@/database/entities/vertical.entity";
import { OrganizationsService } from "@/modules/organizations/organizations.service";
import { PartnerInvitesService } from "@/modules/organizations/partner-invites.service";
import { PartnerInvitesProcessor } from "@/modules/organizations/partner-invites.processor";
import { PartnerOnboardingStatus } from "@/modules/organizations/partner-onboarding";

const databaseUrl = process.env.ACMP_TEST_DATABASE_URL;
(databaseUrl ? describe : describe.skip)("Partner invitation eligibility and delivery", () => {
  let db: DataSource;
  let cohort: Cohort;
  let service: OrganizationsService;
  let email: { sendOrganizationInvite: jest.Mock; requireDeliveryConfiguration: jest.Mock };
  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(url.pathname) || !["localhost", "127.0.0.1", "postgres"].includes(url.hostname)) throw new Error("A disposable local regression database is required");
    db = new DataSource({ type: "postgres", url: databaseUrl, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")], synchronize: false });
    await db.initialize();
    await db.runMigrations();
    cohort = await db.getRepository(Cohort).save({ name: "Partner invitation regression", status: CohortStatus.ACTIVE });
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  beforeEach(() => {
    email = { sendOrganizationInvite: jest.fn(async () => true), requireDeliveryConfiguration: jest.fn() };
    service = new OrganizationsService(db.getRepository(Organization), db.getRepository(OrganizationUser), db.getRepository(User), db.getRepository(Vertical), email as any);
  });
  const fixture = (values: Partial<Organization> = {}) => db.getRepository(Organization).save({ name: "Partner", email: `${randomUUID()}@example.test`, status: OrganizationStatus.APPROVED, isActive: true, cohortId: cohort.id, ...values });
  const queue = () => ({ add: jest.fn(async (_name: string, _data: any) => ({ id: randomUUID() })) });

  it("uses the same country aliases, cohort and search for paginated lists, summary counts and approved invitation batches", async () => {
    const scoped = await db.getRepository(Cohort).save({ name: "Country filter cohort", status: CohortStatus.ACTIVE });
    const values = { cohortId: scoped.id, name: "Country partner" };
    const approved = await fixture({ ...values, country: "Ghana" });
    const code = await fixture({ ...values, country: " gh " });
    await fixture({ ...values, country: "GH", status: OrganizationStatus.PENDING });
    await fixture({ ...values, country: "GHANA", status: OrganizationStatus.REJECTED });
    await fixture({ ...values, country: "Ghana", isActive: false });
    await fixture({ ...values, country: "Kenya" });
    await fixture({ ...values, country: "Ghana", name: "Unrelated" });
    await fixture({ country: "Ghana", name: values.name });
    const removed = await fixture({ ...values, country: "GH" });
    await db.getRepository(Organization).softDelete(removed.id);
    const filters = { cohortId: scoped.id, country: "GH", search: "Country" };
    expect(await service.findAll({ ...filters, page: 2, limit: 2 })).toMatchObject({ total: 5, totalPages: 3, data: expect.any(Array) });
    expect((await service.findAll({ ...filters, status: OrganizationStatus.PENDING })).data).toHaveLength(1);
    for (const country of ["GH", "ghana", " Ghana "]) expect(await service.getStatistics({ ...filters, country })).toEqual({ total: 5, pending: 1, approved: 3, rejected: 1, onboarded: 0, notOnboarded: 5 });
    expect((await service.findAll({ ...filters, country: "Gha%" })).total).toBe(0);
    expect((await service.findAll({ ...filters, country: "Ghana' OR 1=1 --" })).total).toBe(0);
    const batches = queue();
    const invites = new PartnerInvitesService(db.getRepository(Organization), batches as any, email as any);
    expect(await invites.resendEligible(filters, randomUUID())).toMatchObject({ total: 2 });
    expect(batches.add.mock.calls[0][1].organizationIds.sort()).toEqual([approved.id, code.id].sort());
    expect(email.sendOrganizationInvite).not.toHaveBeenCalled();
  });

  it("reports actual partner sign-ins for legacy main accounts and linked contacts without counting imports or approvals", async () => {
    const scoped = await db.getRepository(Cohort).save({ name: "Portal access cohort", status: CohortStatus.ACTIVE });
    const main = await fixture({ cohortId: scoped.id });
    const linked = await fixture({ cohortId: scoped.id });
    const untouched = await fixture({ cohortId: scoped.id });
    const first = new Date("2026-11-20T10:00:00Z"), latest = new Date("2026-12-01T12:00:00Z");
    const accounts = db.getRepository(User), links = db.getRepository(OrganizationUser);
    await accounts.save({ email: main.email.toUpperCase(), role: Role.ORGANIZATION, isActive: true, lastLoginAt: first });
    // An approved partner account that has never signed in remains not onboarded.
    const untouchedAccount = await accounts.save({ email: untouched.email, role: Role.ORGANIZATION, isActive: true });
    for (const lastLoginAt of [first, latest]) {
      const contact = await accounts.save({ email: `${randomUUID()}@example.test`, role: Role.ORGANIZATION, isActive: true, lastLoginAt });
      await links.save({ organizationId: linked.id, userId: contact.id });
    }
    const filters = { cohortId: scoped.id };
    const rows = (await service.findAll(filters)).data;
    expect(rows.find(row => row.id === main.id)).toMatchObject({ onboardingStatus: "onboarded", lastLoginAt: first });
    expect(rows.find(row => row.id === linked.id)).toMatchObject({ onboardingStatus: "onboarded", lastLoginAt: latest });
    expect(await service.findOneForStaff(untouched.id)).toMatchObject({ onboardingStatus: "not_onboarded", lastLoginAt: null });
    expect(await service.getStatistics(filters)).toMatchObject({ total: 3, onboarded: 2, notOnboarded: 1 });
    expect((await service.findAll({ ...filters, onboarding: PartnerOnboardingStatus.ONBOARDED, limit: 1, page: 2 }))).toMatchObject({ total: 2, totalPages: 2, data: [expect.objectContaining({ onboardingStatus: "onboarded" })] });
    expect(await service.getStatistics({ ...filters, onboarding: PartnerOnboardingStatus.NOT_ONBOARDED })).toMatchObject({ total: 1, onboarded: 0, notOnboarded: 1 });
    expect(await service.getStatistics({ ...filters, onboarding: PartnerOnboardingStatus.ONBOARDED })).toMatchObject({ total: 2, onboarded: 2, notOnboarded: 0 });
    const jobs = queue(), invites = new PartnerInvitesService(db.getRepository(Organization), jobs as any, email as any);
    await invites.resendEligible({ ...filters, onboarding: PartnerOnboardingStatus.NOT_ONBOARDED }, randomUUID());
    expect(jobs.add.mock.calls[0][1].organizationIds).toEqual([untouched.id]);
    expect(email.sendOrganizationInvite).not.toHaveBeenCalled();
    await accounts.update(untouchedAccount.id, { lastLoginAt: latest });
    expect(await service.findOneForStaff(untouched.id)).toMatchObject({ onboardingStatus: "onboarded", lastLoginAt: latest });
    expect((await service.findAll({ ...filters, onboarding: PartnerOnboardingStatus.NOT_ONBOARDED })).total).toBe(0);
  });

  it("excludes unrelated roles, deleted accounts and removed contact links, and keeps prior access after deactivation", async () => {
    const scoped = await db.getRepository(Cohort).save({ name: "Portal relationship boundaries", status: CohortStatus.ACTIVE });
    const wrongRole = await fixture({ cohortId: scoped.id });
    const deletedAccount = await fixture({ cohortId: scoped.id });
    const removedLink = await fixture({ cohortId: scoped.id });
    const deactivated = await fixture({ cohortId: scoped.id, isActive: false });
    const accounts = db.getRepository(User), links = db.getRepository(OrganizationUser), lastLoginAt = new Date();
    await accounts.save({ email: wrongRole.email, role: Role.PROGRAM_MANAGER, lastLoginAt });
    const deleted = await accounts.save({ email: deletedAccount.email, role: Role.ORGANIZATION, lastLoginAt });
    await accounts.softDelete(deleted.id);
    const contact = await accounts.save({ email: `${randomUUID()}@example.test`, role: Role.ORGANIZATION, lastLoginAt });
    const link = await links.save({ organizationId: removedLink.id, userId: contact.id });
    await links.softDelete(link.id);
    await accounts.save({ email: deactivated.email, role: Role.ORGANIZATION, isActive: false, lastLoginAt });
    const filters = { cohortId: scoped.id, onboarding: PartnerOnboardingStatus.ONBOARDED };
    expect((await service.findAll(filters)).data.map(row => row.id)).toEqual([deactivated.id]);
    expect(await service.getStatistics(filters)).toMatchObject({ total: 1, onboarded: 1 });
  });

  it("bulk approves pending partners with staff attribution, owner access and unchanged existing credentials", async () => {
    const first = await fixture({ status: OrganizationStatus.PENDING }), second = await fixture({ status: OrganizationStatus.PENDING });
    const existing = await db.getRepository(User).save({ email: second.email, role: Role.ORGANIZATION, isActive: true, passwordHash: "existing-password-hash" });
    const actor = randomUUID();
    expect(await service.bulkApprove([first.id, second.id], actor)).toEqual({ approvedCount: 2, organizationIds: [first.id, second.id] });
    for (const org of [first, second]) {
      expect(await db.getRepository(Organization).findOneByOrFail({ id: org.id })).toMatchObject({ status: OrganizationStatus.APPROVED, approvedBy: actor, approvedAt: expect.any(Date) });
      const user = await db.getRepository(User).findOneByOrFail({ email: org.email });
      expect(await db.getRepository(OrganizationUser).findOneByOrFail({ organizationId: org.id, userId: user.id })).toMatchObject({ role: "owner", isPrimary: true });
    }
    expect((await db.getRepository(User).findOneOrFail({ where: { id: existing.id }, select: { passwordHash: true } })).passwordHash).toBe("existing-password-hash");
    expect(email.sendOrganizationInvite).not.toHaveBeenCalled();
    await expect(service.bulkApprove([first.id], actor)).rejects.toThrow("Only pending");
  });

  it("rejects stale or ineligible bulk approval selections without approving any partner", async () => {
    const pending = await fixture({ status: OrganizationStatus.PENDING });
    const approved = await fixture(), rejected = await fixture({ status: OrganizationStatus.REJECTED });
    const inactive = await fixture({ status: OrganizationStatus.PENDING, isActive: false }), deleted = await fixture({ status: OrganizationStatus.PENDING });
    await db.getRepository(Organization).softDelete(deleted.id);
    for (const id of [approved.id, rejected.id, inactive.id, deleted.id, randomUUID()]) {
      await expect(service.bulkApprove([pending.id, id], randomUUID())).rejects.toThrow("Only pending");
      expect((await db.getRepository(Organization).findOneByOrFail({ id: pending.id })).status).toBe(OrganizationStatus.PENDING);
      expect(await db.getRepository(User).countBy({ email: pending.email })).toBe(0);
    }
  });

  it("rolls back all approvals and new accounts when a later partner email conflicts with a staff account", async () => {
    const first = await fixture({ id: "10000000-0000-4000-8000-000000000001", status: OrganizationStatus.PENDING });
    const second = await fixture({ id: "10000000-0000-4000-8000-000000000002", status: OrganizationStatus.PENDING });
    await db.getRepository(User).save({ email: second.email, role: Role.PROGRAM_MANAGER, isActive: true });
    await expect(service.bulkApprove([first.id, second.id], randomUUID())).rejects.toThrow("different account");
    expect(await db.getRepository(User).countBy({ email: first.email })).toBe(0);
    expect(await db.getRepository(OrganizationUser).countBy({ organizationId: first.id })).toBe(0);
    for (const org of [first, second]) expect((await db.getRepository(Organization).findOneByOrFail({ id: org.id })).status).toBe(OrganizationStatus.PENDING);
  });

  it("rejects pending, rejected, inactive, deleted and missing selections atomically", async () => {
    const approved = await fixture(), pending = await fixture({ status: OrganizationStatus.PENDING }), rejected = await fixture({ status: OrganizationStatus.REJECTED }), inactive = await fixture({ isActive: false }), deleted = await fixture();
    await db.getRepository(Organization).softDelete(deleted.id);
    const jobs = queue(), bulk = new PartnerInvitesService(db.getRepository(Organization), jobs as any, email as any);
    for (const id of [pending.id, rejected.id, inactive.id, deleted.id, randomUUID()]) await expect(bulk.resendSelected([approved.id, id], "manager")).rejects.toThrow("Only approved");
    expect(jobs.add).not.toHaveBeenCalled();
    expect(await bulk.resendSelected([approved.id], "manager")).toMatchObject({ total: 1 });
  });

  it("selects all eligible partners by cohort, name search and country across pages", async () => {
    const marker = randomUUID(), first = await fixture({ name: marker, country: "GH" }), second = await fixture({ name: marker, country: "GH" });
    await fixture({ name: marker, country: "NG" });
    await fixture({ name: marker, country: "GH", status: OrganizationStatus.PENDING });
    await fixture({ name: marker, country: "GH", isActive: false });
    const deleted = await fixture({ name: marker, country: "GH" });
    await db.getRepository(Organization).softDelete(deleted.id);
    const other = await db.getRepository(Cohort).save({ name: "Other partner cohort", status: CohortStatus.ACTIVE });
    await fixture({ name: marker, country: "GH", cohortId: other.id });
    const jobs = queue(), bulk = new PartnerInvitesService(db.getRepository(Organization), jobs as any, email as any);
    expect(await bulk.resendEligible({ cohortId: cohort.id, search: marker, country: "GH" }, "manager")).toMatchObject({ total: 2 });
    expect(jobs.add.mock.calls[0][1].organizationIds.sort()).toEqual([first.id, second.id].sort());
    expect(await bulk.resendEligible({ cohortId: cohort.id, search: marker }, "manager")).toMatchObject({ total: 3 });
  });

  it("single and legacy bulk endpoints cannot invite ineligible partners", async () => {
    const approved = await fixture(), pending = await fixture({ status: OrganizationStatus.PENDING }), rejected = await fixture({ status: OrganizationStatus.REJECTED }), inactive = await fixture({ isActive: false });
    for (const item of [pending, rejected, inactive]) await expect(service.sendInvite(item.id)).rejects.toThrow("approved, active");
    expect(await service.bulkSendInvites([approved.id, pending.id, randomUUID()])).toMatchObject({ totalProcessed: 3, successCount: 1, failureCount: 2 });
    expect(email.sendOrganizationInvite).toHaveBeenCalledTimes(1);
    expect(email.sendOrganizationInvite).toHaveBeenCalledWith(approved.name, approved.email, undefined, true);
  });

  it("worker uses current email without changing credentials and skips deactivated recipients", async () => {
    const partner = await fixture(), corrected = `${randomUUID()}@example.test`;
    await db.getRepository(Organization).update(partner.id, { email: corrected });
    const user = await db.getRepository(User).save({ email: corrected, role: Role.ORGANIZATION, isActive: true, passwordHash: "unchanged-test-hash" });
    const worker = new PartnerInvitesProcessor(db.getRepository(Organization), service);
    const job = { data: { organizationIds: [partner.id], requestedBy: "manager" }, progress: 0, updateProgress: jest.fn() } as any;
    expect(await worker.process(job)).toMatchObject({ sent: 1, skipped: 0 });
    expect(email.sendOrganizationInvite).toHaveBeenCalledWith(partner.name, corrected, undefined, true);
    expect((await db.getRepository(User).findOneOrFail({ where: { id: user.id }, select: { passwordHash: true } })).passwordHash).toBe("unchanged-test-hash");
    await db.getRepository(Organization).update(partner.id, { isActive: false });
    expect(await worker.process(job)).toMatchObject({ sent: 0, skipped: 1 });
    expect(email.sendOrganizationInvite).toHaveBeenCalledTimes(1);
  });
});
