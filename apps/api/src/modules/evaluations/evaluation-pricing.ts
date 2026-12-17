export interface EvaluationRates { input: number; output: number; cached: number; source: string }
export interface ProviderUsage {
  promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number;
  cachedContentTokenCount?: number; totalTokenCount?: number;
}

// Standard text pricing, USD per million tokens. Snapshot on each request so
// historical estimates do not change with a model/rate change. No tools/video.
// https://ai.google.dev/gemini-api/docs/pricing#gemini-3.6-flash
export function evaluationRates(model: string, date: Date): EvaluationRates | null {
  if (model.replace(/^models\//, "") !== "gemini-3.6-flash") return null;
  const multiplier = date.getTime() < Date.parse("2027-01-01T00:00:00Z") ? 1 : 2;
  return { input: 0.75 * multiplier, output: 3.75 * multiplier, cached: 0.075 * multiplier,
    source: "Google Gemini Developer API standard text pricing" };
}

export function usageCost(usage: ProviderUsage | undefined, rates: EvaluationRates | null) {
  const valid = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
  if (!usage || !valid(usage.promptTokenCount) || !valid(usage.candidatesTokenCount)) return null;
  const input = usage.promptTokenCount, output = usage.candidatesTokenCount;
  const thinking = usage.thoughtsTokenCount ?? 0, cached = usage.cachedContentTokenCount ?? 0;
  if (!valid(thinking) || !valid(cached) || cached > input) return null;
  // Some SDK versions omit thinking usage. Do not silently undercount it.
  if (usage.totalTokenCount !== undefined && usage.totalTokenCount !== input + output + thinking) return null;
  return { input, output, thinking, cached,
    usd: rates ? ((input - cached) * rates.input + cached * rates.cached + (output + thinking) * rates.output) / 1e6 : null };
}

export interface EvaluationCallObserver {
  start(model: string, purpose: string, attempt: number): Promise<string>;
  finish(id: string, usage: ProviderUsage | undefined, success: boolean): Promise<void>;
}
