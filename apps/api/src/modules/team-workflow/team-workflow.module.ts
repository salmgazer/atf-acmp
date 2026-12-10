import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Team } from "@/database/entities/team.entity";
import { TeamBriefDetails } from "@/database/entities/team-brief-details.entity";
import { UploadModule } from "@/common/services/upload.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { TeamWorkflowService } from "./team-workflow.service";
import { AdminTeamWorkflowController, TeamWorkflowController } from "./team-workflow.controller";
import { StageExtensionsService } from "./stage-extensions.service";
import { AdminStageExtensionsController, ParticipantStageExtensionsController } from "./stage-extensions.controller";
import { BriefUndertakingService } from "./brief-undertaking.service";
import { TeamBuildActivationService } from "./team-build-activation.service";
import { AdminBriefUndertakingController, ParticipantBriefUndertakingController } from "./brief-undertaking.controller";

@Module({ imports: [TypeOrmModule.forFeature([Team, TeamBriefDetails]), UploadModule, NotificationsModule],
  providers: [TeamWorkflowService, StageExtensionsService, BriefUndertakingService, TeamBuildActivationService], controllers: [TeamWorkflowController, AdminTeamWorkflowController, ParticipantStageExtensionsController, AdminStageExtensionsController, AdminBriefUndertakingController, ParticipantBriefUndertakingController], exports: [TeamWorkflowService] })
export class TeamWorkflowModule {}
