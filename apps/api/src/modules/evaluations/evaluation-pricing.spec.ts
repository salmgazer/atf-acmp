import { evaluationRates, usageCost } from "./evaluation-pricing";

describe("Evaluation spend accounting", () => {
  const rates = evaluationRates("gemini-3.6-flash", new Date("2026-12-16T00:00:00Z"));
  it("accounts for cached input and thinking tokens separately", () => {
    expect(usageCost({ promptTokenCount: 1000, candidatesTokenCount: 100, thoughtsTokenCount: 200,
      cachedContentTokenCount: 400, totalTokenCount: 1300 }, rates)).toEqual({
      input: 1000, output: 100, thinking: 200, cached: 400, usd: 0.001605,
    });
  });
  it("snapshots the published pricing boundary", () => {
    expect(evaluationRates("gemini-3.6-flash", new Date("2027-01-01T00:00:00Z"))?.output).toBe(7.5);
    expect(rates?.output).toBe(3.75);
  });
  it("does not invent usage for absent or inconsistent metadata", () => {
    expect(usageCost(undefined, rates)).toBeNull();
    expect(usageCost({ promptTokenCount: 100, candidatesTokenCount: 10, totalTokenCount: 150 }, rates)).toBeNull();
    expect(usageCost({ promptTokenCount: 100, candidatesTokenCount: 10, cachedContentTokenCount: 101 }, rates)).toBeNull();
    expect(usageCost({ promptTokenCount: -1, candidatesTokenCount: 10 }, rates)).toBeNull();
  });
  it("records measured tokens without guessing prices for unknown models", () => {
    expect(usageCost({ promptTokenCount: 100, candidatesTokenCount: 10 }, evaluationRates("future-model", new Date())))
      .toMatchObject({ input: 100, output: 10, usd: null });
  });
});
