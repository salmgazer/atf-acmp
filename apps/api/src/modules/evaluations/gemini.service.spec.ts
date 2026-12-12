import "reflect-metadata";
import { ConfigService } from "@nestjs/config";
import { GeminiService } from "./gemini.service";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { unmetWarmupRequirements, WARMUP_EVIDENCE_INSTRUCTIONS, WARMUP_RUBRIC } from "./warmup-rubric";
describe("AI rubric identifier contract", () => {
  const rubric = { criteria: [{ id: "warmup_web_app", name: "Deployed web application", description: "Source and deployment evidence", maxScore: 1, weight: 100 }] };
  const submission = { teamName: "Synthetic team", stageNumber: 4, stageName: "Team warmup" };
  it("bounds provider requests so stalled evaluations can retry", () => {
    const model = jest.spyOn(GoogleGenerativeAI.prototype, "getGenerativeModel");
    try {
      new GeminiService(new ConfigService({ GEMINI_API_KEY: "synthetic-test-key" })).onModuleInit();
      expect(model).toHaveBeenCalledWith(expect.objectContaining({ model: expect.any(String) }), { timeout: 60000 });
    } finally { model.mockRestore(); }
  });
  it("supplies the exact machine identifiers required by the score validator", () => {
    const prompt = (new GeminiService(new ConfigService()) as any).buildSubmissionEvaluationPrompt(submission, rubric);
    expect(prompt).toContain("ID warmup_web_app: Deployed web application");
    expect(prompt).toContain("using the exact criterion IDs shown above");
  });
  it("validates and records a structured single-criterion AI response", async () => {
    const service = new GeminiService(new ConfigService());
    (service as any).isConfigured = true;
    (service as any).model = { generateContent: jest.fn().mockResolvedValue({ response: { text: () => JSON.stringify({ scores: [{ criterionId: "warmup_web_app", criterionName: "Deployed web application", score: 1, maxScore: 1, explanation: "Source and reachable page support the app", confidence: 0.9 }], overallFeedback: "Evidence reviewed", strengths: ["Deployment"], improvements: ["More testing"], overallConfidence: 0.9 }) } }) };
    await expect(service.evaluateSubmission(submission, rubric)).resolves.toMatchObject({ overallScore: 100, feedback: "Evidence reviewed", scores: [{ criterionId: "warmup_web_app", score: 1 }] });
  });

  function warmupReview(points: number[]) {
    const service = new GeminiService(new ConfigService());
    const generateContent = jest.fn().mockResolvedValue({ response: {
      text: () => JSON.stringify({
        scores: WARMUP_RUBRIC.criteria.map((criterion, index) => ({
          criterionId: criterion.id,
          score: points[index],
          explanation: "Checked the supplied source code",
        })),
        overallFeedback: "Evidence reviewed",
        strengths: [],
        improvements: [],
      }),
    } });
    Object.assign(service, { isConfigured: true, model: { generateContent } });
    return service.evaluateSubmission({
      ...submission,
      integerRubricScores: true,
      evaluationPrompt: WARMUP_EVIDENCE_INSTRUCTIONS,
    }, WARMUP_RUBRIC);
  }

  it("gives different quality scores to basic and strong warmups while allowing both to pass", async () => {
    const basic = await warmupReview([2, 2, 2, 0, 0, 2]);
    const strong = await warmupReview([3, 3, 3, 3, 2, 2]);
    expect(basic.overallScore).toBe(46.67);
    expect(strong.overallScore).toBe(91.67);
    expect(unmetWarmupRequirements(basic.scores)).toEqual([]);
    expect(unmetWarmupRequirements(strong.scores)).toEqual([]);
    expect(basic.scores[0]).toMatchObject({ criterionName: "Deployment", maxScore: 3 });
  });

  it("requires evidence of each core function regardless of the overall quality score", async () => {
    const result = await warmupReview([3, 3, 1, 3, 3, 3]);
    expect(result.overallScore).toBe(86.67);
    expect(unmetWarmupRequirements(result.scores)).toEqual(["Task completion"]);
  });

  it.each([[1.5], [4]])("rejects a score of %s for a 0–3 criterion", async points => {
    await expect(warmupReview([points, 2, 2, 2, 2, 2])).rejects.toThrow("Failed to parse AI evaluation response");
  });
});
