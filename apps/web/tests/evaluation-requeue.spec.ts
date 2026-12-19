import { test, expect, type Page, type BrowserContext } from "@playwright/test";

const cohortId = "599653e3-5625-4d6b-b700-018259e3bb11";
const stageId = "904492e7-cdbf-4d4c-aebb-425edc4a2610";
const jobId = "dab1945b-921f-4514-859d-40834ee5a85a";

async function setup(page: Page, context: BrowserContext, role = "program_manager", status = "failed", requeueResult: { queued: number; skipped: number; failed: number; skipReasons?: Record<string, number> } = { queued: 32, skipped: 1, failed: 0 }) {
  const user = { id: "staff", email: "staff@example.test", role, firstName: "Test" };
  await context.addCookies([{ name: "auth_token", value: "present", url: "http://localhost:63781" }, { name: "auth_portal", value: "staff", url: "http://localhost:63781" }]);
  await page.addInitScript(({ user, cohortId }) => {
    localStorage.setItem("auth_token", "test-token");
    localStorage.setItem("acmp-auth-store", JSON.stringify({ state: { user, token: "test-token", portal: "staff", isAuthenticated: true }, version: 0 }));
    localStorage.setItem("acmp-staff-cohort-store", JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, cohortId });
  const writes: Array<{ path: string; data: unknown }> = [], errors: string[] = [], reads: string[] = [];
  let activated = false;
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (route.request().method() === "GET") reads.push(path);
    let data: unknown = [];
    if (route.request().method() !== "GET") {
      writes.push({ path, data: route.request().postData() ? route.request().postDataJSON() : undefined });
      if (path.endsWith("/resume") || path.endsWith("/trigger")) activated = true;
      data = path.endsWith("/requeue") ? requeueResult : path.endsWith("/trigger") ? { queued: 1, skipped: 0 } : { id: "new-job" };
    } else if (path.endsWith("/auth/me")) data = user;
    else if (path.endsWith("/cohorts")) data = { data: [{ id: cohortId, name: "Synthetic QA cohort", status: "active" }], total: 1 };
    else if (path.endsWith("/stages")) data = [{ id: stageId, cohortId, number: 4, name: "Team warmup", isActive: true, requiresAiEvaluation: true, workflowKey: "warmup", requirements: {} }];
    else if (path.endsWith("/evaluations/spend")) data = { estimatedUsd: 0, requests: 0, unpricedRequests: 0 };
    else if (path.endsWith("/queue/status")) data = { waiting: 10, active: 0, completed: 0, failed: 33, delayed: 0, paused: !activated,
      activeScope: activated ? { cohortId, stageId, stageName: "Team warmup", stageNumber: 4 } : null };
    else if (path.endsWith("/evaluations/jobs")) data = { data: [{ id: jobId, teamId: "team", cohortId, stageId, status, attempts: 3, maxAttempts: 3,
      progress: 60, createdAt: "2026-12-18T12:00:00Z", team: { id: "team", name: "Synthetic Cedar Team" }, stage: { id: stageId, number: 4, name: "Team warmup" } }], total: 33, page: Number(url.searchParams.get("page") || 1), limit: 25 };
    else if (path.endsWith("/evaluations")) data = { data: [], total: 0 };
    await route.fulfill({ json: data });
  });
  await page.goto("/staff/evaluations");
  await page.getByRole("tab", { name: /Jobs/ }).click();
  return { writes, errors, reads };
}

for (const status of ["failed", "cancelled"]) test(`staff can re-enqueue an exhausted ${status} job`, async ({ page, context }) => {
  const state = await setup(page, context, "program_manager", status);
  await page.getByRole("button", { name: "Job actions for Synthetic Cedar Team" }).click();
  await page.getByRole("menuitem", { name: "Re-enqueue", exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0].path).toBe(`/api/admin/evaluations/jobs/${jobId}/retry`);
  expect(state.errors).toEqual([]);
});

for (const mobile of [false, true]) test(`bulk re-enqueue confirms stage scope and includes all pages ${mobile ? "on mobile" : "on desktop"}`, async ({ page, context }) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  const state = await setup(page, context);
  await expect(page.getByRole("button", { name: "Re-enqueue jobs", exact: true })).toBeDisabled();
  await page.getByLabel("Stage", { exact: true }).click();
  await page.getByRole("option", { name: "Stage 4: Team warmup", exact: true }).click();
  await page.getByRole("button", { name: "Re-enqueue jobs", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Re-enqueue evaluation jobs" });
  await expect(dialog).toContainText("Stage 4: Team warmup");
  await expect(dialog).toContainText("across every page");
  await expect(dialog).toContainText("Previous logs and spend are retained");
  await dialog.getByLabel("Jobs to re-enqueue", { exact: true }).click();
  await page.getByRole("option", { name: "Cancelled only", exact: true }).click();
  await dialog.getByRole("button", { name: "Re-enqueue matching jobs", exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0]).toEqual({ path: "/api/admin/evaluations/jobs/requeue", data: { cohortId, stageId, statuses: ["cancelled"] } });
  expect(state.writes.some(write => write.path.includes("/resume"))).toBe(false);
  await expect(page.getByText("32 re-enqueued · 1 skipped · 0 could not be re-enqueued", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Activate Stage 4", exact: true })).toBeVisible();
  expect(state.errors).toEqual([]);
});

test("read-only staff cannot re-enqueue jobs or activate a stage queue", async ({ page, context }) => {
  const state = await setup(page, context, "viewer");
  await expect(page.getByRole("button", { name: "Re-enqueue jobs", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Job actions for Synthetic Cedar Team" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Activate Stage 4", exact: true })).toHaveCount(0);
  expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
  expect(state.reads.some(path => path.endsWith("/queue/status"))).toBe(false);
});

test("manual queue activation sends only the selected cohort/stage and identifies the running stage", async ({ page, context }) => {
  const state = await setup(page, context);
  await page.getByLabel("Stage", { exact: true }).click();
  await page.getByRole("option", { name: "Stage 4: Team warmup", exact: true }).click();
  await page.getByRole("button", { name: "Activate Stage 4", exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0]).toEqual({ path: "/api/admin/evaluations/queue/resume", data: { cohortId, stageId } });
  await expect(page.getByText("Running: Stage 4 · Team warmup", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stage 4 active", exact: true })).toBeDisabled();
  expect(state.errors).toEqual([]);
});

test("starting a warmup evaluation explicitly activates only warmup", async ({ page, context }) => {
  const state = await setup(page, context);
  await page.getByRole("button", { name: "Trigger Evaluation", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Trigger AI Evaluation", exact: true });
  await dialog.getByLabel("Stage", { exact: true }).click();
  await page.getByRole("option", { name: "Stage 4: Team warmup", exact: true }).click();
  await expect(dialog).toContainText("proposal evaluation is never started as a dependency");
  await dialog.getByRole("button", { name: "Start AI evaluation", exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0]).toEqual({ path: "/api/admin/evaluations/trigger", data: { cohortId, stageId, activate: true } });
  expect(state.errors).toEqual([]);
});

test("zero queued shows a warning and persistent skip reasons without activating the queue", async ({ page, context }) => {
  const state = await setup(page, context, "program_manager", "failed", { queued: 0, skipped: 48, failed: 0,
    skipReasons: { "Submission has changed since this evaluation": 30, "Current submission is already evaluated": 18 } });
  await page.getByLabel("Stage", { exact: true }).click();
  await page.getByRole("option", { name: "Stage 4: Team warmup", exact: true }).click();
  await page.getByRole("button", { name: "Re-enqueue jobs", exact: true }).click();
  await page.getByRole("dialog", { name: "Re-enqueue evaluation jobs" }).getByRole("button", { name: "Re-enqueue matching jobs", exact: true }).click();
  await expect(page.locator('[data-sonner-toast][data-type="warning"]')).toContainText("0 re-enqueued · 48 skipped");
  const results = page.getByRole("status", { name: "Re-enqueue results", exact: true });
  await expect(results).toContainText("No jobs were re-enqueued");
  await expect(results).toContainText("Submission has changed since this evaluation: 30");
  await expect(results).toContainText("Current submission is already evaluated: 18");
  expect(state.writes).toEqual([{ path: "/api/admin/evaluations/jobs/requeue", data: { cohortId, stageId, statuses: ["failed", "cancelled"] } }]);
  await expect(page.getByRole("button", { name: "Activate Stage 4", exact: true })).toBeVisible();
  // Scope-specific results must not be shown for a different selected stage.
  await page.getByLabel("Stage", { exact: true }).click();
  await page.getByRole("option", { name: "All Stages", exact: true }).click();
  await expect(results).toHaveCount(0);
  expect(state.errors).toEqual([]);
});
