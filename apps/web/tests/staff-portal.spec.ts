import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const cohorts = [
  { id: "north", name: "AI Challenge 2026", status: "active", stageTimingMode: "rolling" },
  { id: "south", name: "AI Challenge Pilot", status: "archived", stageTimingMode: "fixed" },
];
const staff = { id: "staff-one", email: "staff@example.test", firstName: "Ada", lastName: "Mensah", role: "viewer" };

async function setup(page: Page, context: BrowserContext, collapsed = false) {
  await context.addCookies([
    { name: "auth_token", value: "present", url: "http://localhost:63781" },
    { name: "auth_portal", value: "staff", url: "http://localhost:63781" },
  ]);
  await page.addInitScript(({ staff, collapsed }) => {
    localStorage.setItem("auth_token", "test-token");
    localStorage.setItem("acmp-auth-store", JSON.stringify({
      state: { user: staff, portal: "staff", token: "test-token", isAuthenticated: true }, version: 0,
    }));
    localStorage.setItem("acmp-ui-store", JSON.stringify({ state: { sidebarCollapsed: collapsed }, version: 0 }));
  }, { staff, collapsed });
  await page.routeWebSocket("**/socket.io/**", socket => socket.close());

  let unread = 1;
  const reviewQueries: URLSearchParams[] = [];
  const analyticsCohorts: (string | null)[] = [];
  await page.route("**/api/**", async route => {
    const { pathname, searchParams } = new URL(route.request().url());
    const path = pathname.replace(/^\/api/, "");
    const firstCohort = searchParams.get("cohortId") === cohorts[0].id;
    let json: unknown = { data: [], total: 0 };
    if (path === "/auth/me") json = staff;
    else if (path === "/cohorts") json = { data: cohorts, meta: { total: 2, limit: 100, page: 1, totalPages: 1 } };
    else if (path === "/cohorts/north" || path === "/cohorts/south") json = cohorts.find(cohort => path.endsWith(cohort.id));
    else if (path.endsWith("/statistics") && path.startsWith("/cohorts/")) {
      json = { participantCount: path.includes("north") ? 220 : 40, organizationCount: 19, participantsWithoutTeam: 25 };
    } else if (path === "/teams/statistics") {
      json = { total: firstCohort ? 47 : 9, forming: 8, active: 21, submitted: 8, evaluated: 9, disqualified: 1, withBrief: 31 };
    } else if (path === "/briefs/statistics") {
      json = { total: 58, draft: 3, submitted: 4, inReview: 2, approved: 42, rejected: 5, revisionRequested: 2 };
    } else if (path === "/mentors/statistics") {
      json = { total: 12, active: 8, assignedTeams: 21, availableSlots: 18 };
    } else if (path === "/stages") {
      json = [{ id: "proposal", number: 3, name: "Submit a proposal", requiresManualApproval: true }];
    } else if (path === "/admin/submissions/pending-approval") {
      reviewQueries.push(searchParams);
    } else if (path === "/participants") {
      json = { total: 1, totalPages: 1, data: [{
        id: "nia", firstName: "Nia", lastName: "Mensah", participantId: "ATF26-100001-GHA",
        email: "nia@example.test", country: "Ghana", institution: "Example University",
        status: "ready", onboardingComplete: true, createdAt: "2026-11-22T11:00:00Z",
      }] };
    } else if (path === "/notifications/count") json = { total: 1, unread };
    else if (path === "/notifications/my") {
      json = { data: [{
        id: "review-ready", type: "submission_received", title: "Proposal received",
        body: "A team has submitted a proposal for review.", isRead: !unread, createdAt: "2026-12-10T12:00:00Z",
      }], total: 1, unreadCount: unread, totalPages: 1 };
    } else if (path === "/notifications/read-all") {
      unread = 0;
    } else if (path === "/chat/channels/my" || path.startsWith("/briefs/verticals/")) json = [];
    else if (path === "/admin/activity/hourly") json = { data: [{ hour: 9, count: 24 }, { hour: 10, count: 57 }, { hour: 11, count: 34 }] };
    else if (path === "/admin/activity/weekly") json = { data: [{ dayName: "Monday", count: 183 }, { dayName: "Tuesday", count: 256 }, { dayName: "Wednesday", count: 242 }] };
    else if (path === "/admin/reports") {
      analyticsCohorts.push(searchParams.get("cohortId"));
      json = { cohort: cohorts[firstCohort ? 0 : 1], generatedAt: "2026-12-25T12:00:00Z", filters: {},
        options: { countries: [], groups: [], verticals: [] }, definitions: [], coverage: [],
        sections: [{ key: "overview", title: "Programme overview", description: "Current programme records", metrics: [{ key: "teams", label: "Teams", value: firstCohort ? 47 : 9, description: "Current teams" }], charts: [], tables: [] }] };
    }
    await route.fulfill({ json });
  });
  return { reviewQueries, analyticsCohorts };
}

test("dashboard totals and analytics follow the selected cohort", async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  const { analyticsCohorts } = await setup(page, context);
  await page.goto("/staff/dashboard");
  await expect(page.getByRole("heading", { name: "AI Challenge 2026" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Team-level deadlines" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Total teams 47" })).toBeVisible();
  await expect(page.getByText("Changes requested", { exact: true }).locator("..")).toContainText("2");
  await expect(page.getByText("Rejected", { exact: true }).locator("..")).toContainText("5");

  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await page.getByRole("button", { name: "Select cohort, AI Challenge 2026" }).click();
  await page.getByRole("menuitem", { name: "AI Challenge Pilot" }).click();
  await expect(page.getByRole("link", { name: "Total teams 9" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Cohort stage deadlines" })).toBeVisible();
  await page.locator("main").getByRole("link", { name: "Analytics & Reports", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Analytics & Reports", exact: true })).toBeVisible();
  await expect.poll(() => analyticsCohorts).toContain(cohorts[1].id);
});

test("mobile navigation opens with a usable cohort selector and respects staff permissions", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page, context, true);
  await page.goto("/staff/dashboard");
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  const menu = page.getByRole("dialog", { name: "ACMP" });
  await expect(menu.getByRole("link", { name: "Audit Logs" })).toHaveCount(0);
  const cohort = menu.getByRole("combobox", { name: "Select cohort" });
  await cohort.click();
  await page.getByRole("option", { name: "AI Challenge Pilot" }).click();
  await expect(cohort).toContainText("AI Challenge Pilot");
  await menu.getByRole("link", { name: "Participants" }).click();
  await expect(menu).not.toBeVisible();
  await expect(page.getByRole("heading", { name: "Participants", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Bulk Import" })).toHaveCount(0);
  const table = page.getByRole("region", { name: "Participants", exact: true });
  const actions = table.getByRole("button", { name: "Actions for Nia Mensah" });
  await actions.scrollIntoViewIfNeeded();
  await expect(actions).toBeInViewport();
  expect(await table.evaluate(region => region.scrollLeft)).toBe(0);
  await actions.click();
  await expect(page.getByRole("menuitem", { name: "View participant" })).toBeVisible();
  expect(await page.locator("main").evaluate(main => main.scrollWidth <= main.clientWidth)).toBe(true);
});

test("staff notification bell opens the feed and reflects read state", async ({ page, context }) => {
  await setup(page, context);
  await page.goto("/staff/dashboard");
  await page.getByRole("link", { name: "Notifications, 1 unread" }).click();
  await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
  await expect(page.getByText("Proposal received")).toBeVisible();
  await page.getByRole("button", { name: "Mark all read" }).click();
  await expect(page.getByRole("link", { name: "Notifications", exact: true })).toBeVisible();
});

test("submission review can select and clear stage and status filters", async ({ page, context }) => {
  const { reviewQueries } = await setup(page, context);
  await page.goto("/staff/submissions/review");
  const status = page.getByRole("combobox", { name: "Submission status" });
  const stage = page.getByRole("combobox", { name: "Approval stage" });
  await stage.click();
  await page.getByRole("option", { name: "Stage 3: Submit a proposal" }).click();
  await status.click();
  await page.getByRole("option", { name: "Approved", exact: true }).click();
  await expect.poll(() => reviewQueries.some(query => query.get("stageId") === "proposal" && query.get("status") === "approved")).toBe(true);
  await stage.click();
  await page.getByRole("option", { name: "All approval stages" }).click();
  await status.click();
  await page.getByRole("option", { name: "All", exact: true }).click();
  await expect(stage).toContainText("All approval stages");
  await expect(status).toContainText("All");
  await expect(page.getByRole("heading", { name: "Submission Review", exact: true })).toBeVisible();
});
