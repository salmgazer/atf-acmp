import "reflect-metadata";
import * as path from "path";
import { randomUUID } from "crypto";
import { DataSource } from "typeorm";
import { SeparateProposalCertification1797688800000 } from "@/database/migrations/1797688800000-SeparateProposalCertification";
import { Cohort, CohortStatus } from "@/database/entities/cohort.entity";
import { Stage, Submission, SubmissionStatus } from "@/database/entities/stage.entity";
import { Team } from "@/database/entities/team.entity";
import { Brief, BriefStatus } from "@/database/entities/brief.entity";
import { Evaluation, EvaluationJob, EvaluationJobStatus } from "@/database/entities/evaluation.entity";
import { AuditAction, AuditLog } from "@/database/entities/audit-log.entity";
import { PROPOSAL_REVIEW_CRITERIA } from "@acmp/shared";

const url = process.env.ACMP_TEST_DATABASE_URL;
(url ? describe : describe.skip)("Certification-only proposal decision repair", () => {
  let db: DataSource;
  beforeAll(async () => {
    const target = new URL(url!);
    if (!/^\/acmp_regression_[a-z0-9_]+_test$/.test(target.pathname) || !["localhost", "127.0.0.1"].includes(target.hostname)) throw new Error("Disposable local database required");
    db = await new DataSource({ type: "postgres", url, entities: [path.join(__dirname, "../../src/database/entities/*.entity.ts")], migrations: [path.join(__dirname, "../../src/database/migrations/*.ts")] }).initialize();
    await db.runMigrations();
  }, 120000);
  afterAll(async () => { if (db?.isInitialized) await db.destroy(); });
  const repair = () => db.transaction(manager => new SeparateProposalCertification1797688800000().up(manager.queryRunner!));
  async function fixture() {
    const cohort = await db.getRepository(Cohort).save({ name: randomUUID(), status: CohortStatus.ACTIVE });
    const stage = await db.getRepository(Stage).save({ cohortId: cohort.id, workflowKey: "proposal", number: 3, name: "Proposal", deadline: new Date("2040-01-01"), isActive: true, requiresAiEvaluation: true, requirements: { proposalAiAutoApproval: true } });
    const brief = await db.getRepository(Brief).save({ cohortId: cohort.id, title: "Synthetic brief", description: "Synthetic problem", problemStatement: "Synthetic", expectedOutcomes: "Synthetic", status: BriefStatus.APPROVED });
    const assignment = randomUUID();
    const team = await db.getRepository(Team).save({ cohortId: cohort.id, name: randomUUID(), inviteCode: randomUUID(), registeredAt: new Date(), briefId: brief.id, briefAssignmentId: assignment });
    const submission = await db.getRepository(Submission).save({ teamId: team.id, stageId: stage.id, content: { briefId: brief.id, summary: "Keep the original proposal" }, status: SubmissionStatus.REJECTED, submittedAt: new Date(), evaluatedAt: new Date(), rejectedAt: new Date(), score: 80, rejectionReason: "Complete all 40 lessons and hold the learning certificate before starting", feedback: { proposalDecisionSource: "ai" } });
    const assigned = await db.getRepository(Team).findOneByOrFail({ id: team.id });
    const context = { submissionId: submission.id, submissionVersion: submission.version, briefId: brief.id, briefAssignmentId: assigned.briefAssignmentId!, rubricVersion: 1 };
    const evaluation = await db.getRepository(Evaluation).save({ cohortId: cohort.id, teamId: team.id, stageId: stage.id, proposalContext: context, aiOverallScore: 80, finalScore: 80, aiEvaluatedAt: new Date(), isPublished: true, publishedAt: new Date(), aiScores: PROPOSAL_REVIEW_CRITERIA.map(c => ({ criterionId: c.id, criterionName: c.name, score: 4, maxScore: 5, explanation: "Adequate evidence", confidence: 1 })) });
    const job = await db.getRepository(EvaluationJob).save({ cohortId: cohort.id, teamId: team.id, stageId: stage.id, proposalContext: context, status: EvaluationJobStatus.COMPLETED });
    return { cohort, stage, team, submission, evaluation, job };
  }
  it("approves an existing current pass once, keeps evidence/scores/publication, and audits the original reason", async () => {
    const f = await fixture();
    const before = await db.getRepository(Evaluation).findOneByOrFail({ id: f.evaluation.id });
    await repair(); await repair();
    const saved = await db.getRepository(Submission).findOneByOrFail({ id: f.submission.id });
    expect(saved).toMatchObject({ status: SubmissionStatus.APPROVED, approvedAt: expect.any(Date), rejectedAt: null, rejectionReason: null, version: f.submission.version, content: f.submission.content });
    expect(Number(saved.score)).toBe(80);
    expect(await db.getRepository(Evaluation).findOneByOrFail({ id: f.evaluation.id })).toEqual(before);
    expect(await db.getRepository(AuditLog).countBy({ entityId: f.submission.id, action: AuditAction.APPROVAL })).toBe(1);
    expect(await db.getRepository(AuditLog).findOneByOrFail({ entityId: f.submission.id })).toMatchObject({ before: { rejectionReason: f.submission.rejectionReason }, metadata: { certificationStillRequiredForBuild: true } });
    expect((await db.getRepository(Team).findOneByOrFail({ id: f.team.id })).challengeStartedAt).toBeNull();
  });
  it.each(["weak criterion", "other rejection", "staff decision", "changed submission", "pending retry", "human override", "changed brief", "inactive cohort"])("preserves a proposal with %s", async scenario => {
    const f = await fixture();
    if (scenario === "weak criterion") await db.getRepository(Evaluation).update(f.evaluation.id, { aiScores: f.evaluation.aiScores!.map((score, i) => ({ ...score, score: i ? 5 : 2 })) });
    if (scenario === "other rejection") await db.getRepository(Submission).update(f.submission.id, { rejectionReason: f.submission.rejectionReason + "\nAdd a stronger testing plan" });
    if (scenario === "staff decision") await db.getRepository(Submission).update(f.submission.id, { feedback: { proposalScores: { problem: 4 } } });
    if (scenario === "changed submission") await db.getRepository(Submission).update(f.submission.id, { version: 2 });
    if (scenario === "pending retry") await db.getRepository(EvaluationJob).save({ teamId: f.team.id, stageId: f.stage.id, cohortId: f.cohort.id, status: EvaluationJobStatus.PENDING, createdAt: new Date(Date.now() + 1000) });
    if (scenario === "human override") await db.getRepository(Evaluation).update(f.evaluation.id, { humanEvaluatedAt: new Date() });
    if (scenario === "changed brief") {
      const brief = await db.getRepository(Brief).save({ cohortId: f.cohort.id, title: "Replacement brief", description: "Different problem", problemStatement: "Different", expectedOutcomes: "Different", status: BriefStatus.APPROVED });
      await db.getRepository(Team).update(f.team.id, { briefId: brief.id });
    }
    if (scenario === "inactive cohort") await db.getRepository(Cohort).update(f.cohort.id, { status: CohortStatus.ARCHIVED });
    await repair();
    expect((await db.getRepository(Submission).findOneByOrFail({ id: f.submission.id })).status).toBe(SubmissionStatus.REJECTED);
    expect(await db.getRepository(AuditLog).countBy({ entityId: f.submission.id, action: AuditAction.APPROVAL })).toBe(0);
  });
});
