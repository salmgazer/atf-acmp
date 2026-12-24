import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { NotificationsModule } from "../notifications/notifications.module";
import { BriefAssignmentNotificationsController } from "./brief-assignment-notifications.controller";
import { BriefAssignmentNotificationsService } from "./brief-assignment-notifications.service";
import { BriefCorrectionNotificationsService } from "./brief-correction-notifications.service";

@Module({ imports: [ConfigModule, NotificationsModule], controllers: [BriefAssignmentNotificationsController], providers: [BriefAssignmentNotificationsService, BriefCorrectionNotificationsService] })
export class BriefAssignmentNotificationsModule {}
