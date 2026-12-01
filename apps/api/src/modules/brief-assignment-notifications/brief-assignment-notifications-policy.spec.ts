import "reflect-metadata";
import { Reflector } from "@nestjs/core";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { RolesGuard } from "@/auth/guards/roles.guard";
import { Role } from "@/database/entities/user.entity";
import { BriefAssignmentNotificationsController, SendAssignmentNotificationsDto } from "./brief-assignment-notifications.controller";

const guard = new RolesGuard(new Reflector());
function context(role: Role, handler: "preview" | "send"): any {
  return { getClass: () => BriefAssignmentNotificationsController, getHandler: () => BriefAssignmentNotificationsController.prototype[handler], switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }) };
}
describe("Brief assignment historical notification permissions", () => {
  it.each([Role.SUPER_ADMIN, Role.PROGRAM_MANAGER])("allows %s to preview and queue notices", role => {
    expect(guard.canActivate(context(role, "preview"))).toBe(true); expect(guard.canActivate(context(role, "send"))).toBe(true);
  });
  it.each([Role.VIEWER, Role.EVALUATOR, Role.PARTICIPANT, Role.ORGANIZATION, Role.MENTOR])("denies retrospective notification sends by %s", role => {
    expect(() => guard.canActivate(context(role, "preview"))).toThrow(); expect(() => guard.canActivate(context(role, "send"))).toThrow();
  });
  it("requires the exact preview fingerprint shape", async () => {
    expect(await validate(plainToInstance(SendAssignmentNotificationsDto, { snapshot: "a".repeat(64) }))).toHaveLength(0);
    expect((await validate(plainToInstance(SendAssignmentNotificationsDto, { snapshot: "arbitrary" }))).length).toBeGreaterThan(0);
  });
});
