import { ConfigService } from "@nestjs/config";
import { GeminiService } from "./gemini.service";

describe("Provider call metering", () => {
  function setup() {
    const service = new GeminiService(new ConfigService({ GEMINI_MODEL: "gemini-3.6-flash" }));
    const generate = jest.fn();
    Object.assign(service, { isConfigured: true, model: { generateContent: generate }, delay: jest.fn() });
    const observer = { start: jest.fn().mockResolvedValue("call-id"), finish: jest.fn().mockResolvedValue(undefined) };
    return { service, generate, observer };
  }
  it("retains usage before rejecting malformed or invalid scores", async () => {
    const { service, generate, observer } = setup();
    const usage = { promptTokenCount: 120, candidatesTokenCount: 10, totalTokenCount: 130 };
    generate.mockResolvedValue({ response: { text: () => "invalid-json", usageMetadata: usage } });
    await expect(service.evaluateSubmission({ teamName: "Fake", stageNumber: 3, stageName: "Proposal", strictScoring: true },
      { criteria: [] }, undefined, observer)).rejects.toThrow();
    expect(observer.finish).toHaveBeenCalledWith("call-id", usage, true);
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("records every provider retry and the separate code-quality request", async () => {
    const { service, generate, observer } = setup();
    generate.mockRejectedValueOnce(new Error("429"))
      .mockResolvedValue({ response: { text: () => "{}", usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 } } });
    await (service as any).callGeminiWithRetry("synthetic", undefined, 3, observer, "Rubric scoring");
    await service.analyzeCodeQuality({ repoUrl: "https://github.com/example/fake", languages: [], commits: [], fileCount: 1, totalLines: 0 }, observer);
    expect(observer.start.mock.calls.map(call => [call[1], call[2]])).toEqual([
      ["Rubric scoring", 1], ["Rubric scoring", 2], ["Code quality review", 1],
    ]);
    expect(observer.finish).toHaveBeenNthCalledWith(1, "call-id", undefined, false);
    expect(observer.finish).toHaveBeenCalledTimes(3);
  });
  it("does not reissue a provider request when usage persistence fails", async () => {
    const { service, generate, observer } = setup();
    generate.mockResolvedValue({ response: { text: () => "{}" } });
    observer.finish.mockRejectedValue(new Error("database unavailable"));
    await expect((service as any).callGeminiWithRetry("synthetic", undefined, 3, observer)).rejects.toThrow("database unavailable");
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("keeps concurrent job observers isolated", async () => {
    const { service, generate, observer } = setup();
    const other = { start: jest.fn().mockResolvedValue("other-call"), finish: jest.fn().mockResolvedValue(undefined) };
    generate.mockImplementation(async (request: any) => ({ response: { text: () => request.contents[0].parts[0].text,
      usageMetadata: { promptTokenCount: request.contents[0].parts[0].text === "one" ? 1 : 2, candidatesTokenCount: 3 } } }));
    await Promise.all([
      (service as any).callGeminiWithRetry("one", undefined, 3, observer),
      (service as any).callGeminiWithRetry("two", undefined, 3, other),
    ]);
    expect(observer.finish).toHaveBeenCalledWith("call-id", expect.objectContaining({ promptTokenCount: 1 }), true);
    expect(other.finish).toHaveBeenCalledWith("other-call", expect.objectContaining({ promptTokenCount: 2 }), true);
  });
});
