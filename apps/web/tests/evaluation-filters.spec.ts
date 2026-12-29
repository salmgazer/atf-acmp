import { test, expect, type Page, type BrowserContext } from "@playwright/test";

const cohortId = "599653e3-5625-4d6b-b700-018259e3bb11";
const stageId = "904492e7-cdbf-4d4c-aebb-425edc4a2610";
const statuses = ["pending", "processing", "completed", "failed", "cancelled"];
const jobs = Array.from({ length: 32 }, (_, i) => ({
  id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, cohortId, stageId, teamId: `team-${i + 1}`,
  team: { id: `team-${i + 1}`, name: `Cedar Team ${String(i + 1).padStart(2, "0")}` },
  stage: { id: stageId, name: "Team warmup", number: 4 }, status: statuses[i % 5],
  attempts: 3, maxAttempts: 3, progress: 60, createdAt: "2026-12-18T11:00:00Z",
  ...(i % 5 === 3 ? { error: "Provider HTTP 429: retry limit reached", errorStack: "Error: provider HTTP 429\n at evaluate (/app/evaluator.js:42:3)\n key=[REDACTED]" } : {}),
}));

async function setup(page: Page, context: BrowserContext) {
  const user = { id: "staff", email: "staff@example.test", role: "program_manager", firstName: "Test" };
  await context.addCookies([{ name: "auth_token", value: "present", url: "http://localhost:63781" }, { name: "auth_portal", value: "staff", url: "http://localhost:63781" }]);
  await page.addInitScript(({ user, cohortId }) => {
    localStorage.setItem("auth_token", "test-token");
    localStorage.setItem("acmp-auth-store", JSON.stringify({ state: { user, token: "test-token", portal: "staff", isAuthenticated: true }, version: 0 }));
    localStorage.setItem("acmp-staff-cohort-store", JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, cohortId });
  const requests: Array<{ path: string; page: number; limit: number; search: string; status: string | null; published: string | null; latestOnly: string | null }> = [];
  const errors: string[] = [], writes: string[] = [];
  const state = { reduced: false, missingFailure: false, recovered: false };
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (route.request().method() !== "GET") writes.push(path);
    let data: unknown = [];
    if (path.endsWith("/auth/me")) data = user;
    else if (path.endsWith("/cohorts")) data = { data: [{ id: cohortId, name: "Synthetic QA cohort", status: "active" }], total: 1 };
    else if (path.endsWith("/stages")) data = [{ id: stageId, cohortId, number: 4, name: "Team warmup", isActive: true, requiresAiEvaluation: true, workflowKey: "warmup", requirements: {} }];
    else if (path.endsWith("/evaluations/spend")) data = { estimatedUsd: 0, requests: 0, unpricedRequests: 0 };
    else if (path.endsWith("/queue/status")) data = { waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0, paused: true };
    else if (path.endsWith("/evaluations/jobs") || path.endsWith("/evaluations")) {
      const p = { path, page: Number(url.searchParams.get("page") || 1), limit: Number(url.searchParams.get("limit") || 20), search: url.searchParams.get("search") || "", status: url.searchParams.get("status"), published: url.searchParams.get("isPublished"), latestOnly: url.searchParams.get("latestOnly") };
      requests.push(p);
      let rows = state.reduced ? jobs.slice(0, 10) : jobs;
      rows = rows.filter(j => j.team.name.toLowerCase().includes(p.search.toLowerCase()) && (!p.status || j.status === p.status));
      if (state.recovered && p.status === "failed" && p.latestOnly !== "false") rows = rows.filter(j => j !== jobs[3]);
      const results = path.endsWith("/evaluations") ? rows.map((j, i) => ({ ...j, aiScores: [], aiOverallScore: 80, finalScore: 80, isPublished: i % 2 === 0 })).filter(e => p.published == null || e.isPublished === (p.published === "true")) : rows;
      data = { data: results.slice((p.page - 1) * p.limit, p.page * p.limit), total: results.length, page: p.page, limit: p.limit };
    } else if (path.endsWith("/activity")) {
      const job = jobs.find(j => path.includes(j.id))!;
      data = { job: { ...job, ...(state.missingFailure ? { error: undefined, errorStack: undefined } : {failureGuidance:{code:"provider_rate_limit",title:"The evaluation provider has reached a request limit",summary:"The provider limited requests. This is not a score for the team's work.",actions:["Wait for the request limit to reset, or check the provider account's quota and billing.","Retry failed jobs once capacity is available."],retry:"staff_review"}}) }, events: [{ id: "1", createdAt: job.createdAt, kind: "error", message: "Evaluation failed. Review the job error before retrying." }], calls: [], spend: null };
    }
    await route.fulfill({ json: data });
  });
  await page.goto("/staff/evaluations");
  await expect(page.getByRole("tab", { name: /Evaluations \(32\)/ })).toBeVisible();
  return { requests, errors, writes, state };
}

test("both tables paginate all records and server-side team search resets their pages", async ({ page, context }) => {
  const state = await setup(page, context);
  const results = page.getByRole("region", { name: "Evaluation results pagination" });
  await expect(results).toContainText("1-25 of 32");
  await results.getByRole("button", { name: "Next page" }).click();
  await expect(results).toContainText("26-32 of 32");
  await expect(page.getByRole("row").filter({ hasText: "Cedar Team 32" })).toBeVisible();
  await page.getByRole("tab", { name: /Jobs \(32\)/ }).click();
  const pagination = page.getByRole("region", { name: "Evaluation jobs pagination" });
  await expect(pagination).toContainText("1-25 of 32");
  await pagination.getByRole("button", { name: "Next page" }).click();
  await expect(pagination).toContainText("26-32 of 32");
  await page.getByLabel("Search teams", { exact: true }).fill("cedar team 32");
  await expect(pagination).toContainText("1-1 of 1");
  expect(state.requests.some(r => r.path.endsWith("/jobs") && r.search === "cedar team 32" && r.page === 1)).toBe(true);
  await page.getByRole("tab", { name: /Evaluations/ }).click();
  await expect(results).toContainText("1-1 of 1");
  await page.getByRole("button", { name: "Clear team search" }).click();
  await expect(results).toContainText("1-25 of 32");
  await page.getByLabel("Publication", { exact: true }).click();
  await page.getByRole("option", { name: "Published", exact: true }).click();
  await expect(results).toContainText("1-16 of 16");
  expect(state.requests.some(r => r.published === "true" && r.page === 1)).toBe(true);
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

test("failed view defaults to unresolved work and retains recovered attempts in history", async ({ page, context }) => {
  const state = await setup(page, context);
  state.state.recovered = true;
  await page.getByRole("tab", { name: /Jobs/ }).click();
  await page.getByLabel("Job status", { exact: true }).click();
  await page.getByRole("option", { name: "Failed", exact: true }).click();
  const pagination = page.getByRole("region", { name: "Evaluation jobs pagination" });
  await expect(pagination).toContainText("1-5 of 5");
  expect(state.requests.some(r => r.status === "failed" && r.latestOnly === "true")).toBe(true);
  await expect(page.getByRole("row").filter({ hasText: "Cedar Team 04" })).toHaveCount(0);
  await page.getByLabel("Failure view", { exact: true }).click();
  await page.getByRole("option", { name: "All failed attempts (history)", exact: true }).click();
  await expect(pagination).toContainText("1-6 of 6");
  await expect(page.getByRole("row").filter({ hasText: "Cedar Team 04" })).toBeVisible();
  expect(state.requests.some(r => r.status === "failed" && r.latestOnly === "false")).toBe(true);
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

test("job statuses filter server-side, page size changes reset pagination and polling clamps disappearing pages", async ({ page, context }) => {
  const state = await setup(page, context);
  await page.getByRole("tab", { name: /Jobs/ }).click();
  const pagination = page.getByRole("region", { name: "Evaluation jobs pagination" });
  await pagination.getByRole("button", { name: "Next page" }).click();
  await page.getByLabel("Job status", { exact: true }).click();
  await page.getByRole("option", { name: "Failed", exact: true }).click();
  await expect(pagination).toContainText("1-6 of 6");
  expect(state.requests.some(r => r.status === "failed" && r.page === 1)).toBe(true);
  await pagination.getByRole("combobox", { name: "Rows per page" }).click();
  await page.getByRole("option", { name: "100", exact: true }).click();
  await expect.poll(() => state.requests.some(r => r.status === "failed" && r.limit === 100 && r.page === 1)).toBe(true);
  await page.getByLabel("Job status", { exact: true }).click();
  await page.getByRole("option", { name: "All job statuses", exact: true }).click();
  await pagination.getByRole("combobox", { name: "Rows per page" }).click();
  await page.getByRole("option", { name: "25", exact: true }).click();
  await pagination.getByRole("button", { name: "Next page" }).click();
  await expect(pagination).toContainText("26-32 of 32");
  state.state.reduced = true;
  await expect(pagination).toContainText("1-10 of 10", { timeout: 12000 });
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

for (const mobile of [false, true]) test(`failed jobs expose their error and technical log ${mobile ? "on mobile" : "on desktop"}`, async ({ page, context }) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  const state = await setup(page, context);
  await page.getByRole("tab", { name: /Jobs/ }).click();
  const row = page.getByRole("row").filter({ hasText: "Cedar Team 04" });
  await row.getByRole("button", { name: "View failure log" }).click();
  const dialog = page.getByRole("dialog", { name: "Evaluation activity" });
  await expect(dialog).toContainText("Provider HTTP 429: retry limit reached");
  await expect(dialog).toContainText("Attempts: 3 / 3");
  await expect(dialog.getByRole("heading",{name:"The evaluation provider has reached a request limit"})).toBeVisible();
  await expect(dialog).toContainText("What to do next");
  await expect(dialog).toContainText("Retry failed jobs once capacity is available.");
  await dialog.getByText("Technical error log", { exact: true }).click();
  await expect(dialog.locator("pre")).toContainText("/app/evaluator.js:42:3");
  await expect(dialog).toBeInViewport();
  await page.screenshot({ path: `/tmp/acmp-evaluation-failure-${mobile ? "mobile" : "desktop"}.png` });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  state.state.missingFailure = true;
  await page.reload();
  await page.getByRole("tab", { name: /Jobs/ }).click();
  await page.getByRole("row").filter({ hasText: "Cedar Team 04" }).getByRole("button", { name: "View failure log" }).click();
  await expect(page.getByRole("dialog")).toContainText("No failure message was recorded");
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});
