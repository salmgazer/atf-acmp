import { resolveTeamStageTiming } from "@/common/services/team-stage-timing";
import { warmupSubmissionMatchesTeam } from "@/common/services/warmup-carryover";
import { Injectable, Logger } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, Between, In } from "typeorm";
import { Stage, Submission, SubmissionStatus } from "@/database/entities/stage.entity";
import { Team, TeamMember, TeamStatus } from "@/database/entities/team.entity";
import { OneSignalService } from "@/modules/notifications/onesignal.service";

interface DeadlineReminderResult {
  stageId: string;
  stageName: string;
  deadline: Date | null;
  teamsNotified: number;
  participantsNotified: number;
}

@Injectable()
export class DeadlineReminderService {
  private readonly logger = new Logger(DeadlineReminderService.name);

  constructor(
    @InjectRepository(Stage)
    private readonly stageRepository: Repository<Stage>,
    @InjectRepository(Submission)
    private readonly submissionRepository: Repository<Submission>,
    @InjectRepository(Team)
    private readonly teamRepository: Repository<Team>,
    @InjectRepository(TeamMember)
    private readonly teamMemberRepository: Repository<TeamMember>,
    private readonly oneSignalService: OneSignalService,
  ) {}

  /**
   * Send reminder notifications for stages with deadlines approaching
   * This should be called by a cron job (e.g., every hour)
   * 
   * @param hoursBeforeDeadline - Send reminder when deadline is this many hours away (default 24)
   */
  async sendDeadlineReminders(hoursBeforeDeadline: number = 24): Promise<DeadlineReminderResult[]> {
    const results: DeadlineReminderResult[] = [];

    // Find stages with deadlines in the next N hours
    const now = new Date();
    const reminderWindow = new Date(now.getTime() + hoursBeforeDeadline * 60 * 60 * 1000);
    const reminderWindowStart = new Date(now.getTime() + (hoursBeforeDeadline - 1) * 60 * 60 * 1000);

    // Get active stages with deadlines in our window (to avoid sending reminders multiple times)
    const stages = await this.stageRepository.find({
      where: {
        isActive: true,
        deadline: Between(reminderWindowStart, reminderWindow),
      },
      relations: ["cohort"],
    });

    this.logger.log(`Found ${stages.length} stages with deadlines in ${hoursBeforeDeadline}h window`);

    for (const stage of stages) {
      if (stage.cohort?.stageTimingMode === "rolling") continue;
      if (stage.workflowKey && !["proposal", "build"].includes(stage.workflowKey)) continue;
      if (!stage.workflowKey && await this.stageRepository.exists({ where: { cohortId: stage.cohortId, workflowKey: "team" } })) continue;
      const result = await this.sendReminderForStage(stage, hoursBeforeDeadline);
      results.push(result);
    }

    results.push(...await this.sendRollingReminders(reminderWindowStart, reminderWindow));
    return results;
  }

  /**
   * Send reminder for a specific stage to teams that haven't submitted yet
   */
  private async sendReminderForStage(stage: Stage, hoursRemaining: number, onlyTeam?: Team): Promise<DeadlineReminderResult> {
    // Get all teams in the cohort that haven't submitted for this stage
    const teamsWithSubmissions = await this.submissionRepository.find({
      where: {
        stageId: stage.id,
        status: In([SubmissionStatus.SUBMITTED, SubmissionStatus.LATE, SubmissionStatus.EVALUATED, SubmissionStatus.PENDING_APPROVAL, SubmissionStatus.APPROVED]),
      },
      select: ["id", "version", "teamId", "content"], relations: ["team"],
    });

    const submittedTeamIds = teamsWithSubmissions.filter(s => !stage.workflowKey ||
      (stage.workflowKey === "warmup" ? !!s.team && warmupSubmissionMatchesTeam(s, s.team) : s.content?.briefId === s.team?.briefId)).map(s => s.teamId);
    if (onlyTeam && submittedTeamIds.includes(onlyTeam.id)) {
      return { stageId: stage.id, stageName: stage.name, deadline: stage.deadline, teamsNotified: 0, participantsNotified: 0 };
    }

    // Get active teams that haven't submitted
    const teamsQuery = this.teamRepository
      .createQueryBuilder("team")
      .where("team.cohortId = :cohortId", { cohortId: stage.cohortId })
      .andWhere("team.status NOT IN (:...excludedStatuses)", {
        excludedStatuses: [TeamStatus.DISQUALIFIED],
      });

    if (onlyTeam) teamsQuery.andWhere("team.id = :onlyTeamId", { onlyTeamId: onlyTeam.id });
    if (!onlyTeam && submittedTeamIds.length > 0) {
      teamsQuery.andWhere("team.id NOT IN (:...submittedTeamIds)", { submittedTeamIds });
    }

    const teamsToNotify = await teamsQuery.getMany();

    if (teamsToNotify.length === 0) {
      this.logger.log(`No teams to notify for stage ${stage.name}`);
      return {
        stageId: stage.id,
        stageName: stage.name,
        deadline: stage.deadline,
        teamsNotified: 0,
        participantsNotified: 0,
      };
    }

    // Get all participants from these teams
    const teamIds = teamsToNotify.map((t) => t.id);
    const teamMembers = await this.teamMemberRepository.find({
      where: { teamId: In(teamIds), status: "confirmed" as any },
    });

    const participantIds = teamMembers.map((m) => `participant:${m.participantId}`);

    if (participantIds.length === 0) {
      return {
        stageId: stage.id,
        stageName: stage.name,
        deadline: stage.deadline,
        teamsNotified: teamsToNotify.length,
        participantsNotified: 0,
      };
    }

    // Format the deadline time
    const deadlineStr = this.formatDeadline(stage.deadline, hoursRemaining);

    // Send push notification
    const result = await this.oneSignalService.sendToExternalUserIds(participantIds, {
      title: `⏰ Submission Deadline: ${stage.name}`,
      body: `${deadlineStr}. Don't forget to submit your team's work!`,
      data: {
        type: "submission_deadline",
        stageId: stage.id,
        stageName: stage.name,
        deadline: stage.deadline.toISOString(),
      },
      url: "/participant/submissions",
    });

    if (result.success) {
      this.logger.log(
        `Sent deadline reminder for stage "${stage.name}" to ${participantIds.length} participants`
      );
    } else {
      this.logger.warn(`Failed to send deadline reminder: ${result.errors?.join(", ")}`);
    }

    return {
      stageId: stage.id,
      stageName: stage.name,
      deadline: stage.deadline,
      teamsNotified: teamsToNotify.length,
      participantsNotified: participantIds.length,
    };
  }

  /** Personal clocks are synchronized from completion events, then each team receives its own deadline. */
  private async sendRollingReminders(from?: Date, until?: Date, onlyStage?: Stage): Promise<DeadlineReminderResult[]> {
    const teams = await this.teamRepository.createQueryBuilder("team")
      .innerJoinAndSelect("team.cohort", "cohort")
      .where("cohort.stageTimingMode = :mode", { mode: "rolling" })
      .andWhere("cohort.status IN (:...statuses)", { statuses: ["active", "evaluation"] })
      .andWhere("team.status <> :disqualified", { disqualified: TeamStatus.DISQUALIFIED })
      .andWhere(onlyStage ? "team.cohortId = :cohortId" : "1=1", { cohortId: onlyStage?.cohortId }).getMany();
    const results: DeadlineReminderResult[] = [];
    for (const team of teams) {
      const clocks = await resolveTeamStageTiming(this.teamRepository.manager, team);
      const stages = onlyStage ? [onlyStage] : await this.stageRepository.find({ where: { cohortId: team.cohortId, isActive: true } });
      for (const stage of stages) {
        if (!["problem", "proposal", "warmup", "build"].includes(stage.workflowKey || "")) continue;
        const clock = clocks.get(stage.id), due = clock?.dueAt ? new Date(clock.dueAt) : null;
        if (!stage.isActive || !clock?.unlocked || clock.completedAt || !due || (from && due < from) || (until && due > until)) continue;
        const personal = Object.assign(new Stage(), stage, { deadline: due });
        results.push(await this.sendReminderForStage(personal, Math.max(0, (due.getTime() - Date.now()) / 3600000), team));
      }
    }
    return results;
  }

  /**
   * Format deadline for notification message
   */
  private formatDeadline(deadline: Date, hoursRemaining: number): string {
    if (hoursRemaining <= 1) {
      return "Less than 1 hour remaining";
    } else if (hoursRemaining < 24) {
      return `${Math.round(hoursRemaining)} hours remaining`;
    } else {
      const days = Math.round(hoursRemaining / 24);
      return `${days} day${days > 1 ? "s" : ""} remaining`;
    }
  }

  /**
   * Send immediate reminder for a specific stage (manual trigger)
   */
  async sendImmediateReminder(stageId: string): Promise<DeadlineReminderResult> {
    const stage = await this.stageRepository.findOne({
      where: { id: stageId },
      relations: ["cohort"],
    });

    if (!stage) {
      throw new Error("Stage not found");
    }

    if (stage.cohort?.stageTimingMode === "rolling") {
      const results = await this.sendRollingReminders(undefined, undefined, stage);
      return { stageId: stage.id, stageName: stage.name, deadline: null, teamsNotified: results.reduce((sum, item) => sum + item.teamsNotified, 0), participantsNotified: results.reduce((sum, item) => sum + item.participantsNotified, 0) };
    }

    const hoursRemaining = Math.max(
      0,
      (stage.deadline.getTime() - Date.now()) / (60 * 60 * 1000)
    );

    return this.sendReminderForStage(stage, hoursRemaining);
  }
}
