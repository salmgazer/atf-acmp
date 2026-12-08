import { test, expect, type Page, type BrowserContext } from "@playwright/test";

const id = "extension-lead", cohortId = "extension-cohort", teamId = "extension-team", stageId = "extension-proposal";
const names = ["Form a team", "Choose a problem", "Submit a proposal", "Team warmup", "Pass evaluation", "Build and submit"];
async function setup(page: Page, context: BrowserContext, options: { staff?: boolean; role?: string; isLead?: boolean; canRequest?: boolean; overdue?: boolean; failFirst?: boolean; history?: boolean } = {}) {
  const role = options.staff ? options.role || "program_manager" : "participant", portal = options.staff ? "staff" : "participant";
  const user = { id, role, firstName: "Synthetic", lastName: "Lead", email: "lead@example.test", cohortId, participantId: id, participant: { id, cohortId }, onboardingComplete: true, mustChangePassword: false, builderConfirm: true, country: "Ghana", skills: [], interests: [] };
  const due = new Date(Date.now() + (options.overdue ? -12 : 24) * 3600000).toISOString();
  const team = { id: teamId, name: "Synthetic extension team", cohortId, briefId: "assigned-brief", briefPreference: "partner", briefTitle: "Community health" };
  const stages = ["team", "problem", "proposal", "warmup", "evaluation", "build"].map((key, index) => ({ id: key === "proposal" ? stageId : `extension-${key}`, workflowKey: key, number: index + 1, name: names[index], cohortId,
    type: "mixed", requirements: {}, isActive: true, isOpen: true, allowLateSubmissions: false, deadline: index === 2 ? due : null,
    teamTiming: { mode: "rolling", startedAt: index <= 2 ? new Date().toISOString() : null, dueAt: index === 2 ? due : null, completedAt: index < 2 ? new Date().toISOString() : null, allowedDays: 7, previousStageId: index ? `extension-${index - 1}` : null, previousStageName: index ? names[index - 1] : null, unlocked: index <= 2 } }));
  const progress = { team, canEdit: true, canSubmitOwnBrief: options.isLead !== false, learningComplete: true, timingMode: "rolling", formationOpen: true,
    steps: stages.map((stage, index) => ({ key: stage.workflowKey, number: index + 1, name: stage.name, stageId: stage.id, timing: stage.teamTiming, deadline: stage.deadline, completed: index < 2, status: index < 2 ? "completed" : index === 2 ? "available" : "locked" })) };
  const request = { id: "extension-request", teamId, stageId, timingId: "extension-clock", requestedBy: id, reason: "We need more time to interview clinic users.", requestedDays: 3, approvedDays: null as number | null,
    status: "pending", deadlineBefore: due, deadlineAfter: null as string | null, currentDeadline: due, notes: null as string | null, createdAt: new Date().toISOString(), resolvedAt: null as string | null, priorApprovals: options.history ? 2 : 0, priorDays: options.history ? 5 : 0,
    team, stage: { id: stageId, name: names[2] }, requester: user, reviewer: null as null | typeof user };
  const requests: typeof request[] = options.staff ? [request] : [];
  if (options.history && !options.staff) requests.push({ ...request, id: "older-grant", status: "approved", approvedDays: 2, deadlineAfter: due, notes: "Interviews approved" }, { ...request, id: "older-decline", status: "declined", notes: "Please narrow the scope" });
  const writes: Array<{ path: string; body: any }> = [], reads: string[] = [], errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await context.addCookies([{ name: "auth_token", value: "present", url: "http://localhost:63781" }, { name: "auth_portal", value: portal, url: "http://localhost:63781" }]);
  await context.addInitScript(({ user, portal, cohortId }) => {
    localStorage.setItem("auth_token", "extension-test-token"); localStorage.setItem("acmp-auth-store", JSON.stringify({ state: { user, token: "extension-test-token", portal, isAuthenticated: true }, version: 0 }));
    localStorage.setItem("acmp-staff-cohort-store", JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, portal, cohortId });
  await page.routeWebSocket(/socket\.io/, socket => socket.close()); await page.route("**/*onesignal*", route => route.abort());
  await page.route("**/api/**", async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname, method = req.method(); let data: unknown = [];
    if (method === "GET") reads.push(url.pathname + url.search);
    else writes.push({ path, body: req.postDataJSON() });
    if (method === "POST" && (path.endsWith("/team-workflow/extensions") || path.endsWith("/review"))) {
      if (options.failFirst && writes.length === 1) { await route.fulfill({ status: 503, json: { message: "Temporary failure, please retry" } }); return; }
      const body = req.postDataJSON();
      if (path.endsWith("/review")) {
        Object.assign(request, { status: body.decision, approvedDays: body.approvedDays ?? null, notes: body.notes || null, resolvedAt: new Date().toISOString(), reviewer: user,
          deadlineAfter: body.decision === "approved" ? new Date(Date.parse(due) + body.approvedDays * 86400000).toISOString() : null });
      } else { Object.assign(request, body); requests.push(request); }
      data = request;
    } else if (path.endsWith("/team-workflow/extensions")) data = { teamId, isLead: options.isLead !== false, serverNow: new Date().toISOString(), requests,
      stages: [{ stageId, timingId: "extension-clock", canRequest: options.canRequest !== false, deadline: due }] };
    else if (path.endsWith("/admin/stage-extensions")) {
      const status = url.searchParams.get("status"), filtered = requests.filter(request => !status || request.status === status);
      data = { data: filtered, total: filtered.length, totalPages: filtered.length ? 1 : 0, page: 1 };
    } else if (path.endsWith("/auth/me") || path.endsWith("/participants/me")) data = user;
    else if (path.endsWith("/team-workflow")) data = progress;
    else if (path.endsWith("/cohorts")) data = { data: [{ id: cohortId, name: "Extension cohort" }], total: 1 };
    else if (path.endsWith(`/cohorts/${cohortId}`)) data = { id: cohortId, stageTimingMode: "rolling" };
    else if (path.includes("/stages/")) data = stages.find(stage => path.endsWith(stage.id));
    else if (path.endsWith("/stages")) data = stages;
    else if (path.includes("/submissions/my/stage/")) data = null;
    else if (path.endsWith(`/teams/my/${id}`)) data = team;
    else if (path.endsWith("/teams")) data = { data: [], total: 0, page: 1, totalPages: 0 };
    else if (path.endsWith("/formation/report")) data = { summary: { readyWithoutMembership: 0 }, groups: [] };
    else if (path.endsWith("/formation/preview")) data = null;
    else if (path.endsWith("/unread-count")) data = { count: 0 };
    await route.fulfill({ json: data });
  });
  return { writes, reads, errors, due, approveExternally: () => {
    const deadline = new Date(Date.parse(due) + 3 * 86400000).toISOString();
    Object.assign(request, { status: "approved", approvedDays: 3, deadlineAfter: deadline });
    if (!requests.length) requests.push(request);
    stages[2].deadline = deadline; stages[2].teamTiming.dueAt = deadline;
    progress.steps[2].deadline = deadline;
    return deadline;
  } };
}

test("lead requests an extension with a required reason and whole days, retaining the draft after a failed send", async ({ page, context }) => {
  const state = await setup(page, context, { failFirst: true }); await page.goto("/participant/submissions");
  await page.getByRole("button", { name: "Request deadline extension", exact: true }).click(); const dialog = page.getByRole("dialog");
  const send = dialog.getByRole("button", { name: "Send extension request", exact: true }); await expect(send).toBeDisabled();
  await dialog.getByLabel("Reason (required)").fill("  Need time for clinic interviews  ");
  await dialog.getByLabel("Extra days needed").fill("1.5"); await expect(send).toBeDisabled();
  await dialog.getByLabel("Extra days needed").fill("4"); await send.click(); await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Reason (required)")).toHaveValue("  Need time for clinic interviews  "); await send.click();
  await expect(dialog).toHaveCount(0); await expect(page.getByText("Extension awaiting ATF review:")).toBeVisible();
  await expect(page.getByRole("button", { name: "Request deadline extension", exact: true })).toHaveCount(0);
  expect(state.writes.map(write => write.body)).toEqual(Array(2).fill({ stageId, requestedDays: 4, reason: "Need time for clinic interviews" }));
  await page.reload(); await expect(page.getByText("Extension awaiting ATF review:")).toBeVisible(); expect(state.errors).toEqual([]);
});
test("an overdue stage still allows the lead to request more time", async ({ page, context }) => {
  await setup(page, context, { overdue: true }); await page.goto("/participant/submissions");
  await expect(page.getByRole("button", { name: "Request deadline extension", exact: true })).toBeVisible();
  await expect(page.getByText(/overdue/)).toBeVisible();
});
for (const isLead of [false, true]) test(`request action respects ${isLead ? "the 48-hour window" : "lead-only permission"}`, async ({ page, context }) => {
  await setup(page, context, { isLead, canRequest: false }); await page.goto("/participant/submissions");
  await expect(page.getByRole("heading", { name: "3. Submit a proposal", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Request deadline extension", exact: true })).toHaveCount(0);
});
test("team members can read approval and decline notes, with the previous approved day count", async ({ page, context }) => {
  await setup(page, context, { isLead: false, history: true }); await page.goto("/participant/submissions");
  await page.getByText("Extension history (2)", { exact: true }).click();
  await expect(page.getByText("ATF notes: Interviews approved", { exact: true })).toBeVisible();
  await expect(page.getByText("ATF notes: Please narrow the scope", { exact: true })).toBeVisible();
  await expect(page.getByText("1 approved extension for this stage · 2 total extra days.", { exact: true })).toBeVisible();
});
test("the lead can open the request from the dashboard and the proposal form", async ({ page, context }) => {
  const state = await setup(page, context); await page.goto("/participant/dashboard");
  await expect(page.getByRole("button", { name: "Request deadline extension", exact: true })).toBeVisible();
  await page.goto(`/participant/submissions/${stageId}`); await expect(page.getByRole("button", { name: "Request deadline extension", exact: true })).toBeVisible();
  expect(state.errors).toEqual([]);
});
for (const days of [1, 5]) test(`staff adjusts the requested 3 days to ${days} with a deadline preview and visible previous grants`, async ({ page, context }) => {
  const state = await setup(page, context, { staff: true, history: true }); await page.goto("/staff/teams/deadline-requests");
  await expect(page.getByText("2 other approved extensions for this team and stage · 5 extra days previously granted.", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Synthetic Lead", exact: true })).toHaveAttribute("href", `/staff/participants/${id}`);
  await page.getByRole("button", { name: "Approve or adjust days", exact: true }).click(); const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Days to grant")).toHaveValue("3"); await dialog.getByLabel("Days to grant").fill(String(days));
  await dialog.getByLabel("Notes for the team (optional)").fill("Time for interviews approved");
  const expected = new Date(Date.parse(state.due) + days * 86400000).toISOString().slice(0, 10); await expect(dialog.getByText(`New deadline: ${expected}`, { exact: false })).toBeVisible();
  await dialog.getByRole("button", { name: "Approve extension", exact: true }).click(); await expect(dialog).toHaveCount(0);
  expect(state.writes[0].body).toEqual({ decision: "approved", approvedDays: days, notes: "Time for interviews approved" });
  await page.getByRole("combobox", { name: "Status", exact: true }).click(); await page.getByRole("option", { name: "Approved", exact: true }).click();
  await expect(page.getByText(`Granted ${days} days`, { exact: false })).toBeVisible(); expect(state.errors).toEqual([]);
});
test("staff can decline without granting days and keep their notes after a failed review", async ({ page, context }) => {
  const state = await setup(page, context, { staff: true, failFirst: true }); await page.goto("/staff/teams/deadline-requests");
  await page.getByRole("button", { name: "Decline", exact: true }).click(); const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Days to grant")).toHaveCount(0); await dialog.getByLabel("Notes for the team (optional)").fill("Please narrow the scope");
  await dialog.getByRole("button", { name: "Decline request", exact: true }).click(); await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Notes for the team (optional)")).toHaveValue("Please narrow the scope");
  await dialog.getByRole("button", { name: "Decline request", exact: true }).click(); await expect(dialog).toHaveCount(0);
  expect(state.writes[1].body).toEqual({ decision: "declined", notes: "Please narrow the scope" });
});
test("staff inspect all decisions for the same team and stage and can clear the history filter", async ({ page, context }) => {
  const state = await setup(page, context, { staff: true }); await page.goto("/staff/teams/deadline-requests");
  await page.getByRole("button", { name: "View stage history", exact: true }).click();
  await expect(page.getByText("History: Synthetic extension team · Submit a proposal", { exact: true })).toBeVisible();
  expect(state.reads.some(url => url.includes(`teamId=${teamId}`) && url.includes(`stageId=${stageId}`) && !url.includes("status="))).toBe(true);
  await page.getByRole("button", { name: "Clear history filter", exact: true }).click();
  await expect(page.getByText("History: Synthetic extension team · Submit a proposal", { exact: true })).toHaveCount(0);
});
test("the staff Teams page exposes the queue and pending count", async ({ page, context }) => {
  await setup(page, context, { staff: true }); await page.goto("/staff/teams");
  await expect(page.getByRole("link", { name: "Deadline requests (1)", exact: true })).toHaveAttribute("href", "/staff/teams/deadline-requests");
});
for (const role of ["viewer", "evaluator"]) test(`${role} cannot access review controls or fetch the staff queue`, async ({ page, context }) => {
  const state = await setup(page, context, { staff: true, role }); await page.goto("/staff/teams/deadline-requests");
  await expect(page.getByRole("alert").filter({ hasText: "Only super admins" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve or adjust days", exact: true })).toHaveCount(0);
  expect(state.reads.some(url => url.includes("/admin/stage-extensions"))).toBe(false);
});
test("extension requests and the review queue fit a phone viewport", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await setup(page, context, { staff: true, history: true }); await page.goto("/staff/teams/deadline-requests");
  await page.getByRole("button", { name: "Approve or adjust days", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible(); await expect(page.getByLabel("Days to grant")).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
test("approval arriving while the team waits refreshes the stage countdown without a page reload", async ({ page, context }) => {
  await page.clock.install();
  const state = await setup(page, context); await page.goto("/participant/submissions");
  await expect(page.getByRole("button", { name: "Request deadline extension", exact: true })).toBeVisible();
  const section = page.locator("section").filter({ has: page.getByRole("heading", { name: "3. Submit a proposal", exact: true }) });
  const newDeadline = state.approveExternally(), readsBefore = state.reads.length;
  await page.clock.fastForward(61000);
  await expect(section.getByText(`Your team’s deadline: ${newDeadline.slice(0, 10)}`, { exact: false })).toBeVisible();
  expect(state.reads.slice(readsBefore).some(url => url.includes("/team-workflow?"))).toBe(true);
  expect(state.errors).toEqual([]);
});
test.describe("explicit UTC deadlines", () => {
  test.use({ timezoneId: "America/Los_Angeles" });
  test("shows the date, time and timezone alongside the countdown on roadmap, stages and submission form", async ({ page, context }) => {
    const state = await setup(page, context), label = `${state.due.slice(0, 10)} ${state.due.slice(11, 16)} UTC`;
    for (const path of ["/participant/dashboard", "/participant/submissions", `/participant/submissions/${stageId}`]) {
      await page.goto(path);
      const time = page.locator(`time[datetime="${state.due}"]`);
      await expect(time.first()).toHaveText(label);
      await expect(time.first()).toBeVisible();
      await expect(page.getByRole("timer").first()).toContainText("remaining");
    }
    expect(state.errors).toEqual([]);
  });
});
