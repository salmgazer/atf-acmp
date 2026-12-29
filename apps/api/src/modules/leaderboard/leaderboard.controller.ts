import { csvCell } from "@/modules/dashboard/reports-export";
import { Public } from "@/common/decorators/public.decorator";
import {
  Controller,
  Get,
  Patch,
  Query,
  Param,
  Body,
  UseGuards,
  Res,
  ParseUUIDPipe,
} from "@nestjs/common";
import { Response } from "express";
import { ApiTags, ApiOperation, ApiBearerAuth } from "@nestjs/swagger";
import { JwtAuthGuard } from "@/auth/guards/jwt-auth.guard";
import { RolesGuard } from "@/auth/guards/roles.guard";
import { Roles } from "@/common/decorators/roles.decorator";
import { Role } from "@/database/entities/user.entity";
import { LeaderboardService } from "./leaderboard.service";
import { LeaderboardQueryDto, UpdateLeaderboardConfigDto } from "./dto/leaderboard.dto";

/**
 * Public leaderboard controller
 */
@ApiTags("Leaderboard")
@Controller("leaderboard")
@Public()
export class LeaderboardController {
  constructor(private readonly leaderboardService: LeaderboardService) {}

  @Get()
  @ApiOperation({ summary: "Get public leaderboard" })
  async getPublicLeaderboard(@Query() query: LeaderboardQueryDto) {
    return this.leaderboardService.getLeaderboard(query, false);
  }

  @Get("team/:teamId")
  @ApiOperation({ summary: "Get team rank" })
  async getTeamRank(
    @Query() query: LeaderboardQueryDto,
    @Param("teamId", ParseUUIDPipe) teamId: string,
  ) {
    const result = await this.leaderboardService.getTeamRank(query.cohortId, teamId, false, query.stageId, {country:query.country,verticalId:query.verticalId});
    return result || { rank: null, totalTeams: 0 };
  }
}

/**
 * Admin leaderboard controller
 */
@ApiTags("Leaderboard")
@ApiBearerAuth()
@Controller("admin/leaderboard")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
export class AdminLeaderboardController {
  constructor(private readonly leaderboardService: LeaderboardService) {}

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get()
  @ApiOperation({ summary: "Get full leaderboard (admin)" })
  async getAdminLeaderboard(@Query() query: LeaderboardQueryDto) {
    return this.leaderboardService.getLeaderboard(query, true);
  }

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get("export")
  @ApiOperation({ summary: "Export leaderboard to CSV" })
  async exportLeaderboard(@Query() query: LeaderboardQueryDto, @Res() res: Response) {
    const data = await this.leaderboardService.exportLeaderboard(query);

    if (data.length === 0) {
      res.status(200).send("No data to export");
      return;
    }

    // Generate CSV
    const headers = Object.keys(data[0]);
    const csv = '\uFEFF' + [headers, ...data.map(row => headers.map(h => row[h]))].map(row => row.map(csvCell).join(",")).join("\r\n");

    res.setHeader("Content-Type", "text/csv");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename=leaderboard-${query.cohortId}-${new Date().toISOString().split("T")[0]}.csv`
    );
    res.send(csv);
  }

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get("config/:cohortId")
  @ApiOperation({ summary: "Get leaderboard configuration" })
  async getConfig(@Param("cohortId", ParseUUIDPipe) cohortId: string) {
    return this.leaderboardService.getLeaderboardConfig(cohortId);
  }

  @Patch("config/:cohortId")
  @ApiOperation({ summary: "Update leaderboard configuration" })
  async updateConfig(
    @Param("cohortId", ParseUUIDPipe) cohortId: string,
    @Body() config: UpdateLeaderboardConfigDto,
  ) {
    await this.leaderboardService.updateLeaderboardConfig(cohortId, config);
    return { success: true };
  }
}
