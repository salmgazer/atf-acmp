import { test, expect, type Page, type BrowserContext } from "@playwright/test";

const id = "dab1945b-921f-4514-859d-40834ee5a85a";
const docsUrl = "https://files.example.test/evidence.pdf?signature=synthetic";
const githubUrl = "https://github.com/taskpaddy-fake/warmup";
const videoUrl = "https://files.example.test/demo.mp4";
const deploymentUrl = "https://warmup.example.test/";

async function setup(page: Page, context: BrowserContext, missing = false, overrides: Record<string, unknown> = {}) {
  const user = { id: "staff", email: "staff@example.test", role: "program_manager", firstName: "Test" };
  await context.addCookies([{ name: "auth_token", value: "present", url: "http://localhost:63781" }, { name: "auth_portal", value: "staff", url: "http://localhost:63781" }]);
  await page.addInitScript(({ user }) => {
    localStorage.setItem("auth_token", "test-token");
    localStorage.setItem("acmp-auth-store", JSON.stringify({ state: { user, token: "test-token", portal: "staff", isAuthenticated: true }, version: 0 }));
  }, { user });
  const errors: string[] = [], writes: string[] = [];
  const posted: any[] = [];
  let requests = 0;
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET") {
      writes.push(path);
      if (path.endsWith("/human-score")) posted.push(route.request().postDataJSON());
    }
    let data: unknown = [];
    if (path.endsWith("/auth/me")) data = user;
    else if (path.endsWith(`/evaluations/${id}`)) {
      requests++;
      data = { id, teamId: "team", stageId: "stage", cohortId: "cohort", aiWeight: 0.4, team: { id: "team", name: "Synthetic warmup team" },
        stage: { id: "stage", name: "Team warmup", number: 4, workflowKey: "warmup" }, aiOverallScore: 33,
        scoringRubric: [{ id: "deployment", name: "Deployment", maxScore: 3, weight: 100 }],
        aiFeedback: `Evidence reviewed ${requests}`, aiScores: [{ criterionId: "deployment", criterionName: "Deployment", score: 1, maxScore: 3, explanation: "Synthetic evidence", confidence: 0.9 }],
        submission: missing ? { id: "submission", fileUrls: [], githubUrl: "javascript:alert(1)" } : { id: "submission", fileUrls: [{ name: "Evidence.pdf", url: docsUrl }], githubUrl, videoUrl, deploymentUrl }, ...overrides };
    }
    await route.fulfill({ json: data });
  });
  for (const pattern of ["https://files.example.test/**", "https://github.com/taskpaddy-fake/**", "https://warmup.example.test/**"])
    await context.route(pattern, route => route.fulfill({ contentType: "text/html", body: "<html><body>Synthetic submitted evidence</body></html>" }));
  await page.goto(`/staff/evaluations/${id}/score`);
  await expect(page.getByText("Drag the blue handle to score", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Got it", exact: true }).click();
  return { errors, writes, posted, requestCount: () => requests };
}

test("reviewers can drag, use keys or type scores and retain edits through background refreshes", async ({ page, context }) => {
  const state = await setup(page, context);
  const slider = page.getByRole("slider", { name: "Your score for Deployment", exact: true });
  const input = page.getByRole("spinbutton", { name: "Numeric score for Deployment", exact: true });
  await expect(input).toHaveValue("1");
  const track = (await page.getByTestId("score-slider-deployment").boundingBox())!;
  const thumb = (await slider.boundingBox())!;
  await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * 0.65, track.y + track.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(input).toHaveValue("2");
  await slider.focus(); await page.keyboard.press("ArrowRight");
  await expect(input).toHaveValue("3");
  await input.fill("2");
  await page.getByPlaceholder("Add comments for Deployment (optional)").fill("Keep this review comment");
  await page.getByPlaceholder("Your overall assessment and recommendations...").fill("Keep this feedback");
  const current = state.requestCount();
  await expect.poll(state.requestCount, { timeout: 12000 }).toBeGreaterThan(current);
  await expect(input).toHaveValue("2");
  await expect(page.getByPlaceholder("Add comments for Deployment (optional)")).toHaveValue("Keep this review comment");
  await expect(page.getByPlaceholder("Your overall assessment and recommendations...")).toHaveValue("Keep this feedback");
  await page.getByRole("button", { name: "AI explanation for Deployment" }).click();
  expect(state.writes).toEqual([]);
  await page.reload();
  await expect(input).toBeVisible();
  await expect(page.getByText("Drag the blue handle to score", { exact: true })).not.toBeVisible();
  await page.getByRole("button", { name: "How to score", exact: true }).click();
  await expect(page.getByText("Drag the blue handle to score", { exact: true })).toBeVisible();
  expect(state.errors).toEqual([]);
});

test("documents, stage repository, deployment and video open their submitted destinations", async ({ page, context }) => {
  const state = await setup(page, context);
  for (const [label, url] of [["Evidence.pdf", docsUrl], ["Open GitHub repository", githubUrl], ["Open deployed app", deploymentUrl], ["Open video submission", videoUrl]]) {
    const link = page.getByRole("link", { name: label, exact: true });
    await expect(link).toHaveAttribute("href", url);
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    const [popup] = await Promise.all([page.waitForEvent("popup"), link.click()]);
    await popup.waitForLoadState();
    expect(popup.url()).toBe(url);
    await popup.close();
    await expect(page).toHaveURL(new RegExp(`/evaluations/${id}/score$`));
  }
  await page.screenshot({ path: "/tmp/acmp-human-score-desktop.png", fullPage: true });
  expect(state.errors).toEqual([]);
});

test("mobile review shows honest missing-resource states and a usable score handle", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await setup(page, context, true);
  await expect(page.getByText("No documents submitted.")).toBeVisible();
  await expect(page.getByText("Link unavailable.")).toBeVisible();
  await expect(page.locator('a[href="#"], a[href^="javascript:"]')).toHaveCount(0);
  const slider = page.getByRole("slider", { name: "Your score for Deployment", exact: true });
  await slider.scrollIntoViewIfNeeded();
  await expect(slider).toBeInViewport();
  const box = (await slider.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(36);
  await page.screenshot({ path: "/tmp/acmp-human-score-mobile.png", fullPage: true });
  expect(state.errors).toEqual([]);
});


test("partial reviews retain AI criteria and use rubric weights rather than blending totals", async ({ page, context }) => {
  const state = await setup(page, context, false, {
    scoringRubric: [{ id: "deployment", name: "Deployment", maxScore: 3, weight: 20 }, { id: "items", name: "Items", maxScore: 3, weight: 80 }],
    aiScores: [{ criterionId: "deployment", criterionName: "Deployment", score: 3, maxScore: 3, explanation: "Synthetic deployment", confidence: 1 },
      { criterionId: "items", criterionName: "Items", score: 3, maxScore: 3, explanation: "Synthetic items", confidence: 1 }],
    aiOverallScore: 100,
    humanScores: [{ criterionId: "deployment", criterionName: "Deployment", score: 0, maxScore: 3 }],
  });
  await expect(page.getByRole("spinbutton", { name: "Numeric score for Deployment", exact: true })).toHaveValue("0");
  await expect(page.getByRole("spinbutton", { name: "Numeric score for Items", exact: true })).toHaveValue("3");
  await expect(page.getByText("80%", { exact: true })).toBeVisible();
  await expect(page.getByText("Human score will be published", { exact: true })).toHaveCount(1);
  await expect(page.getByText("AI score will be published", { exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Submit Human Scores", exact: true }).click();
  await expect.poll(() => state.posted.length).toBe(1);
  expect(state.posted[0].scores).toEqual([{ criterionId: "deployment", criterionName: "Deployment", score: 0, maxScore: 3 }]);
});

test("reviewers can restore AI scores and submit no human overrides", async ({ page, context }) => {
  const state = await setup(page, context);
  await page.getByRole("spinbutton", { name: "Numeric score for Deployment", exact: true }).fill("0");
  await expect(page.getByText("Human score will be published", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Use AI score for Deployment", exact: true }).click();
  await expect(page.getByRole("spinbutton", { name: "Numeric score for Deployment", exact: true })).toHaveValue("1");
  await page.getByRole("button", { name: "Submit Human Scores", exact: true }).click();
  await expect.poll(() => state.posted.length).toBe(1);
  expect(state.posted[0].scores).toEqual([]);
});
