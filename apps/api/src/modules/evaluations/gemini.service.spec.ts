import "reflect-metadata";
import { ConfigService } from "@nestjs/config";
import { GeminiService } from "./gemini.service";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { WARMUP_EVIDENCE_INSTRUCTIONS, WARMUP_RUBRIC } from "./warmup-rubric";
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

  function warmupReview(points: number[], ids = WARMUP_RUBRIC.criteria.map(criterion => criterion.id)) {
    const service = new GeminiService(new ConfigService());
    const generateContent = jest.fn().mockResolvedValue({ response: {
      text: () => JSON.stringify({
        scores: Object.fromEntries(ids.map((id, index) => [id, {
          score: points[index],
          explanation: "Checked the supplied source code",
        }])),
        overallFeedback: "Evidence reviewed",
        strengths: [],
        improvements: [],
      }),
    } });
    Object.assign(service, { isConfigured: true, model: { generateContent } });
    const evaluation = service.evaluateSubmission({
      ...submission,
      integerRubricScores: true,
      evaluationPrompt: WARMUP_EVIDENCE_INSTRUCTIONS,
    }, WARMUP_RUBRIC);
    return { evaluation, generateContent };
  }

  it("scores the difference between a basic single-user list and a robust warmup", async () => {
    const basic = await warmupReview([2, 0, 1, 2, 0, 0, 2]).evaluation;
    const strong = await warmupReview([3, 3, 3, 3, 3, 2, 2]).evaluation;
    expect(basic.overallScore).toBe(31.67);
    expect(strong.overallScore).toBe(93.33);
    expect(basic.scores[0]).toMatchObject({ criterionName: "HTTPS deployment", maxScore: 3 });
  });

  it.each([[1.5], [4]])("rejects a score of %s for a 0–3 criterion", async points => {
    await expect(warmupReview([points, 2, 2, 2, 2, 2, 2]).evaluation).rejects.toThrow("Failed to parse AI evaluation response");
  });

  it("requires the configured criterion IDs as keys in the Gemini warmup response", async () => {
    const ids = WARMUP_RUBRIC.criteria.map(criterion => criterion.id);
    const { evaluation, generateContent } = warmupReview(ids.map(() => 3));
    await expect(evaluation).resolves.toMatchObject({ overallScore: 100 });
    const scoreSchema = generateContent.mock.calls[0][0].generationConfig.responseSchema.properties.scores;
    expect(scoreSchema.required).toEqual(ids);
    expect(Object.keys(scoreSchema.properties)).toEqual(ids);
    expect(scoreSchema.properties.items.properties.score.type).toBe("integer");
    const wrongIds = [...ids.slice(0, -1), "usability_and_reproducibility"];
    await expect(warmupReview(ids.map(() => 3), wrongIds).evaluation).rejects.toThrow("Failed to parse AI evaluation response");
  });
});
