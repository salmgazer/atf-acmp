import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "@/auth/guards/jwt-auth.guard";
import { RolesGuard } from "@/auth/guards/roles.guard";
import { Roles } from "@/common/decorators/roles.decorator";
import { CurrentUser } from "@/common/decorators/current-user.decorator";
import { Role } from "@/database/entities/user.entity";
import { ReevaluationService } from "./reevaluation.service";
import { RequestReevaluationDto, ReviewReevaluationDto, ReevaluationQueryDto } from "./reevaluation.dto";
@Controller("evaluations/requests")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.PARTICIPANT)
export class ParticipantReevaluationController {
  constructor(private readonly requests: ReevaluationService) {}
  @Get() list(@CurrentUser("id") id: string, @Query() query: ReevaluationQueryDto) { return this.requests.list(query, id); }
  @Post() request(@CurrentUser("id") id: string, @Body() dto: RequestReevaluationDto) { return this.requests.request(id, dto); }
}
@Controller("admin/evaluation-requests")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
export class AdminReevaluationController {
  constructor(private readonly requests: ReevaluationService) {}
  @Get() list(@Query() query: ReevaluationQueryDto) { return this.requests.list(query); }
  @Post(":id/review") review(@Param("id", ParseUUIDPipe) id: string, @CurrentUser("id") actor: string, @Body() dto: ReviewReevaluationDto) { return this.requests.review(id, actor, dto); }
}
