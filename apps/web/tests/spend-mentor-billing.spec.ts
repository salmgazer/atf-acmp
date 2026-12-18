import { test, expect, type Page, type BrowserContext } from "@playwright/test";
const cohortId = "599653e3-5625-4d6b-b700-018259e3bb11", stageId = "904492e7-cdbf-4d4c-aebb-425edc4a2610", mentorId = "745eeaa6-9fc8-4b15-837a-961786f7f445";

async function setup(page: Page, context: BrowserContext, role = "program_manager") {
  const portal = role === "mentor" ? "mentor" : "staff";
  const user = { id: "synthetic-user", role, email: "synthetic@example.test", firstName: "Synthetic" };
  await context.addCookies([{ name: "auth_token", value: "present", url: "http://localhost:63781" }, { name: "auth_portal", value: portal, url: "http://localhost:63781" }]);
  await page.addInitScript(({ user, portal, cohortId }) => {
    localStorage.setItem("auth_token", "test-token");
    localStorage.setItem("acmp-auth-store", JSON.stringify({ state: { user, token: "test-token", portal, isAuthenticated: true }, version: 0 }));
    localStorage.setItem("acmp-staff-cohort-store", JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, portal, cohortId });
  const errors: string[] = [], reads: URL[] = [], writes: Array<{ path: string; body: any }> = [];
  const state = { rate: 25, payment: false, paid: false, completed: false };
  const spend = { estimatedUsd: 0.27, requests: 28, unpricedRequests: 1, inputTokens: 2800, outputTokens: 560, thinkingTokens: 280, cachedTokens: 140 };
  const booked = () => [{ id: "call-completed", teamId: "team", teamName: "Synthetic Team", scheduledAt: "2026-12-01T10:00:00Z", durationMinutes: 60, status: "completed", paymentStatus: state.paid ? "completed" : state.payment ? "pending" : null }, { id: "call-cancelled", teamId: "team", teamName: "Cancelled Team", scheduledAt: "2026-12-02T10:00:00Z", durationMinutes: 45, status: "cancelled", paymentStatus: null }];
  const payments = () => state.payment ? [{ id: "payment", mentorId, amount: 25, sessionsCount: 1, status: state.paid ? "completed" : "pending", createdAt: "2026-12-18T10:00:00Z", ...(state.paid ? { paidAt: "2026-12-18T10:00:00Z" } : {}) }] : [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    let data: unknown = [];
    if (route.request().method() !== "GET") {
      writes.push({ path, body: route.request().postDataJSON() });
      if (path.endsWith("/mentor-payments")) state.payment = true;
      if (path.endsWith("/payment/complete")) state.paid = true;
      if (path.includes("/mentor-portal/sessions/")) state.completed = true;
      data = { id: "payment" };
    } else {
      reads.push(url);
      if (path.endsWith("/auth/me")) data = user;
      else if (path.endsWith("/cohorts")) data = { data: [{ id: cohortId, name: "Synthetic QA cohort", status: "active" }], total: 1 };
      else if (path.endsWith("/stages")) data = [{ id: stageId, cohortId, number: 3, name: "Submit a proposal", workflowKey: "proposal", requiresAiEvaluation: true, requirements: {} }];
      else if (path.endsWith("/evaluations/spend/breakdown")) {
        const pageNumber = Number(url.searchParams.get("page") || 1), filtered = url.searchParams.has("search") || url.searchParams.get("status") === "failed";
        data = { summary: spend, stages: [{ ...spend, id: stageId, number: 3, name: "Submit a proposal" }], models: [{ ...spend, model: "synthetic-model" }], total: filtered ? 1 : 28, data: Array.from({ length: filtered ? 1 : pageNumber === 1 ? 25 : 3 }, (_, i) => ({ id: `${pageNumber}-${i}`, jobId: "removed", jobAvailable: false, teamAvailable: false, teamId: "team", teamName: "Synthetic Team", stageId, stageNumber: 3, stageName: "Submit a proposal", model: "synthetic-model", purpose: "score", attempt: 1, status: "received", startedAt: "2026-12-18T10:00:00Z", estimatedUsd: 0.01, inputTokens: 100, outputTokens: 20 })) };
      } else if (path.endsWith("/evaluations/spend")) data = spend;
      else if (path.includes("/evaluations/jobs") || path.endsWith("/evaluations")) data = { data: [], total: 0 };
      else if (path.endsWith("/queue/status")) data = { paused: true, waiting: 0, active: 0, completed: 0, failed: 0, delayed: 0 };
      else if (path.endsWith(`/mentor-payments/mentor/${mentorId}/sessions`)) data = booked();
      else if (path.endsWith(`/mentor-payments/mentor/${mentorId}`)) data = payments();
      else if (path.endsWith(`/mentor-payments/earnings/${mentorId}`)) data = { mentorId, sessionRate: state.rate, completedSessions: 1, totalEarned: state.rate, totalPaid: state.paid ? 25 : 0, unpaidAmount: state.paid ? 0 : state.rate, currentMonthEarned: state.rate, currentMonthPaid: 0, currentMonthUnpaid: state.rate };
      else if (path.endsWith(`/mentors/${mentorId}`)) data = { id: mentorId, cohortId, firstName: "Synthetic", lastName: "Mentor", email: "synthetic@example.test", status: "active", expertise: [], verticalScope: [], maxTeams: 3, assignments: [], createdAt: "2026-12-01T10:00:00Z" };
      else if (path.endsWith("/mentor-portal/sessions")) data = [{ id: "ended-call", teamId: "team", team: { name: "Synthetic Team" }, scheduledAt: "2026-12-01T10:00:00Z", durationMinutes: 45, status: state.completed ? "completed" : "confirmed", sessionNumber: 1, question: "Discuss design", actionItems: [] }];
    }
    await route.fulfill({ json: data });
  });
  return { state, reads, writes, errors };
}

test("spend banner opens a scoped breakdown with ledger pagination and filters", async ({ page, context }) => {
  const state = await setup(page, context);
  await page.goto("/staff/evaluations");
  await page.getByLabel("Stage", { exact: true }).click();
  await page.getByRole("option", { name: "Stage 3: Submit a proposal", exact: true }).click();
  await page.getByRole("link", { name: "View spend breakdown" }).click();
  await expect(page).toHaveURL(new RegExp(`stageId=${stageId}`));
  await expect(page.getByRole("heading", { name: "AI spend breakdown" })).toBeVisible();
  const pagination = page.getByRole("region", { name: "AI spend pagination" });
  await expect(pagination).toContainText("1-25 of 28");
  await pagination.getByRole("button", { name: "Next page" }).click();
  await expect(pagination).toContainText("26-28 of 28");
  await page.getByLabel("Search teams", { exact: true }).fill("Synthetic");
  await expect(pagination).toContainText("1-1 of 1");
  await expect(page.getByText(/known subtotal is incomplete/)).toBeVisible();
  expect(state.reads.some(url => url.pathname.endsWith("/spend/breakdown") && url.searchParams.get("stageId") === stageId)).toBe(true);
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

test("staff select completed bookings, record a pending payment and explicitly confirm a transfer", async ({ page, context }) => {
  const state = await setup(page, context);
  await page.goto(`/staff/mentors/${mentorId}`);
  const panel = page.getByRole("region", { name: "Booked calls and payments" });
  await expect(panel.getByRole("checkbox", { name: /Cancelled Team/ })).toBeDisabled();
  await panel.getByRole("checkbox", { name: /Synthetic Team/ }).check();
  await panel.getByRole("button", { name: "Record payment (1)", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Record pending payment", exact: true }).click();
  await expect(panel.getByText("Payment pending", { exact: true })).toBeVisible();
  expect(state.writes[0].body).toEqual({ mentorId, sessionIds: ["call-completed"], amount: 25 });
  await panel.getByRole("button", { name: "Mark paid", exact: true }).click();
  await expect(page.getByRole("button", { name: "Confirm paid", exact: true })).toBeDisabled();
  await page.getByLabel("Payment reference (required)").fill("TEST-TRANSFER");
  await page.getByRole("button", { name: "Confirm paid", exact: true }).click();
  await expect(panel.getByText("Paid", { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(2); expect(state.errors).toEqual([]);
});

test("read-only staff cannot record payments and missing rate is clearly explained", async ({ page, context }) => {
  const state = await setup(page, context, "viewer"); state.state.rate = 0;
  await page.goto(`/staff/mentors/${mentorId}`);
  await expect(page.getByText(/No payable rate is configured/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Record payment/ })).toHaveCount(0);
  expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

test("mentors explicitly complete a finished confirmed booked call in the calendar", async ({ page, context }) => {
  const state = await setup(page, context, "mentor");
  await page.goto("/mentor/calendar");
  await page.getByText("Past and closed bookings", { exact: false }).click();
  await page.getByRole("button", { name: /Synthetic Team/ }).click();
  await page.getByRole("button", { name: "Complete call", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("only if this booked call actually happened");
  await page.getByRole("button", { name: "Confirm completion", exact: true }).click();
  await expect.poll(() => state.state.completed).toBe(true);
  expect(state.writes[0].path).toBe("/api/mentor-portal/sessions/ended-call/complete");
  expect(state.errors).toEqual([]);
});
