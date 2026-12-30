import "reflect-metadata";
import { ConfigService } from "@nestjs/config";
import { GeminiService } from "./gemini.service";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { WARMUP_EVIDENCE_INSTRUCTIONS, WARMUP_RUBRIC } from "./warmup-rubric";
import { PROPOSAL_EVALUATION_RUBRIC } from "./proposal-evaluation";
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

describe("Proposal response validation", () => {
  const rubric = PROPOSAL_EVALUATION_RUBRIC;
  function review(change: (response: any) => void = () => {}) {
    const response = {
      scores: Object.fromEntries(rubric.criteria.map(criterion => [criterion.id, { score: 4, explanation: "Supported by the submitted proposal." }])),
      overallFeedback: "The proposal provides strong evidence against the six criteria.",
      strengths: ["Clear delivery plan"], improvements: ["Explain testing in more detail"],
    };
    change(response);
    const service = new GeminiService(new ConfigService());
    const generateContent = jest.fn().mockResolvedValue({ response: { text: () => JSON.stringify(response) } });
    Object.assign(service, { isConfigured: true, model: { generateContent } });
    const evaluation = service.evaluateSubmission({ teamName: "Anonymous proposal", stageNumber: 3, stageName: "Submit a proposal", strictScoring: true }, rubric);
    return { evaluation, generateContent };
  }

  it("requires every proposal criterion in the provider schema without asking the provider to define score limits", async () => {
    const { evaluation, generateContent } = review();
    const result = await evaluation;
    expect(result.overallScore).toBe(80);
    const request = generateContent.mock.calls[0][0];
    const scores = request.generationConfig.responseSchema.properties.scores;
    expect(scores.required).toEqual(rubric.criteria.map(criterion => criterion.id));
    for (const criterion of rubric.criteria) {
      expect(scores.properties[criterion.id].properties).toEqual({
        score: { type: "number", description: "Score from 0 to 5, inclusive; decimal scores are allowed" },
        explanation: { type: "string" }, confidence: { type: "number" },
      });
      expect(result.scores.find(score => score.criterionId === criterion.id)).toMatchObject({ criterionName: criterion.name, maxScore: 5, score: 4 });
    }
    expect(request.contents[0].parts[0].text).toContain("Do not return criterionId, criterionName or maxScore fields");
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it("uses server rubric metadata even if the response supplies contradictory names, IDs or maxima", async () => {
    const result = await review(response => {
      response.scores.problem = { score: 4, explanation: "Problem evidence", maxScore: 100, criterionName: "Wrong label", criterionId: "wrong-id" };
      response.scores = Object.fromEntries(Object.entries(response.scores).reverse());
    }).evaluation;
    expect(result.overallScore).toBe(80);
    expect(result.scores.map(score => score.criterionId)).toEqual(rubric.criteria.map(criterion => criterion.id));
    expect(result.scores[0]).toMatchObject({ criterionId: "problem", criterionName: "Understanding of the problem", maxScore: 5, score: 4 });
  });

  it("preserves decimal proposal scores and the existing weighted calculation", async () => {
    const result = await review(response => { response.scores.problem.score = 3.5; }).evaluation;
    expect(result.scores[0].score).toBe(3.5);
    expect(result.overallScore).toBe(78.33);
  });

  it("produces the same stored scores and feedback as a previously valid array response", async () => {
    let legacyResponse: any;
    const current = await review(response => {
      legacyResponse = { ...response, scores: rubric.criteria.map(criterion => ({
        ...response.scores[criterion.id], criterionId: criterion.id, criterionName: criterion.name, maxScore: criterion.maxScore,
      })) };
    }).evaluation;
    const service = new GeminiService(new ConfigService());
    const previous = (service as any).parseEvaluationResponse(JSON.stringify(legacyResponse), rubric);
    expect(current).toMatchObject(previous);
  });

  it.each([-1, 5.5, "4", null])("rejects invalid proposal score %s with an actionable criterion diagnostic", async score => {
    const { evaluation, generateContent } = review(response => { response.scores.problem.score = score; });
    await expect(evaluation).rejects.toThrow("Criterion problem requires a numeric score from 0 to 5.");
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it("identifies a missing criterion without reducing the rubric", async () => {
    await expect(review(response => { delete response.scores.impact; }).evaluation).rejects.toThrow("Missing rubric criterion: impact.");
  });

  it("rejects unrecognized criteria without echoing provider text", async () => {
    await expect(review(response => { response.scores['untrusted-secret-value'] = { score: 4, explanation: "Extra" }; }).evaluation)
      .rejects.toThrow("The response included an unrecognized rubric criterion ID.");
  });

  it("requires evidence explanations and complete overall feedback", async () => {
    await expect(review(response => { response.scores.capacity.explanation = " "; }).evaluation).rejects.toThrow("Missing explanation for rubric criterion: capacity.");
    await expect(review(response => { response.strengths = null; }).evaluation).rejects.toThrow("The response requires overall feedback and lists of strengths and improvements.");
  });

  it("keeps malformed response snippets out of staff errors and server logs", async () => {
    const service = new GeminiService(new ConfigService());
    const log = jest.spyOn((service as any).logger, "error").mockImplementation(() => {});
    try {
      expect(() => (service as any).parseEvaluationResponse('{"confidential-marker":oops}', rubric, true)).toThrow("The provider returned invalid or incomplete JSON.");
      expect(JSON.stringify(log.mock.calls)).not.toContain("confidential-marker");
      expect(log.mock.calls[0][1]).toEqual({ error: expect.objectContaining({ message: expect.stringContaining("invalid or incomplete JSON") }) });
    } finally { log.mockRestore(); }
  });
});
