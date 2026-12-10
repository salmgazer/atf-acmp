import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { DataSource } from "typeorm";
import { reconcileTeamBuildActivation } from "@/common/services/team-rules";

@Injectable()
export class TeamBuildActivationService implements OnApplicationBootstrap {
  private readonly logger = new Logger(TeamBuildActivationService.name);
  private running = false;
  private cursor: string | null = null;

  constructor(private readonly db: DataSource) {}

  onApplicationBootstrap() { void this.reconcilePendingTeams(); }

  @Cron(CronExpression.EVERY_MINUTE)
  async reconcilePendingTeams(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const runner = this.db.createQueryRunner();
    let locked = false;
    try {
      await runner.connect();
      const [result] = await runner.query("SELECT pg_try_advisory_lock(hashtext($1)) AS locked", ["acmp-team-build-activation"]);
      locked = result.locked;
      if (!locked) return;
      const candidates: Array<{ id: string }> = await runner.query(`SELECT t.id FROM teams t
        JOIN cohorts c ON c.id=t.cohort_id AND c.deleted_at IS NULL AND c.status IN ('active','evaluation')
        WHERE t.deleted_at IS NULL AND t.status IN ('forming','active','submitted','evaluated')
        AND (t.challenge_started_at IS NULL OR t.status='forming') AND t.registered_at IS NOT NULL AND t.brief_id IS NOT NULL
        AND ($1::uuid IS NULL OR t.id>$1::uuid)
        AND EXISTS(SELECT 1 FROM stages s WHERE s.cohort_id=t.cohort_id AND s.workflow_key='proposal' AND s.deleted_at IS NULL)
        ORDER BY t.id LIMIT 200`, [this.cursor]);
      if (!candidates.length) this.cursor = null;
      for (const candidate of candidates) {
        try { await reconcileTeamBuildActivation(this.db.manager, candidate.id, "scheduled_reconciliation"); }
        catch { this.logger.warn(`Build activation will retry for team ${candidate.id}`); }
        this.cursor = candidate.id;
      }
    } catch { this.logger.warn("Automatic build activation will retry on the next run"); }
    finally {
      try { if (locked) await runner.query("SELECT pg_advisory_unlock(hashtext($1))", ["acmp-team-build-activation"]); }
      catch { this.logger.warn("Build activation connection will be released after an unlock failure"); }
      finally {
        try { await runner.release(); }
        catch { this.logger.warn("Build activation connection cleanup failed"); }
        finally { this.running = false; }
      }
    }
  }
}
