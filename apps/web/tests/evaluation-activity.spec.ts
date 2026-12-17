import { test, expect } from "@playwright/test";

const cohortId = "599653e3-5625-4d6b-b700-018259e3bb11";
const stageId = "904492e7-cdbf-4d4c-aebb-425edc4a2610";
const jobId = "4e88742f-7b58-48f5-b43a-6697df9c8245";
const spend = { estimatedUsd: 0.0123, requests: 2, unpricedRequests: 0, inputTokens: 2000, outputTokens: 1000, thinkingTokens: 1000, cachedTokens: 0 };

for (const mobile of [false, true]) test(`staff inspect real job activity and scoped spend ${mobile ? "on mobile" : "on desktop"}`, async ({ page, context }) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  const user = { id: "staff", email: "staff@example.test", role: "program_manager", firstName: "Test" };
  await context.addCookies([{ name: "auth_token", value: "present", url: "http://localhost:63781" }, { name: "auth_portal", value: "staff", url: "http://localhost:63781" }]);
  await page.addInitScript(({ user, cohortId }) => {
    localStorage.setItem("auth_token", "test-token");
    localStorage.setItem("acmp-auth-store", JSON.stringify({ state: { user, token: "test-token", portal: "staff", isAuthenticated: true }, version: 0 }));
    localStorage.setItem("acmp-staff-cohort-store", JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, cohortId });
  const errors: string[] = [], spendScopes: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  let polls = 0;
  const job = { id: jobId, teamId: "fake-team", cohortId, stageId, status: "processing", progress: 60,
    currentStep: "generate-scores", attempts: 0, maxAttempts: 3, createdAt: "2026-12-16T12:00:00Z",
    team: { id: "fake-team", name: "Synthetic team" }, stage: { id: stageId, name: "Submit a proposal", number: 3 }, spend };
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    let data: unknown = [];
    if (path.endsWith("/auth/me")) data = user;
    else if (path.endsWith("/cohorts")) data = { data: [{ id: cohortId, name: "Synthetic QA cohort", status: "active" }], total: 1 };
    else if (path.endsWith("/stages")) data = [{ id: stageId, cohortId, number: 3, name: "Submit a proposal", isActive: true, requiresAiEvaluation: true, workflowKey: "proposal", requirements: {} }];
    else if (path.endsWith("/evaluations/spend")) { spendScopes.push(url.search); data = spend; }
    else if (path.endsWith("/evaluations/jobs")) data = { data: [job, { ...job, id: "old-job", status: "completed", team: { id: "old", name: "Historical team" }, spend: null }], total: 2, page: 1, limit: 20 };
    else if (path.endsWith("/activity")) {
      polls++;
      data = { job, spend, events: [{ id: "1", createdAt: job.createdAt, kind: "readme", message: "Read repository README for project documentation." },
        ...(polls > 1 ? [{ id: "2", createdAt: job.createdAt, kind: "source", message: "Loaded 3 bounded source samples." }] : [])],
        calls: [{ id: "call", model: "gemini-3.6-flash", purpose: "Rubric scoring", attempt: 1, status: "received",
          startedAt: job.createdAt, inputTokens: 2000, outputTokens: 1000, thinkingTokens: 1000, estimatedUsd: 0.0123 }] };
    } else if (path.endsWith("/queue/status")) data = { waiting: 0, active: 1, completed: 0, failed: 0, delayed: 0, paused: false };
    else if (path.endsWith("/evaluations")) data = { data: [], total: 0 };
    else if (path.includes("/evaluations/stats/")) data = { totalTeams: 2, evaluated: 0, pending: 2, failed: 0, averageScore: 0 };
    await route.fulfill({ json: data });
  });
  await page.goto("/staff/evaluations");
  await expect(page.getByRole("region", { name: "Evaluation AI spend" })).toContainText("$0.0123");
  await page.getByLabel("Stage", { exact: true }).click();
  await page.getByRole("option", { name: "Stage 3: Submit a proposal" }).click();
  await expect.poll(() => spendScopes.some(scope => scope.includes(`stageId=${stageId}`))).toBe(true);
  await page.getByRole("tab", { name: "Jobs" }).click();
  const row = page.getByRole("row").filter({ hasText: "Synthetic team" });
  await row.getByRole("button", { name: "View activity" }).click();
  const dialog = page.getByRole("dialog", { name: "Evaluation activity" });
  await expect(dialog).toContainText("Read repository README");
  await expect(dialog).toContainText("gemini-3.6-flash");
  await expect(dialog).toContainText("2,000 input + 2,000 output tokens");
  await expect(dialog).toContainText("Loaded 3 bounded source samples.", { timeout: 10000 });
  if (mobile) await expect(dialog).toBeInViewport();
  await page.screenshot({ path: `/tmp/acmp-evaluation-activity-${mobile ? "mobile" : "desktop"}.png` });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: "Historical team" })).toContainText("Not tracked");
  expect(errors).toEqual([]);
});
