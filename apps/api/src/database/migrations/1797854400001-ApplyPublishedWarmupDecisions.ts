import { BadRequestException } from "@nestjs/common";
import { MigrationInterface, QueryRunner } from "typeorm";
import { Evaluation } from "../entities/evaluation.entity";
import { Stage, Submission, SubmissionStatus } from "../entities/stage.entity";
import { Team } from "../entities/team.entity";
import { applyPublishedWarmupDecision, sameWarmupEvaluation, warmupScoreDecision } from "../../common/services/warmup-evaluation";
import { proposalSubmittedAt } from "../../common/services/team-workflow";

/** Honour already published assessments without publishing any unreleased scores. */
export class ApplyPublishedWarmupDecisions1797854400001 implements MigrationInterface {
  name = "ApplyPublishedWarmupDecisions1797854400001";
  async up(runner: QueryRunner): Promise<void> {
    // This data migration uses current entity mappings when replayed on a fresh database.
    // The later publication migration repeats this additive DDL for already-upgraded databases.
    await runner.query("ALTER TABLE evaluations ADD COLUMN IF NOT EXISTS published_result jsonb");
    await runner.query("ALTER TABLE teams ADD COLUMN IF NOT EXISTS warmup_carryover jsonb, ADD COLUMN IF NOT EXISTS brief_correction jsonb");
    const candidates = await runner.manager.getRepository(Evaluation).createQueryBuilder("e")
      .innerJoin("e.stage", "stage", "stage.workflow_key='warmup' AND stage.is_active=true")
      .innerJoin("e.team", "team", "team.registered_at IS NOT NULL AND team.status <> 'disqualified' AND team.deleted_at IS NULL")
      .innerJoin("team.cohort", "cohort", "cohort.status IN ('active','evaluation') AND cohort.deleted_at IS NULL")
      .innerJoin(Submission, "s", "s.team_id=e.team_id AND s.stage_id=e.stage_id AND s.deleted_at IS NULL AND s.status='pending_approval'")
      .where("e.is_published=true AND e.warmup_context IS NOT NULL AND s.feedback->'warmup'->>'awaitingLiveReview'='true'")
      .orderBy("e.team_id").getMany();
    for (const candidate of candidates) {
      await runner.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [candidate.teamId]);
      await runner.query("SELECT id FROM evaluations WHERE id=$1 FOR UPDATE", [candidate.id]);
      const evaluation = await runner.manager.findOneByOrFail(Evaluation, { id: candidate.id });
      const stage = await runner.manager.findOneByOrFail(Stage, { id: evaluation.stageId });
      const team = await runner.manager.findOneOrFail(Team, { where: { id: evaluation.teamId }, relations: ["cohort", "brief"] });
      const submission = await runner.manager.findOneBy(Submission, { teamId: team.id, stageId: stage.id });
      const proposalStage = await runner.manager.findOneBy(Stage, { cohortId: team.cohortId, workflowKey: "proposal", isActive: true });
      const proposal = proposalStage && await runner.manager.findOneBy(Submission, { teamId: team.id, stageId: proposalStage.id });
      if (!evaluation.isPublished || !submission || submission.status !== SubmissionStatus.PENDING_APPROVAL ||
          !submission.feedback?.warmup?.awaitingLiveReview || !sameWarmupEvaluation(evaluation.warmupContext, stage, team, submission) ||
          team.brief?.status !== "approved" || !proposalSubmittedAt(proposal, team)) continue;
      try { warmupScoreDecision(evaluation); } catch (error) { if (error instanceof BadRequestException) continue; throw error; }
      // Give teams their full build allowance from the policy correction, not an old publication date.
      evaluation.publishedAt = new Date();
      await applyPublishedWarmupDecision(runner.manager, evaluation);
    }
  }
  async down(): Promise<void> { throw new Error("Published warmup decisions and their audit history must be preserved"); }
}
