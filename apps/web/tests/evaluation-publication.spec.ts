import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { PROPOSAL_REVIEW_CRITERIA } from "@acmp/shared";

const cohortId = "599653e3-5625-4d6b-b700-018259e3bb11", stageId = "9693eb14-b76b-477b-b7e6-8e3dde21d08d", id = "dab1945b-921f-4514-859d-40834ee5a85a";
async function setup(page: Page, context: BrowserContext, role = "program_manager", initiallyPublished = false, workflowKey: "proposal" | "warmup" = "proposal", humanOnly = false) {
  const user = { id: "staff", email: "staff@example.test", firstName: "Synthetic", role };
  await context.addCookies([{ name: "auth_token", value: "present", url: "http://localhost:63781" }, { name: "auth_portal", value: "staff", url: "http://localhost:63781" }]);
  await page.addInitScript(({ user, cohortId }) => {
    localStorage.setItem("auth_token", "test-token");
    localStorage.setItem("acmp-auth-store", JSON.stringify({ state: { user, token: "test-token", portal: "staff", isAuthenticated: true }, version: 0 }));
    localStorage.setItem("acmp-staff-cohort-store", JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, cohortId });
  const stage = { id: stageId, cohortId, number: workflowKey === "proposal" ? 3 : 4, name: workflowKey === "proposal" ? "Submit a proposal" : "Team warmup", workflowKey, requiresAiEvaluation: true, isActive: true };
  const criteria = workflowKey === "proposal" ? PROPOSAL_REVIEW_CRITERIA : ["deployment", "authentication", "lists", "items", "data", "security", "usability"].map(id => ({ id, name: id }));
  const maxScore = workflowKey === "proposal" ? 5 : 3;
  const aiScores = criteria.map(c => ({ criterionId: c.id, criterionName: c.name, score: maxScore, maxScore, explanation: "Synthetic evidence", confidence: 0.9 }));
  const evaluation = { id, cohortId, stageId, teamId: "team", team: { id: "team", name: "Synthetic Cedar Team" }, stage, aiScores: humanOnly ? [] : aiScores,
    scoringRubric: aiScores.map(c => ({ id: c.criterionId, name: c.criterionName, maxScore, weight: 100 / criteria.length })),
    aiOverallScore: humanOnly ? null : 80, finalScore: 80, aiEvaluatedAt: humanOnly ? undefined : "2026-12-18T10:00Z", humanScores: humanOnly ? aiScores.map(c => ({ ...c, score: 2 })) : [] as unknown[], humanOverallScore: humanOnly ? 66.67 : null as number | null, humanEvaluatedAt: humanOnly ? "2026-12-18T11:00Z" : undefined,
    isPublished: initiallyPublished, publishedAt: initiallyPublished ? "2026-12-18T12:00Z" : undefined,
    proposalContext: workflowKey === "proposal" ? { submissionId: "proposal", submissionVersion: 1 } : undefined, proposalDecision: workflowKey === "proposal" ? { submissionId: "proposal", status: "pending_approval" } : undefined };
  const writes: Array<{ path: string; body: any }> = [], errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    let data: unknown = [];
    if (route.request().method() !== "GET") {
      const body = route.request().postDataJSON(); writes.push({ path, body });
      if (path.endsWith("/publish/stage") || path.endsWith("/publish")) {
        evaluation.isPublished = true; evaluation.publishedAt = "2026-12-21T13:00Z";
        data = { published: path.endsWith("/stage") ? 32 : 1 };
      } else if (path.endsWith("/human-score")) { evaluation.isPublished = false; evaluation.humanEvaluatedAt = "2026-12-18T13:00Z"; evaluation.humanScores = body.scores; evaluation.humanOverallScore = 66.67; evaluation.finalScore = 66.67; data = evaluation; }
    } else if (path.endsWith("/auth/me")) data = user;
    else if (path.endsWith("/cohorts")) data = { data: [{ id: cohortId, name: "Synthetic cohort", status: "active" }], total: 1 };
    else if (path.endsWith("/stages")) data = [stage];
    else if (path.endsWith("/publication/readiness")) data = { ready: evaluation.isPublished ? 0 : 32 };
    else if (path.endsWith("/queue/status")) data = { waiting: 0, active: 0, completed: 32, failed: 0, delayed: 0, paused: true };
    else if (path.endsWith("/evaluations/spend")) data = { estimatedUsd: 0, requests: 0, unpricedRequests: 0 };
    else if (path.endsWith(`/evaluations/${id}`)) data = evaluation;
    else if (path.endsWith("/evaluations/jobs")) data = { data: [], total: 0 };
    else if (path.endsWith("/evaluations")) data = { data: [evaluation], total: 32, page: 1, limit: 25 };
    await route.fulfill({ json: data });
  });
  return { writes, errors, evaluation };
}

for (const mobile of [false, true]) test(`staff publish every ready proposal across all pages ${mobile ? "on mobile" : "on desktop"}`, async ({ page, context }) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  const state = await setup(page, context);
  await page.goto("/staff/evaluations");
  await expect(page.getByRole("button", { name: "Publish all ready", exact: true })).toBeDisabled();
  await page.getByLabel("Stage", { exact: true }).click();
  await page.getByRole("option", { name: "Stage 3: Submit a proposal", exact: true }).click();
  await expect(page.getByText("32 assessments ready across all pages.", { exact: false })).toBeVisible();
  await page.getByLabel("Search teams", { exact: true }).fill("Cedar");
  await page.getByRole("button", { name: "Publish all ready", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Publish all ready evaluations" });
  await expect(dialog).toContainText("Stage 3: Submit a proposal");
  await expect(dialog).toContainText("No human score is required");
  await dialog.getByRole("button", { name: "Publish entire stage" }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0]).toEqual({ path: "/api/admin/evaluations/publish/stage", body: { cohortId, stageId } });
  await expect(page.getByText("32 evaluations published", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish all ready", exact: true })).toBeDisabled();
  expect(state.errors).toEqual([]);
});

test("selected proposal publication remains available without a human score", async ({ page, context }) => {
  const state = await setup(page, context);
  await page.goto("/staff/evaluations");
  await page.getByRole("checkbox", { name: "Select evaluation for Synthetic Cedar Team", exact: true }).check();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0]).toEqual({ path: "/api/admin/evaluations/publish", body: { evaluationIds: [id] } });
  await expect(page.getByText("1 evaluations published", { exact: true })).toBeVisible();
  expect(state.errors).toEqual([]);
});

test("staff can edit a published proposal and explicitly republish the revision", async ({ page, context }) => {
  const state = await setup(page, context, "program_manager", true);
  await page.goto(`/staff/evaluations/${id}/score`);
  await expect(page.getByRole("note")).toContainText("This evaluation is published");
  await page.getByRole("spinbutton", { name: `Numeric score for ${PROPOSAL_REVIEW_CRITERIA[0].name}`, exact: true }).fill("0");
  await page.getByRole("button", { name: "Submit Human Scores", exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0].path).toBe(`/api/admin/evaluations/${id}/human-score`);
  expect(state.writes[0].body.scores).toHaveLength(1);
  expect(state.writes[0].body.scores[0].score).toBe(0);
  expect(state.evaluation.isPublished).toBe(false);
  await page.getByRole("button", { name: "Republish evaluation", exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(2);
  expect(state.evaluation.isPublished).toBe(true);
  expect(state.writes[1].path).toBe("/api/admin/evaluations/publish");
  expect(state.errors).toEqual([]);
});

test("view-only staff have no publication controls", async ({ page, context }) => {
  const state = await setup(page, context, "viewer");
  await page.goto("/staff/evaluations");
  await expect(page.getByRole("button", { name: "Publish all ready", exact: true })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: /Select evaluation/ })).toHaveCount(0);
  expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

for (const mobile of [false, true]) test(`AI-only warmup can be published and a partial human revision republished ${mobile ? "on mobile" : "on desktop"}`, async ({ page, context }) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  const state = await setup(page, context, "program_manager", false, "warmup");
  await page.goto(`/staff/evaluations/${id}`);
  await expect(page.getByText("Warmup pass rule: at least 2/3 on every criterion.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish evaluation", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Publish evaluation", exact: true }).click();
  await expect.poll(() => state.evaluation.isPublished).toBe(true);
  await page.getByRole("link", { name: "Human Score", exact: true }).click();
  await page.getByRole("spinbutton", { name: "Numeric score for items", exact: true }).fill("0");
  await page.getByRole("button", { name: "Submit Human Scores", exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(2);
  expect(state.writes[1].body.scores).toEqual([expect.objectContaining({ criterionId: "items", score: 0 })]);
  expect(state.evaluation.isPublished).toBe(false);
  await page.getByRole("button", { name: "Republish evaluation", exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(3);
  expect(state.evaluation.isPublished).toBe(true);
  expect(state.errors).toEqual([]);
});

test("a human-only warmup assessment can be published without any AI response", async ({ page, context }) => {
  const state = await setup(page, context, "program_manager", false, "warmup", true);
  await page.goto(`/staff/evaluations/${id}`);
  await expect(page.getByRole("button", { name: "Publish evaluation", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Publish evaluation", exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.evaluation.isPublished).toBe(true);
  expect(state.errors).toEqual([]);
});
