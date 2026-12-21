import { NotificationsService } from "@/modules/notifications/notifications.service";
import { NotificationType } from "@/database/entities/notification.entity";
import { publicReviewText, publicStageView } from "./public-review-text";

describe("Public evaluation wording", () => {
  it("removes evaluator attribution while preserving programme and project AI references", () => {
    expect(publicReviewText("Approved by AI after all six criteria met the pass mark.")).toBe("Approved after all six criteria met the pass mark.");
    expect(publicReviewText("AI evaluation could not finish. Gemini-2.5-flash failed.")).not.toMatch(/\bAI\b|Gemini/i);
    expect(publicReviewText("Responsible AI and AI solution fit for the ATF AI Challenge")).toBe("Responsible AI and AI solution fit for the ATF AI Challenge");
  });
  it("neutralizes historical assessment notifications without changing project or chat content", () => {
    const service = Object.create(NotificationsService.prototype) as any;
    const message = { type: NotificationType.SUBMISSION_APPROVED, body: "Approved by AI after all six criteria met the pass mark.",
      summary: "AI assessment complete", data: { rejectionReason: "AI requested changes" } };
    expect(service.mapToResponse(message)).toMatchObject({ body: "Approved after all six criteria met the pass mark.", summary: "assessment complete", data: { rejectionReason: "Changes requested" } });
    expect(service.mapToResponse({ ...message, type: NotificationType.CHAT_MESSAGE })).toMatchObject({ body: message.body });
    expect(publicReviewText(null)).toBeNull();
  });
  it("excludes private stage configuration without mutating staff configuration", () => {
    const stage = { requiresAiEvaluation: true, evaluationPrompt: "PRIVATE", aiWeight: 0.4, requirements: { proposalAiAutoApproval: true, exerciseUrl: "https://example.test" } };
    expect(publicStageView(stage)).toMatchObject({ requirements: { exerciseUrl: "https://example.test" } });
    expect(JSON.stringify(publicStageView(stage))).not.toMatch(/requiresAiEvaluation|evaluationPrompt|proposalAiAutoApproval|PRIVATE/);
    expect(stage.evaluationPrompt).toBe("PRIVATE");
  });
});
