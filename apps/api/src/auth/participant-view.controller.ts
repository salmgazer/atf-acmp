import { Body, Controller, HttpCode, Post, Req } from "@nestjs/common";
import { IsUUID } from "class-validator";
import { Request } from "express";
import { CurrentUser } from "@/common/decorators/current-user.decorator";
import { Roles } from "@/common/decorators/roles.decorator";
import { SessionTokenResponse } from "@/common/decorators/session-token-response.decorator";
import { ParticipantViewService, PARTICIPANT_VIEW_ROLES } from "./participant-view.service";
import type { AuthenticatedUser } from "./strategies/jwt.strategy";

class StartParticipantViewDto { @IsUUID() participantId: string; }

@Controller("admin/participant-views")
@Roles(...PARTICIPANT_VIEW_ROLES)
export class ParticipantViewsController {
  constructor(private readonly views: ParticipantViewService) {}
  @Post() @HttpCode(200)
  @SessionTokenResponse("accessToken")
  start(@CurrentUser() user: AuthenticatedUser, @Body() dto: StartParticipantViewDto, @Req() req: Request) {
    return this.views.start(user, dto.participantId, { ipAddress: req.ip, userAgent: req.headers["user-agent"] });
  }
}

@Controller("auth/participant-view")
export class EndParticipantViewController {
  constructor(private readonly views: ParticipantViewService) {}
  @Post("end") @HttpCode(200)
  end(@CurrentUser() user: AuthenticatedUser) { return this.views.end(user); }
}
