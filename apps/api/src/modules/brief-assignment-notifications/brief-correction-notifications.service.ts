import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";
import { EmailService } from "../../email/email.service";
import { NotificationsService } from "../notifications/notifications.service";
import { NotificationPriority, NotificationRecipientType, NotificationType } from "../../database/entities/notification.entity";
import { BriefCorrectionMessage, correctionMessage } from "../../common/services/brief-correction-notices";
import { withParticipantQueueLock } from "../participants/participant-queue-lock";

@Injectable()
export class BriefCorrectionNotificationsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BriefCorrectionNotificationsService.name);
  private processing = false;
  constructor(private readonly db: DataSource, private readonly email: EmailService, private readonly notifications: NotificationsService, private readonly config: ConfigService) {}
  onApplicationBootstrap() { void this.processDue(); }

  @Interval(30000)
  async processDue(now = new Date()) {
    if (this.processing) return;
    this.processing = true;
    try {
      await withParticipantQueueLock(this.db, 'brief-correction-notice-delivery', async manager => {
        const jobs = await manager.query("SELECT * FROM brief_correction_notices WHERE enabled AND status='pending' AND (email_sent_at IS NULL OR notifications_enabled) AND due_at<=$1 ORDER BY due_at,id LIMIT 25", [now]);
        for (const job of jobs) {
          const [current] = await manager.query(`SELECT p.email,p.first_name,t.name AS team_name,t.brief_id,t.brief_assignment_id,b.title,
            timing.due_at FROM teams t JOIN cohorts c ON c.id=t.cohort_id AND c.deleted_at IS NULL AND c.status NOT IN ('draft','archived')
            JOIN team_members m ON m.team_id=t.id AND m.participant_id=$2 AND m.status='confirmed' AND m.deleted_at IS NULL
            JOIN participants p ON p.id=m.participant_id AND p.deleted_at IS NULL AND NOT p.programme_opted_out
            LEFT JOIN briefs b ON b.id=t.brief_id AND b.deleted_at IS NULL
            LEFT JOIN stages st ON st.cohort_id=t.cohort_id AND st.workflow_key='proposal' AND st.deleted_at IS NULL
            LEFT JOIN team_stage_timings timing ON timing.team_id=t.id AND timing.stage_id=st.id AND timing.context_brief_id=t.brief_id AND timing.deleted_at IS NULL
            WHERE t.id=$1 AND t.deleted_at IS NULL AND t.brief_correction->>'id'=$3
              AND (($4::uuid IS NULL AND t.brief_id IS NULL) OR ($4::uuid IS NOT NULL AND t.brief_assignment_id=$4))`,
          [job.team_id, job.participant_id, job.correction_id, job.target_assignment_id]);
          if (!current) { await manager.query("UPDATE brief_correction_notices SET status='cancelled',last_error='Membership or assignment changed before delivery' WHERE id=$1", [job.id]); continue; }
          if (job.attempts >= 100) { await manager.query("UPDATE brief_correction_notices SET status='failed' WHERE id=$1", [job.id]); continue; }
          if (job.attempts > 0 && job.payload.email !== current.email) {
            await manager.query("UPDATE brief_correction_notices SET status='cancelled',last_error='Recipient email changed after the first delivery attempt; staff review required' WHERE id=$1", [job.id]);
            continue;
          }
          // Freeze the exact provider request before the first attempt so an uncertain
          // response can be retried safely with the same Resend idempotency key.
          const payload: BriefCorrectionMessage = job.attempts > 0 ? job.payload : { ...job.payload, firstName: current.first_name, email: current.email, teamName: current.team_name,
            briefTitle: current.title || null, briefId: current.brief_id || null, deadline: current.due_at ? new Date(current.due_at).toISOString() : job.payload.deadline };
          await manager.query("UPDATE brief_correction_notices SET attempts=attempts+1,due_at=$2,payload=$3::jsonb WHERE id=$1", [job.id, new Date(now.getTime()+5*60_000), JSON.stringify(payload)]);
          const message=correctionMessage(payload,this.config.get<string>('FRONTEND_URL','https://build.atfchallenge.org').replace(/\/+$/,''));
          try {
            if(!job.email_sent_at){
              await this.email.sendBriefCorrectionEmail(payload,job.id);
              await manager.query('UPDATE brief_correction_notices SET email_sent_at=now() WHERE id=$1',[job.id]);
            }
            if (!job.notifications_enabled) {
              await new Promise(resolve => setTimeout(resolve, 600));
              continue;
            }
            if(!job.notification_sent_at){
              await this.notifications.create({recipientId:job.participant_id,recipientType:NotificationRecipientType.PARTICIPANT,type:NotificationType.BRIEF_SELECTED,
                title:message.title.slice(0, 250),body:payload.briefTitle
                  ? `${payload.teamName} now has the partner brief “${payload.briefTitle}”. Your proposal has been reset with seven days to submit. ${payload.warmupPreserved?'Your completed warmup and assessment are preserved. ':''}Open the brief for the details, and contact ATF if you need clarification or more time.`
                  : `${payload.teamName} is awaiting a suitable replacement partner brief. ATF will review the assignment. Your proposal has been reset; its seven-day window starts when a replacement is assigned. ${payload.warmupPreserved?'Your completed warmup and assessment are preserved.':''}`,
                data:{teamId:job.team_id,briefId:payload.briefId,correctionId:job.correction_id},actionUrl:message.actionUrl,priority:NotificationPriority.HIGH},
              {id:job.id,sendPush:false,forceInApp:true});
              await manager.query('UPDATE brief_correction_notices SET notification_sent_at=now() WHERE id=$1',[job.id]);
            }
            await manager.query("UPDATE brief_correction_notices SET status='sent',last_error=NULL WHERE id=$1",[job.id]);
          }catch(error){
            await manager.query('UPDATE brief_correction_notices SET last_error=$2 WHERE id=$1',[job.id, String(error instanceof Error?error.message:error).slice(0,1500)]);
            this.logger.warn('Brief correction delivery deferred; the durable record will retry');
          }
          await new Promise(resolve=>setTimeout(resolve,600));
        }
      });
    } catch { this.logger.warn('Brief correction delivery deferred; durable records remain available'); }
    finally { this.processing=false; }
  }
}
