import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { randomUUID } from "crypto";
import { EvaluationJob } from "@/database/entities/evaluation.entity";
import { EvaluationCallObserver, EvaluationRates, evaluationRates, usageCost } from "./evaluation-pricing";
import type { EvaluationSpendBreakdownDto } from "./dto/evaluation.dto";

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

  async breakdown(query: EvaluationSpendBreakdownDto) {
    const { cohortId, stageId, status, search, page = 1, limit = 25 } = query;
    const parameters = [cohortId, stageId ?? null, status ?? null, search?.trim() ? `%${search.trim().replace(/[\\%_]/g, "\\$&")}%` : null];
    const from = `FROM evaluation_ai_calls c LEFT JOIN teams t ON t.id=c.team_id LEFT JOIN stages s ON s.id=c.stage_id
      WHERE c.cohort_id=$1 AND ($2::uuid IS NULL OR c.stage_id=$2) AND ($3::text IS NULL OR c.status=$3)
      AND ($4::text IS NULL OR t.name ILIKE $4)`;
    const [totals, stages, models, calls] = await Promise.all([
      this.db.query(`SELECT ${this.columns} ${from}`, parameters),
      this.db.query(`SELECT c.stage_id AS id, COALESCE(s.name,'Removed stage') AS name, s.number, ${this.columns}
        ${from} GROUP BY c.stage_id,s.name,s.number ORDER BY s.number NULLS LAST,c.stage_id`, parameters),
      this.db.query(`SELECT c.model, ${this.columns} ${from} GROUP BY c.model ORDER BY sum(c.estimated_usd) DESC NULLS LAST,c.model`, parameters),
      this.db.query(`SELECT c.id,c.job_id AS "jobId",c.team_id AS "teamId",COALESCE(t.name,'Removed team') AS "teamName",
        (t.id IS NOT NULL AND t.deleted_at IS NULL) AS "teamAvailable",c.stage_id AS "stageId",COALESCE(s.name,'Removed stage') AS "stageName",s.number AS "stageNumber",
        c.model,c.purpose,c.attempt,c.status,c.started_at AS "startedAt",c.finished_at AS "finishedAt",
        c.input_tokens::float8 AS "inputTokens",c.output_tokens::float8 AS "outputTokens",c.thinking_tokens::float8 AS "thinkingTokens",
        c.cached_tokens::float8 AS "cachedTokens",c.estimated_usd::float8 AS "estimatedUsd",
        EXISTS(SELECT 1 FROM evaluation_jobs j WHERE j.id=c.job_id AND j.deleted_at IS NULL) AS "jobAvailable"
        ${from} ORDER BY c.started_at DESC,c.id DESC LIMIT $5 OFFSET $6`, [...parameters, limit, (page - 1) * limit]),
    ]);
    const summary = this.summary(totals[0]);
    return { summary, stages: stages.map((row: any) => ({ id: row.id, name: row.name, number: row.number, ...this.summary(row) })),
      models: models.map((row: any) => ({ model: row.model, ...this.summary(row) })),
      data: calls, total: summary.requests, page, limit };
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
