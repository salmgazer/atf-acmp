import "reflect-metadata";
import { Reflector } from "@nestjs/core";
import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { Role } from "@/database/entities/user.entity";
import { RolesGuard } from "@/auth/guards/roles.guard";
import { AdminAnnouncementsController, AnnouncementsController } from "./announcements.controller";
import { CreateAnnouncementDto, UpdateAnnouncementDto } from "./dto/announcement.dto";

const guard = new RolesGuard(new Reflector());
function context(controller: any, handler: string, role: Role): any {
  return { getClass: () => controller, getHandler: () => controller.prototype[handler], switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }) };
}

describe("Official announcement API permissions and validation", () => {
  it.each([Role.SUPER_ADMIN, Role.PROGRAM_MANAGER])("allows %s to create, preview and publish", role => {
    for (const handler of ["create", "preview", "publish", "update", "delete", "archive"]) expect(guard.canActivate(context(AdminAnnouncementsController, handler, role))).toBe(true);
  });
  it.each([Role.VIEWER, Role.EVALUATOR, Role.PARTICIPANT, Role.MENTOR, Role.ORGANIZATION])("rejects publishing by %s", role => {
    for (const handler of ["create", "preview", "publish", "update", "delete", "archive"]) expect(() => guard.canActivate(context(AdminAnnouncementsController, handler, role))).toThrow("Access denied");
  });
  it("restricts each feed to its portal and excludes staff from recipient read receipts", () => {
    expect(guard.canActivate(context(AnnouncementsController, "getParticipantAnnouncements", Role.PARTICIPANT))).toBe(true);
    expect(() => guard.canActivate(context(AnnouncementsController, "getParticipantAnnouncements", Role.MENTOR))).toThrow();
    expect(() => guard.canActivate(context(AnnouncementsController, "markAsRead", Role.PROGRAM_MANAGER))).toThrow();
  });
  it("derives participant identity from authentication and ignores a requested foreign cohort", async () => {
    const service = { feed: jest.fn().mockResolvedValue({ data: [] }) };
    const controller = new AnnouncementsController(service as any);
    await controller.getParticipantAnnouncements({ cohortId: "forged-cohort", limit: 10, offset: 20 }, { id: "database-id", participantId: "external-code", role: Role.PARTICIPANT });
    expect(service.feed).toHaveBeenCalledWith({ id: "database-id", type: "participant" }, 10, 20);
  });
  it("rejects oversized messages and duplicate or oversized audience lists", async () => {
    const invalid = plainToInstance(CreateAnnouncementDto, { title: "Update", content: "x".repeat(30001), cohortId: "599653e3-5625-4d6b-b700-018259e3bb11", audienceValue: Array(501).fill("599653e3-5625-4d6b-b700-018259e3bb11") });
    const errors = await validate(invalid);
    expect(errors.map(e => e.property)).toEqual(expect.arrayContaining(["content", "audienceValue"]));
    expect(await validate(plainToInstance(UpdateAnnouncementDto, { scheduledAt: null }))).toHaveLength(0);
  });
});
