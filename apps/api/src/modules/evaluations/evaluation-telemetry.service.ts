import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import { EvaluationJob } from "@/database/entities/evaluation.entity";
import { EvaluationCallObserver, EvaluationRates, evaluationRates, usageCost } from "./evaluation-pricing";

export interface SpendSummary {
  estimatedUsd: number | null; requests: number; unpricedRequests: number;
  inputTokens: number; outputTokens: number; thinkingTokens: number; cachedTokens: number;
}

@Injectable()
export class EvaluationTelemetryService {
  constructor(private readonly db: DataSource) {}

  async event(jobId: string, kind: string, message: string) {
    await this.db.query("INSERT INTO evaluation_activity (job_id, kind, message) VALUES ($1,$2,$3)", [jobId, kind, message.slice(0, 500)]);
  }

  observer(job: Pick<EvaluationJob, "id" | "teamId" | "stageId" | "cohortId">): EvaluationCallObserver {
    return {
      start: async (model, purpose, attempt) => {
        const id = randomUUID(), now = new Date(), rates = evaluationRates(model, now);
        await this.db.query(`INSERT INTO evaluation_ai_calls (id,job_id,cohort_id,stage_id,team_id,model,purpose,attempt,started_at,rates)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [id, job.id, job.cohortId, job.stageId, job.teamId, model, purpose, attempt, now, rates]);
        return id;
      },
      finish: async (id, usage, success) => {
        const [call] = await this.db.query("SELECT rates FROM evaluation_ai_calls WHERE id=$1", [id]);
        if (!call) throw new Error("Evaluation usage record is missing");
        const measured = usageCost(usage, call.rates as EvaluationRates | null);
        // Written before parsing/validating AI output. Invalid responses also cost money.
        await this.db.query(`UPDATE evaluation_ai_calls SET status=$2,finished_at=now(),input_tokens=$3,output_tokens=$4,
          thinking_tokens=$5,cached_tokens=$6,estimated_usd=$7 WHERE id=$1 AND finished_at IS NULL`,
        [id, success ? "received" : "failed", measured?.input ?? null, measured?.output ?? null,
          measured?.thinking ?? null, measured?.cached ?? null, measured?.usd ?? null]);
      },
    };
  }

  private summary(row: any): SpendSummary {
    return { estimatedUsd: row.usd == null ? null : Number(row.usd), requests: Number(row.requests || 0),
      unpricedRequests: Number(row.unpriced || 0), inputTokens: Number(row.input || 0), outputTokens: Number(row.output || 0),
      thinkingTokens: Number(row.thinking || 0), cachedTokens: Number(row.cached || 0) };
  }

  private readonly columns = `sum(estimated_usd) AS usd, count(*) AS requests,
    count(*) FILTER (WHERE estimated_usd IS NULL) AS unpriced,
    sum(input_tokens) AS input, sum(output_tokens) AS output, sum(thinking_tokens) AS thinking, sum(cached_tokens) AS cached`;

  async spend(cohortId?: string, stageId?: string) {
    const [row] = await this.db.query(`SELECT ${this.columns} FROM evaluation_ai_calls
      WHERE ($1::uuid IS NULL OR cohort_id=$1) AND ($2::uuid IS NULL OR stage_id=$2)`, [cohortId ?? null, stageId ?? null]);
    return this.summary(row);
  }

  async forJobs(ids: string[]): Promise<Record<string, SpendSummary>> {
    if (!ids.length) return {};
    const rows = await this.db.query(`SELECT job_id, ${this.columns} FROM evaluation_ai_calls WHERE job_id=ANY($1::uuid[]) GROUP BY job_id`, [ids]);
    return Object.fromEntries(rows.map((row: any) => [row.job_id, this.summary(row)]));
  }

  async forEvaluations(ids: string[]): Promise<Record<string, SpendSummary>> {
    if (!ids.length) return {};
    const rows = await this.db.query(`SELECT e.id, ${this.columns} FROM evaluation_ai_calls c
      JOIN evaluations e ON e.team_id=c.team_id AND e.stage_id=c.stage_id AND e.cohort_id=c.cohort_id
      WHERE e.id=ANY($1::uuid[]) GROUP BY e.id`, [ids]);
    return Object.fromEntries(rows.map((row: any) => [row.id, this.summary(row)]));
  }

  async latestJob(teamId: string, stageId: string): Promise<string | null> {
    const [job] = await this.db.query(`SELECT id FROM evaluation_jobs WHERE team_id=$1 AND stage_id=$2
      AND deleted_at IS NULL ORDER BY created_at DESC,id DESC LIMIT 1`, [teamId, stageId]);
    return job?.id ?? null;
  }

  async activity(jobId: string) {
    const [events, calls, spend] = await Promise.all([
      this.db.query(`SELECT id::text,created_at AS "createdAt",kind,message FROM evaluation_activity WHERE job_id=$1 ORDER BY id LIMIT 1000`, [jobId]),
      this.db.query(`SELECT id,model,purpose,attempt,status,started_at AS "startedAt",finished_at AS "finishedAt",
        input_tokens::float8 AS "inputTokens",output_tokens::float8 AS "outputTokens",thinking_tokens::float8 AS "thinkingTokens",
        cached_tokens::float8 AS "cachedTokens",estimated_usd::float8 AS "estimatedUsd",rates
        FROM evaluation_ai_calls WHERE job_id=$1 ORDER BY started_at,id LIMIT 1000`, [jobId]),
      this.forJobs([jobId]),
    ]);
    return { events, calls, spend: spend[jobId] ?? null };
  }
}
