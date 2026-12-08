import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Req } from "@nestjs/common";
import { Request } from "express";
import { Roles } from "@/common/decorators/roles.decorator";
import { CurrentUser } from "@/common/decorators/current-user.decorator";
import { Role } from "@/database/entities/user.entity";
import { AuthenticatedUser } from "@/auth/strategies/jwt.strategy";
import { AcceptBriefUndertakingDto, BriefUndertakingService } from "./brief-undertaking.service";

@Controller("brief-undertakings")
@Roles(Role.PARTICIPANT)
export class ParticipantBriefUndertakingController {
  constructor(private readonly undertakings: BriefUndertakingService) {}
  @Get("me") @Header("Cache-Control", "private, no-store")
  status(@CurrentUser() actor: AuthenticatedUser) { return this.undertakings.status(actor.id); }
  @Post("me") @Header("Cache-Control", "private, no-store")
  accept(@CurrentUser() actor: AuthenticatedUser, @Body() dto: AcceptBriefUndertakingDto, @Req() req: Request) { return this.undertakings.accept(actor, dto, { ipAddress: req.ip, userAgent: req.headers["user-agent"] }); }
}

@Controller("admin/brief-undertakings")
@Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
export class AdminBriefUndertakingController {
  constructor(private readonly undertakings: BriefUndertakingService) {}
  @Get("teams/:id") @Header("Cache-Control", "private, no-store")
  team(@Param("id", ParseUUIDPipe) id: string) { return this.undertakings.teamStatus(id); }
}
