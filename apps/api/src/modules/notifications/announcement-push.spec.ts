import { ConfigService } from "@nestjs/config";
import { randomUUID } from "crypto";
import { NotificationType, NotificationRecipientType, NotificationPriority } from "@/database/entities/notification.entity";
import { NotificationsService } from "./notifications.service";
import { OneSignalService } from "./onesignal.service";

describe("Durable announcement push delivery", () => {
  const dto = { recipientId: randomUUID(), recipientType: NotificationRecipientType.PARTICIPANT, type: NotificationType.ANNOUNCEMENT, title: "Official update", body: "Programme news", actionUrl: "https://portal.example.test/participant/announcements", priority: NotificationPriority.HIGH };
  const id = randomUUID();
  let service: NotificationsService, repo: any, prefs: any, push: any;
  beforeEach(() => {
    repo = { findOneBy: jest.fn(), create: jest.fn(value => value), update: jest.fn() };
    prefs = { findOne: jest.fn().mockResolvedValue({ inAppEnabled: true, pushEnabled: true }) };
    push = { isConfigured: () => true, sendToExternalUserIds: jest.fn().mockResolvedValue({ success: true, recipients: 1 }) };
    service = new NotificationsService(repo, prefs, {} as any, {} as any, push);
  });
  it.each([NotificationType.ANNOUNCEMENT, NotificationType.BRIEF_SELECTED])("pushes %s independently when in-app messages are disabled with a stable provider key", async type => {
    prefs.findOne.mockResolvedValue({ inAppEnabled: false, pushEnabled: true });
    expect(await service.deliverQueuedPush(id, { ...dto, type })).toBe("sent");
    expect(push.sendToExternalUserIds).toHaveBeenCalledWith([`participant:${dto.recipientId}`], expect.objectContaining({ idempotencyKey: id, url: dto.actionUrl }));
  });
  it("does not resend successful notifications and respects disabled push", async () => {
    repo.findOneBy.mockResolvedValue({ ...dto, id, pushSent: true });
    expect(await service.deliverQueuedPush(id, dto)).toBe("sent");
    expect(push.sendToExternalUserIds).not.toHaveBeenCalled();
    repo.findOneBy.mockResolvedValue({ ...dto, id, pushSent: false });
    prefs.findOne.mockResolvedValue({ pushEnabled: false });
    expect(await service.deliverQueuedPush(id, dto)).toBe("skipped");
    expect(push.sendToExternalUserIds).not.toHaveBeenCalled();
  });
  it("retains the retry job during quiet hours or provider failures", async () => {
    jest.spyOn(service, "isInQuietHours").mockReturnValue(true);
    expect(await service.deliverQueuedPush(id, dto)).toBe("deferred");
    expect(push.sendToExternalUserIds).not.toHaveBeenCalled();
    jest.spyOn(service, "isInQuietHours").mockReturnValue(false);
    push.sendToExternalUserIds.mockResolvedValue({ success: false, errors: ["Temporary provider failure"] });
    expect(await service.deliverQueuedPush(id, dto)).toBe("deferred");
  });
  it("includes the idempotency key in the OneSignal request", async () => {
    const provider = new OneSignalService(new ConfigService({ ONESIGNAL_APP_ID: "test-app", ONESIGNAL_REST_API_KEY: "not-a-real-key" }));
    const fetch = jest.spyOn(global, "fetch").mockResolvedValue({ ok: true, json: async () => ({ id: "synthetic-notification", recipients: 1 }) } as Response);
    try {
      await provider.sendToExternalUserIds(["participant:synthetic"], { title: "Update", body: "News", idempotencyKey: id });
      expect(JSON.parse(fetch.mock.calls[0][1]!.body as string).idempotency_key).toBe(id);
    } finally { fetch.mockRestore(); }
  });
});
