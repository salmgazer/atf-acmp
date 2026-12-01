import { BadRequestException, Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Interval } from "@nestjs/schedule";
import { createHash } from "crypto";
import { DataSource, EntityManager } from "typeorm";
import { BRIEF_ASSIGNMENT_RECIPIENTS_SQL, enqueueBriefAssignmentNotices } from "@/common/services/brief-assignment-notices";
import { Cohort } from "@/database/entities/cohort.entity";
import { NotificationPriority, NotificationRecipientType, NotificationType } from "@/database/entities/notification.entity";
import { NotificationsService } from "../notifications/notifications.service";
import { withParticipantQueueLock } from "../participants/participant-queue-lock";

type Recipient = { team_id: string; team_name: string; brief_id: string; brief_title: string; participant_id: string; assignment_key: string };

@Injectable()
export class BriefAssignmentNotificationsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BriefAssignmentNotificationsService.name);
  private processing = false;
  constructor(private readonly db: DataSource, private readonly notifications: NotificationsService, private readonly config: ConfigService) {}
  onApplicationBootstrap() { void this.processDue(); }

  private async candidates(manager: EntityManager, cohortId: string): Promise<Recipient[]> {
    const cohort = await manager.findOneBy(Cohort, { id: cohortId });
    if (!cohort || ["draft", "archived"].includes(cohort.status)) throw new BadRequestException("Choose an accessible cohort");
    return manager.query(`SELECT r.* FROM (${BRIEF_ASSIGNMENT_RECIPIENTS_SQL}) r
      WHERE NOT EXISTS(SELECT 1 FROM brief_assignment_notices n WHERE n.team_id=r.team_id AND n.brief_id=r.brief_id
        AND n.participant_id=r.participant_id AND n.assignment_key=r.assignment_key)
      ORDER BY r.team_id,r.participant_id`, [cohortId, null]);
  }

  private snapshot(cohortId: string, recipients: Recipient[]) {
    return createHash("sha256").update(JSON.stringify([cohortId, recipients])).digest("hex");
  }

  async preview(cohortId: string) {
    const recipients = await this.candidates(this.db.manager, cohortId);
    const teams = new Map<string, { teamId: string; teamName: string; briefId: string; briefTitle: string; recipients: number }>();
    for (const recipient of recipients) {
      const item = teams.get(recipient.team_id) || { teamId: recipient.team_id, teamName: recipient.team_name, briefId: recipient.brief_id, briefTitle: recipient.brief_title, recipients: 0 };
      item.recipients++; teams.set(item.teamId, item);
    }
    const [existing] = await this.db.query(`SELECT count(*)::int AS requested,
      count(*) FILTER(WHERE n.status='pending')::int AS pending, count(*) FILTER(WHERE n.status='failed')::int AS failed
      FROM brief_assignment_notices n JOIN teams t ON t.id=n.team_id WHERE t.cohort_id=$1`, [cohortId]);
    return { cohortId, snapshot: this.snapshot(cohortId, recipients), recipientCount: recipients.length, teamCount: teams.size, teams: [...teams.values()], previouslyRequested: existing.requested, pending: existing.pending, failed: existing.failed };
  }

  async queueExisting(cohortId: string, snapshot: string) {
    return this.db.transaction(async manager => {
      await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`matching:${cohortId}`]);
      const initial = await this.candidates(manager, cohortId);
      const teamIds = [...new Set(initial.map(p => p.team_id))].sort();
      // Match the assignment lock order and exclude any unreviewed concurrent assignments.
      for (const id of teamIds) await manager.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [id]);
      const current = await this.candidates(manager, cohortId);
      if (this.snapshot(cohortId, current) !== snapshot) throw new BadRequestException("Assignments, team members or notification requests changed. Review a fresh notification preview before sending.");
      const queued = await enqueueBriefAssignmentNotices(manager, teamIds, cohortId, current.map(person => person.participant_id));
      return { cohortId, queued, teams: teamIds.length };
    });
  }

  @Interval(30000)
  async processDue(now = new Date()) {
    if (this.processing) return;
    this.processing = true;
    try {
      await withParticipantQueueLock(this.db, "brief-assignment-notification-delivery", async manager => {
        const jobs = await manager.query("SELECT * FROM brief_assignment_notices WHERE status='pending' AND due_at<=$1 ORDER BY due_at,id LIMIT 100", [now]);
        for (const job of jobs) {
          const [recipient] = await manager.query(`SELECT * FROM (${BRIEF_ASSIGNMENT_RECIPIENTS_SQL}) r WHERE r.participant_id=$3 AND r.brief_id=$4 AND r.assignment_key=$5`, [null, [job.team_id], job.participant_id, job.brief_id, job.assignment_key]) as Recipient[];
          if (!recipient) { await manager.query("UPDATE brief_assignment_notices SET status='cancelled' WHERE id=$1", [job.id]); continue; }
          if (job.attempts >= 500) { await manager.query("UPDATE brief_assignment_notices SET status='failed' WHERE id=$1", [job.id]); continue; }
          await manager.query("UPDATE brief_assignment_notices SET attempts=attempts+1,due_at=$2 WHERE id=$1", [job.id, new Date(now.getTime() + 5 * 60_000)]);
          try {
            const root = this.config.get<string>("FRONTEND_URL", "https://build.atfchallenge.org").replace(/\/+$/, "");
            const dto = { recipientId: recipient.participant_id, recipientType: NotificationRecipientType.PARTICIPANT, type: NotificationType.BRIEF_SELECTED,
              title: "Your team has a brief", body: `${recipient.team_name} has been assigned “${recipient.brief_title}”. Open the brief to get started.`,
              data: { teamId: recipient.team_id, briefId: recipient.brief_id }, actionUrl: `${root}/participant/briefs/${recipient.brief_id}`, priority: NotificationPriority.HIGH };
            await this.notifications.create(dto, { id: job.id, sendPush: false });
            if (await this.notifications.deliverQueuedPush(job.id, dto) !== "deferred") await manager.query("UPDATE brief_assignment_notices SET status='sent' WHERE id=$1", [job.id]);
          } catch { this.logger.warn("Brief assignment notice deferred; its durable record will be retried"); }
        }
      });
    } catch { this.logger.warn("Brief assignment notification delivery deferred; durable records remain available"); }
    finally { this.processing = false; }
  }
}
