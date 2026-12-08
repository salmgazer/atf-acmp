import "reflect-metadata";
import { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { lastValueFrom, of } from "rxjs";
import { AuthController } from "@/auth/auth.controller";
import { ParticipantViewsController, EndParticipantViewController } from "@/auth/participant-view.controller";
import { UploadService } from "../services/upload.service";
import { SafeContentInterceptor } from "./safe-content.interceptor";

describe("Credential redaction at the HTTP response boundary", () => {
  const response = {
    accessToken: "issued-access", refreshToken: "issued-refresh", passwordHash: "never-return",
    user: { id: "user", accessToken: "nested-access", refresh_token: "nested-refresh", privateKey: "private", password: "password" },
    content: "<p onclick='bad()'><strong>Keep formatting</strong><script>bad()</script></p>",
  };
  async function filter(controller: any, handler: any) {
    const uploads = { signResponseUrls: jest.fn(async value => value) };
    const interceptor = new SafeContentInterceptor(uploads as unknown as UploadService, new Reflector());
    const context = { getClass: () => controller, getHandler: () => handler, switchToHttp: () => ({ getRequest: () => ({}) }) } as ExecutionContext;
    const filtered = await lastValueFrom(interceptor.intercept(context, { handle: () => of(response) }));
    expect(filtered.passwordHash).toBeUndefined();
    expect(filtered.user).toEqual({ id: "user" });
    expect(filtered.content).toBe("<p><strong>Keep formatting</strong></p>");
    expect(uploads.signResponseUrls).toHaveBeenCalledWith(filtered);
    return filtered;
  }

  it("preserves only the access token issued by the staff participant-view start route", async () => {
    const result = await filter(ParticipantViewsController, ParticipantViewsController.prototype.start);
    expect(result.accessToken).toBe("issued-access");
    expect(result.refreshToken).toBeUndefined();
  });
  it("preserves normal login credentials while redacting all nested credentials", async () => {
    const result = await filter(AuthController, AuthController.prototype.login);
    expect(result.accessToken).toBe("issued-access");
    expect(result.refreshToken).toBe("issued-refresh");
  });
  it("does not exempt the participant-view end route from credential redaction", async () => {
    const result = await filter(EndParticipantViewController, EndParticipantViewController.prototype.end);
    expect(result.accessToken).toBeUndefined(); expect(result.refreshToken).toBeUndefined();
  });
  it("does not grant credential exemptions based on a controller class name", async () => {
    const OtherController = class AuthController { read() {} };
    const result = await filter(OtherController, OtherController.prototype.read);
    expect(result.accessToken).toBeUndefined(); expect(result.refreshToken).toBeUndefined();
  });
});
