import { test, expect, type Page, type BrowserContext } from "@playwright/test";

const cohortId = "599653e3-5625-4d6b-b700-018259e3bb11";
const evaluationId = "dab1945b-921f-4514-859d-40834ee5a85a";
const teamId = "f98da944-9bb1-424d-a34b-2aae3d2d9030";
const briefId = "a0421b79-eb0f-4dcb-81d9-3d31ec0b7bd9";
const submissionId = "28698eb9-bc63-4a38-a6fa-5916ad2b1766";
const criteria = [
  ["problem", "Understanding of the problem"], ["solution", "Solution and AI fit"],
  ["feasibility", "Feasibility and delivery"], ["responsible_ai", "Responsible AI"],
  ["impact", "Impact and post-challenge plan"], ["capacity", "Team capacity"],
];

async function setup(page: Page, context: BrowserContext, proposal: boolean) {
  const user = { id: "staff", email: "staff@example.test", role: "program_manager", firstName: "Test" };
  await context.addCookies([{ name: "auth_token", value: "present", url: "http://localhost:63781" }, { name: "auth_portal", value: "staff", url: "http://localhost:63781" }]);
  await page.addInitScript(({ user, cohortId }) => {
    localStorage.setItem("auth_token", "test-token");
    localStorage.setItem("acmp-auth-store", JSON.stringify({ state: { user, token: "test-token", portal: "staff", isAuthenticated: true }, version: 0 }));
    localStorage.setItem("acmp-staff-cohort-store", JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, cohortId });
  const stage = { id: "stage", number: proposal ? 3 : 4, name: proposal ? "Submit a proposal" : "Team warmup", workflowKey: proposal ? "proposal" : "warmup", requiresAiEvaluation: true };
  const aiScores = (proposal ? criteria : [["deployment", "Deployment"], ["tasks", "Task management"]]).map(([id, name], index) => ({
    criterionId: id, criterionName: name, score: proposal ? index === 3 ? 2 : 5 : 2, maxScore: proposal ? 5 : 3,
    explanation: `Evidence for ${name}.`, confidence: 0.9,
  }));
  const evaluation = {
    id: evaluationId, teamId, stageId: stage.id, cohortId, team: { id: teamId, name: "Synthetic Cedar Team" }, stage,
    brief: { id: briefId, title: "Community health support" },
    aiScores, aiOverallScore: proposal ? 90 : 67, finalScore: proposal ? 90 : 67, aiWeight: 0.4,
    scoringRubric: aiScores.map(score => ({ id: score.criterionId, name: score.criterionName, maxScore: score.maxScore, weight: 100 / aiScores.length })),
    effectiveScores: aiScores.map(score => ({ ...score, source: "ai", weight: 100 / aiScores.length })),
    humanScores: proposal ? [] : [{ ...aiScores[0], score: 1, comment: "Reviewer checked deployment." }],
    aiFeedback: "The evidence supports this assessment.", aiStrengths: ["Clear delivery plan"], aiImprovements: ["Document safeguards"],
    evidenceLimitations: ["Supporting interview notes were not available."],
    aiEvaluatedAt: "2026-12-18T10:00:00Z", isPublished: !proposal, publishedAt: !proposal ? "2026-12-18T10:00:00Z" : undefined,
    submission: { id: submissionId, status: "rejected", fileUrls: [] }, latestJobId: "job",
    spend: { estimatedUsd: 0.0123, requests: 1, unpricedRequests: 0 },
    ...(proposal ? { proposalContext: { submissionId, submissionVersion: 2, briefId, briefAssignmentId: "assignment", rubricVersion: 1 } } : {}),
  };
  const state = { evaluation, unavailable: false };
  const errors: string[] = [], writes: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET") writes.push(path);
    let data: unknown = [];
    if (path.endsWith("/auth/me")) data = user;
    else if (path.endsWith("/cohorts")) data = { data: [{ id: cohortId, name: "Synthetic QA cohort", status: "active" }], total: 1 };
    else if (path.endsWith("/stages")) data = [stage];
    else if (path.endsWith(`/evaluations/${evaluationId}`)) {
      if (state.unavailable) return route.fulfill({ status: 404, json: { message: "This review belongs to a previous proposal version" } });
      data = state.evaluation;
    } else if (path.endsWith("/evaluations")) data = { data: [evaluation], total: 1, page: 1, limit: 25 };
    else if (path.endsWith("/evaluations/jobs")) data = { data: [], total: 0 };
    else if (path.endsWith("/evaluations/spend")) data = evaluation.spend;
    else if (path.endsWith("/queue/status")) data = { waiting: 0, active: 0, completed: 1, failed: 0, delayed: 0, paused: true };
    else if (path.endsWith("/activity")) data = { job: { id: "job", status: "completed", team: evaluation.team, stage, attempts: 1 }, spend: evaluation.spend,
      events: [{ id: "1", createdAt: evaluation.aiEvaluatedAt, kind: "completed", message: "Assessment saved for this submission." }], calls: [] };
    await route.fulfill({ json: data });
  });
  return { state, errors, writes };
}

for (const proposal of [true, false]) for (const mobile of [false, true]) {
  test(`${proposal ? "proposal" : "warmup"} evaluation detail provides scores, activity and related records on ${mobile ? "mobile" : "desktop"}`, async ({ page, context }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const state = await setup(page, context, proposal);
    await page.goto(`/staff/evaluations/${evaluationId}`);
    await expect(page.getByRole("heading", { name: `${proposal ? "Proposal evaluation" : "Evaluation"} — Synthetic Cedar Team`, exact: true })).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Evaluation related records" });
    await expect(nav.getByRole("link", { name: "View team", exact: true })).toHaveAttribute("href", `/staff/teams/${teamId}`);
    await expect(nav.getByRole("link", { name: "View brief", exact: true })).toHaveAttribute("href", `/staff/briefs/${briefId}`);
    await expect(page.getByText("$0.0123", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "AI Evaluation Breakdown", exact: true })).toBeVisible();
    const bars = page.getByRole("progressbar");
    await expect(bars).toHaveCount(proposal ? 12 : 5);
    for (const bar of await bars.all()) await expect(bar.locator("div")).toHaveClass(/bg-emerald-600/);
    if (proposal) {
      await expect(page.getByText("Proposal version 2", { exact: false })).toBeVisible();
      await expect(page.getByText("Changes requested", { exact: true })).toBeVisible();
      await expect(page.getByText("5/6 AI criteria meet the pass mark", { exact: true })).toBeVisible();
      await expect(page.getByText("90%", { exact: true })).toHaveCount(2);
      await expect(page.getByRole("link", { name: "View proposal submission" })).toHaveAttribute("href", `/staff/submissions/proposals/${submissionId}`);
      await expect(page.getByRole("link", { name: "Human Score", exact: true })).toHaveAttribute("href", `/staff/evaluations/${evaluationId}/score`);
      await expect(page.getByText("Publication Status", { exact: true })).toBeVisible();
      await expect(page.getByText("Final Score", { exact: true })).toBeVisible();
    } else {
      await expect(page.getByRole("link", { name: "Human Score", exact: true })).toHaveAttribute("href", `/staff/evaluations/${evaluationId}/score`);
      await expect(page.getByText("Publication Status", { exact: true })).toBeVisible();
      await expect(page.getByText("Reviewer checked deployment.", { exact: true })).toBeVisible();
    }
    await expect(page.getByText("Supporting interview notes were not available.", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "View activity", exact: true }).click();
    await expect(page.getByRole("dialog")).toContainText("Assessment saved for this submission.");
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.screenshot({ path: `/tmp/acmp-${proposal ? "proposal" : "warmup"}-evaluation-${mobile ? "mobile" : "desktop"}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
  });
}

test("proposal table action opens evaluation details rather than the submission review", async ({ page, context }) => {
  const state = await setup(page, context, true);
  await page.goto("/staff/evaluations");
  await page.getByRole("button", { name: "Actions for Synthetic Cedar Team" }).click();
  await page.getByRole("menuitem", { name: "View Details", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/staff/evaluations/${evaluationId}$`));
  await expect(page.getByRole("heading", { name: "Proposal assessment", exact: true })).toBeVisible();
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

for (const [status, label] of [["approved", "Approved"], ["rejected", "Changes requested"], ["pending_approval", "Awaiting publication"]]) {
  test(`proposal table and detail show ${label} with independent publication controls`, async ({ page, context }) => {
    const state = await setup(page, context, true);
    state.state.evaluation.submission.status = status;
    await page.goto("/staff/evaluations");
    const row = page.getByRole("row").filter({ hasText: "Synthetic Cedar Team" });
    await expect(row.getByText(label, { exact: true })).toBeVisible();
    await expect(row.getByRole("checkbox")).toBeEnabled();
    await expect(row.getByText("Pending", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("note")).toContainText("Publishing releases the decision, scores and feedback to the team.");
    await page.getByLabel("Stage", { exact: true }).click();
    await page.getByRole("option", { name: "Stage 3: Submit a proposal", exact: true }).click();
    await expect(page.getByLabel("Publication", { exact: true })).toBeVisible();
    await row.getByRole("button", { name: "Actions for Synthetic Cedar Team" }).click();
    await expect(page.getByRole("menuitem", { name: "Review proposal", exact: true })).toHaveAttribute("href", `/staff/submissions/proposals/${submissionId}`);
    await page.getByRole("menuitem", { name: "View Details", exact: true }).click();
    await expect(page.getByText(label, { exact: true })).toBeVisible();
    await expect(page.getByText("Publication Status", { exact: true })).toBeVisible();
    await expect(page.getByText("Publishing releases the proposal decision, scores and feedback to the team.", { exact: false })).toBeVisible();
    expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
  });
}

test("a legacy proposal row is identified by its stage even without proposal context", async ({ page, context }) => {
  const state = await setup(page, context, true);
  delete state.state.evaluation.proposalContext;
  state.state.evaluation.submission.status = "approved";
  await page.goto("/staff/evaluations");
  const row = page.getByRole("row").filter({ hasText: "Synthetic Cedar Team" });
  await expect(row.getByText("Approved", { exact: true })).toBeVisible();
  await expect(row.getByRole("checkbox")).toBeEnabled();
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

test("proposal table uses the current decision returned by the list API", async ({ page, context }) => {
  const state = await setup(page, context, true);
  Object.assign(state.state.evaluation, { proposalDecision: { submissionId, status: "approved" } });
  await page.goto("/staff/evaluations");
  const row = page.getByRole("row").filter({ hasText: "Synthetic Cedar Team" });
  await expect(row.getByText("Approved", { exact: true })).toBeVisible();
  await expect(row.getByText("Changes requested", { exact: true })).toHaveCount(0);
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

test("missing brief links and obsolete proposal assessments have honest empty states", async ({ page, context }) => {
  const state = await setup(page, context, false);
  Object.assign(state.state.evaluation, { brief: null });
  await page.goto(`/staff/evaluations/${evaluationId}`);
  await expect(page.getByText("No brief currently assigned", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "View brief", exact: true })).toHaveCount(0);
  state.state.unavailable = true;
  await page.reload();
  await expect(page.getByRole("heading", { name: /Could not (?:find|load) this evaluation/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "AI Evaluation Breakdown", exact: true })).toHaveCount(0);
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

for (const mobile of [false, true]) test(`unscored warmup shows its failure and retry rather than a permanent pending state on ${mobile ? "mobile" : "desktop"}`, async ({ page, context }) => {
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page, context, false);
  Object.assign(fixture.state.evaluation, { aiScores: null, aiOverallScore: null, aiEvaluatedAt: null, finalScore: null,
    humanScores: [], effectiveScores: [], aiFeedback: null, aiStrengths: [], aiImprovements: [],
    isPublished: false, publishedAt: null, latestJob: { id: "failed-job", status: "failed", progress: 25,
      error: "The deployment returned HTTP 404. Check the deployment URL before retrying." } });
  await page.goto("/staff/evaluations");
  const row = page.getByRole("row").filter({ hasText: "Synthetic Cedar Team" });
  await expect(row.getByText("Unable to evaluate", { exact: true })).toBeVisible();
  await expect(row.getByText("Pending", { exact: true })).toHaveCount(0);
  await expect(row.getByRole("checkbox")).toBeDisabled();
  await page.goto(`/staff/evaluations/${evaluationId}`);
  await expect(page.getByRole("heading", { name: "Unable to evaluate this submission" })).toBeVisible();
  await expect(page.getByText("The deployment returned HTTP 404.", { exact: false })).toBeVisible();
  await expect(page.getByText("Pending", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Publish evaluation", exact: true })).toBeDisabled();
  await expect(page.getByRole("link", { name: "Human Score", exact: true })).toBeVisible();
  await page.route("**/api/admin/evaluations/jobs/failed-job/retry", async route => {
    Object.assign(fixture.state.evaluation, { latestJob: { id: "new-job", status: "pending", progress: 0 } });
    await route.fulfill({ json: { id: "new-job", status: "pending" } });
  });
  await page.getByRole("button", { name: "Retry evaluation", exact: true }).click();
  await expect(page.getByText("Queued", { exact: true })).toHaveCount(2);
  await expect(page.getByRole("heading", { name: "Unable to evaluate this submission" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(fixture.errors).toEqual([]); expect(fixture.writes).toEqual([]);
});

test("a failed new warmup attempt keeps the previously published result visible", async ({ page, context }) => {
  const fixture = await setup(page, context, false);
  Object.assign(fixture.state.evaluation, { latestJob: { id: "failed-review", status: "failed", progress: 25,
    error: "The updated deployment could not be reached." } });
  await page.goto(`/staff/evaluations/${evaluationId}`);
  await expect(page.getByRole("heading", { name: "Latest evaluation attempt failed", exact: true })).toBeVisible();
  await expect(page.getByText("Published", { exact: true })).toBeVisible();
  await expect(page.getByText("67%", { exact: true })).toHaveCount(2);
  await expect(page.getByText("Any previously published result remains in effect.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry evaluation", exact: true })).toBeEnabled();
  await expect(page.getByText("Pending", { exact: true })).toHaveCount(0);
  expect(fixture.errors).toEqual([]); expect(fixture.writes).toEqual([]);
});
