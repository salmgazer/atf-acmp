import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Request } from "@nestjs/common";
import { Roles } from "@/common/decorators/roles.decorator";
import { Role } from "@/database/entities/user.entity";
import { StageExtensionsService } from "./stage-extensions.service";
import { RequestStageExtensionDto, ReviewStageExtensionDto, StageExtensionQueryDto } from "./stage-extensions.dto";

@Controller("team-workflow/extensions")
@Roles(Role.PARTICIPANT)
export class ParticipantStageExtensionsController {
  constructor(private readonly extensions: StageExtensionsService) {}
  @Get() list(@Request() req: any) { return this.extensions.forParticipant(req.user.id); }
  @Post() request(@Request() req: any, @Body() dto: RequestStageExtensionDto) { return this.extensions.request(req.user.id, dto); }
}
@Controller("admin/stage-extensions")
@Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
export class AdminStageExtensionsController {
  constructor(private readonly extensions: StageExtensionsService) {}
  @Get() list(@Query() query: StageExtensionQueryDto) { return this.extensions.list(query); }
  @Post(":id/review") review(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ReviewStageExtensionDto, @Request() req: any) { return this.extensions.review(id, req.user.id, dto); }
}
