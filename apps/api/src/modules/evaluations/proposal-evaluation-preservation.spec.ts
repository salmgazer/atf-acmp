import { EvaluationsService } from "./evaluations.service";
import { Evaluation } from "@/database/entities/evaluation.entity";
import { proposalEvaluationContext } from "./proposal-evaluation";

describe("Successful proposal evaluations stay intact", () => {
  const stage: any = { id: "proposal", cohortId: "cohort", workflowKey: "proposal", isActive: true, requiresAiEvaluation: true };
  const team: any = { id: "team", cohortId: "cohort", status: "forming", registeredAt: new Date(), briefId: "brief", briefAssignmentId: "assignment" };
  const submission: any = { id: "submission", teamId: team.id, stageId: stage.id, status: "pending_approval", version: 3, submittedAt: new Date(), content: { briefId: team.briefId } };

  it.each([true, false])("does not enqueue or change an already successful evaluation (published=%s)", async isPublished => {
    const evaluation = { id: "successful", proposalContext: proposalEvaluationContext(stage, team, submission), aiEvaluatedAt: new Date(), finalScore: 80,
      isPublished, publishedResult: isPublished ? { finalScore: 80, aiFeedback: "Existing released feedback" } : null };
    const before = JSON.stringify(evaluation);
    const manager: any = { existsBy: jest.fn().mockResolvedValue(true), findOneBy: jest.fn((entity) => entity === Evaluation ? evaluation : null), save: jest.fn(), update: jest.fn(), create: jest.fn() };
    const service: EvaluationsService = Object.create(EvaluationsService.prototype);
    expect(await service.recordProposalJob(manager, stage, team, submission)).toBeUndefined();
    expect(manager.save).not.toHaveBeenCalled(); expect(manager.update).not.toHaveBeenCalled();
    expect(JSON.stringify(evaluation)).toBe(before);
  });

  it("keeps approved proposals out of automatic re-evaluation", async () => {
    const manager: any = { existsBy: jest.fn(), findOneBy: jest.fn(), save: jest.fn(), update: jest.fn() };
    const service: EvaluationsService = Object.create(EvaluationsService.prototype);
    expect(await service.recordProposalJob(manager, stage, team, { ...submission, status: "approved", approvedAt: new Date() })).toBeUndefined();
    expect(manager.findOneBy).not.toHaveBeenCalled(); expect(manager.save).not.toHaveBeenCalled(); expect(manager.update).not.toHaveBeenCalled();
  });
});
