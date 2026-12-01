import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Announcement } from "@/database/entities/announcement.entity";
import { TeamMember } from "@/database/entities/team.entity";
import { Participant } from "@/database/entities/participant.entity";
import { AnnouncementsService } from "./announcements.service";
import { AnnouncementDeliveryService } from "./announcement-delivery.service";
import { NotificationsModule } from "../notifications/notifications.module";
import {
  AdminAnnouncementsController,
  AnnouncementsController,
} from "./announcements.controller";

@Module({
  imports: [TypeOrmModule.forFeature([Announcement, TeamMember, Participant]), NotificationsModule],
  controllers: [AdminAnnouncementsController, AnnouncementsController],
  providers: [AnnouncementsService, AnnouncementDeliveryService],
  exports: [AnnouncementsService],
})
export class AnnouncementsModule {}
