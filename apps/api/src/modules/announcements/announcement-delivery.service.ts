import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";
import { Announcement } from "@/database/entities/announcement.entity";
import { NotificationPriority, NotificationRecipientType, NotificationType } from "@/database/entities/notification.entity";
import { NotificationsService } from "../notifications/notifications.service";
import { withParticipantQueueLock } from "../participants/participant-queue-lock";
import { AnnouncementsService, AnnouncementRecipient } from "./announcements.service";

@Injectable()
export class AnnouncementDeliveryService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AnnouncementDeliveryService.name);
  private processing = false;
  constructor(private readonly db: DataSource, private readonly announcements: AnnouncementsService, private readonly notifications: NotificationsService, private readonly config: ConfigService = new ConfigService()) {}
  onApplicationBootstrap() { void this.processDue(); }

  @Interval(30000)
  async processDue(now = new Date()) {
    if (this.processing) return;
    this.processing = true;
    try {
      await withParticipantQueueLock(this.db, "official-announcement-delivery", async manager => {
        await this.announcements.publishScheduledAnnouncements(now);
        const jobs = await manager.query("SELECT * FROM announcement_deliveries WHERE status='pending' AND due_at<=$1 ORDER BY due_at,id LIMIT 100", [now]);
        for (const job of jobs) {
          const recipient: AnnouncementRecipient = { id: job.recipient_id, type: job.recipient_type };
          const item = await manager.findOneBy(Announcement, { id: job.announcement_id });
          if (!item || item.status !== "published") {
            await manager.query("UPDATE announcement_deliveries SET status='cancelled' WHERE id=$1", [job.id]);
            continue;
          }
          // Changed membership, account state or audience must revoke pending delivery.
          try { await this.announcements.visibleOne(item.id, recipient); }
          catch (error) {
            if (error.getStatus?.() !== 404) throw error;
            await manager.query("UPDATE announcement_deliveries SET status='cancelled' WHERE id=$1", [job.id]);
            continue;
          }
          if (job.attempts >= 500) { await manager.query("UPDATE announcement_deliveries SET status='failed' WHERE id=$1", [job.id]); continue; }
          await manager.query("UPDATE announcement_deliveries SET attempts=attempts+1,due_at=$2 WHERE id=$1", [job.id, new Date(now.getTime() + 5 * 60_000)]);
          try {
            // A stable notification UUID prevents duplicate in-app notices after restarts.
            const portal = recipient.type === "organization" ? "partners" : recipient.type;
            const root = this.config.get<string>("FRONTEND_URL", "https://build.atfchallenge.org").replace(/\/+$/, "");
            const dto = { recipientId: recipient.id, recipientType: recipient.type as NotificationRecipientType, type: NotificationType.ANNOUNCEMENT, title: item.title, body: item.content.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200), data: { announcementId: item.id }, actionUrl: `${root}/${portal}/announcements?id=${item.id}`, priority: NotificationPriority.HIGH };
            await this.notifications.create(dto, { id: job.id, sendPush: false });
            const push = await this.notifications.deliverQueuedPush(job.id, dto);
            if (push !== "deferred") await manager.query("UPDATE announcement_deliveries SET status='sent' WHERE id=$1", [job.id]);
          } catch { this.logger.warn("Announcement notification deferred; its delivery record remains in PostgreSQL"); }
        }
      });
    } catch { this.logger.warn("Announcement publishing/delivery deferred; durable records will be retried"); }
    finally { this.processing = false; }
  }
}
