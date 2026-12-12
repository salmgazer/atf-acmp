import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const organizationId = "org-test";
const timestamp = "2026-12-01T12:00:00Z";
const partner = {
  id: organizationId, name: "Mosaic Health", email: "contact@example.test", contactPerson: "Morgan Lee",
  status: "approved", canManage: true, country: "Ghana", industry: "Healthcare",
  cohortId: "cohort-test", cohort: { id: "cohort-test", name: "AI Challenge 2026" },
};
const brief = {
  id: "brief-test", title: "Helping patients find available clinic appointments",
  description: "A clearer way for patients to find open appointment slots in local clinics.",
  problemStatement: "Patients currently call clinics individually to find an appointment.",
  expectedOutcomes: "Reduce the time patients spend looking for available appointments.",
  createdAt: timestamp, updatedAt: timestamp, organizationId, status: "approved", maxTeams: 5,
  teamsCount: 2, vertical: { name: "Healthcare" }, fitScore: 84, tags: [],
};
const revision = {
  ...brief, id: "brief-revision", status: "revision_requested",
  title: "Preparing clinic reports from appointment records",
  reviewFeedback: "Please include anonymised example records.",
};
const team = {
  id: "team-test", name: "Mosaic Clinic Team", description: "Making appointment availability easier to find.",
  status: "active", memberCount: 4, brief, updatedAt: timestamp, mentor: { firstName: "Alex", lastName: "Smith" },
};

async function setup(page: Page, context: BrowserContext, canManage = true) {
  const user = { id: "account-test", firstName: "Morgan", email: partner.email, role: "organization", onboardingComplete: true, isActive: true };
  await context.addCookies([
    { name: "auth_token", value: "present", url: "http://localhost:63781" },
    { name: "auth_portal", value: "partner", url: "http://localhost:63781" },
  ]);
  await page.addInitScript((account) => {
    localStorage.setItem("auth_token", "test-token");
    localStorage.setItem("acmp-auth-store", JSON.stringify({
      state: { user: account, token: "test-token", portal: "partner", isAuthenticated: true }, version: 0,
    }));
  }, user);
  const listRequests: URL[] = [];
  const writes: { path: string; body: string | null; authorization?: string; contentType?: string }[] = [];
  let createdBrief = { ...brief, id: "brief-draft", status: "draft", teamsCount: 0 };
  let account = { ...partner, canManage, logoUrl: "" };
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname: path, searchParams: params } = url;
    const pageNumber = Number(params.get("page") || 1);
    let data: unknown = [];
    if (path.endsWith("/auth/me")) data = user;
    else if (path.endsWith("/organizations/me")) data = account;
    else if (path.endsWith("/organizations/me/verticals")) data = [{ id: "health", name: "Healthcare", isActive: true }];
    else if (path.endsWith("/briefs") && request.method() === "POST") {
      writes.push({ path, body: request.postData() });
      createdBrief = { ...createdBrief, ...request.postDataJSON() };
      data = createdBrief;
    } else if (path.endsWith("/briefs/brief-draft")) {
      if (request.method() === "PATCH") {
        writes.push({ path, body: request.postData() });
        createdBrief = { ...createdBrief, ...request.postDataJSON() };
      }
      data = createdBrief;
    } else if (path.endsWith("/briefs")) {
      listRequests.push(url);
      const status = params.get("status");
      const search = params.get("search")?.toLowerCase();
      const rows = [brief, revision].filter((item) => (!status || status === item.status) && (!search || item.title.toLowerCase().includes(search)));
      data = { data: params.get("pendingReview") ? [] : rows, total: params.get("pendingReview") ? 0 : status || search ? rows.length : 24, page: pageNumber, totalPages: status || search ? 1 : 2 };
    } else if (path.endsWith("/teams")) {
      listRequests.push(url);
      data = { data: [team], total: 1, page: pageNumber, totalPages: 1 };
    } else if (path.endsWith("/briefs/brief-test")) data = brief;
    else if (path.endsWith("/briefs/brief-revision")) data = revision;
    else if (path.endsWith("/brief-events/brief/brief-test")) data = { events: [], canManage };
    else if (path.endsWith(`/organizations/${organizationId}`) && request.method() === "PATCH") {
      writes.push({ path, body: request.postData() });
      account = { ...account, ...request.postDataJSON() };
      data = account;
    } else if (path.endsWith(`/organizations/${organizationId}/logo/upload`)) {
      writes.push({ path, body: request.postData(), authorization: request.headers().authorization, contentType: request.headers()["content-type"] });
      account = { ...account, logoUrl: "/logos/image_only/Brand-Mark_Red.png" };
      data = account;
    }
    await route.fulfill({ json: data });
  });
  return { listRequests, writes };
}

test("partner dashboard uses organization totals and links to a filtered, paginated brief list", async ({ page, context }) => {
  const { listRequests } = await setup(page, context);
  await page.goto("/partners/dashboard");
  await expect(page.getByRole("heading", { name: partner.name })).toBeVisible();
  await expect(page.getByRole("link", { name: "Briefs 24", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "See feedback" }).click();
  await expect(page.getByRole("combobox", { name: "Brief status" })).toHaveText("Needs Revision");
  await expect(page.getByRole("link", { name: revision.title })).toBeVisible();
  await expect(page.getByRole("link", { name: brief.title })).toHaveCount(0);
  await page.getByRole("button", { name: `Actions for ${revision.title}` }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await expect(page.getByRole("heading", { name: "Edit Brief" })).toBeVisible();
  await page.goto("/partners/briefs");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
  await page.getByRole("textbox", { name: "Search briefs" }).fill("patients");
  await expect(page.getByText("1 brief", { exact: true })).toBeVisible();
  expect(listRequests.every((request) => request.searchParams.get("organizationId") === organizationId)).toBe(true);
});

test("mobile partner navigation and team filters fit without horizontal scrolling", async ({ page, context }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { listRequests } = await setup(page, context, false);
  await page.goto("/partners/dashboard");
  await expect(page.getByRole("heading", { name: partner.name })).toBeVisible();
  await expect(page.getByRole("link", { name: "New Brief" })).toHaveCount(0);
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Teams" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: team.name })).toBeVisible();
  await page.getByRole("combobox", { name: "Filter by brief" }).click();
  await page.getByRole("option", { name: brief.title }).click();
  await expect.poll(() => listRequests.findLast((request) => request.pathname.endsWith("/teams"))?.searchParams.get("briefId")).toBe(brief.id);
  expect(await page.locator("main").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("partner profile saves edits and uploads a logo using the authenticated API", async ({ page, context }) => {
  const { writes } = await setup(page, context);
  await page.goto("/partners/profile");
  await page.getByLabel("Partner Name").fill("Mosaic Health Services");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByText("Partner updated successfully")).toBeVisible();
  const fileChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload logo" }).click();
  await (await fileChooser).setFiles({ name: "test.png", mimeType: "image/png", buffer: Buffer.from([137, 80, 78, 71]) });
  await expect(page.getByRole("button", { name: "Change logo" })).toBeVisible();
  expect(writes[0].body).toContain("Mosaic Health Services");
  expect(writes[1].authorization).toBe("Bearer test-token");
  expect(writes[1].contentType).toMatch(/^multipart\/form-data; boundary=/);
});


test("a partner can create and update a brief from a phone-sized viewport", async ({ page, context }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { writes } = await setup(page, context);
  await page.goto("/partners/briefs/new");
  await page.getByLabel("Brief Title").fill("New clinic brief");
  await page.getByLabel("Vertical / Sector").selectOption("health");
  const editors = page.locator('[contenteditable="true"]');
  await editors.nth(0).fill("An overview of the clinic appointments challenge.");
  await editors.nth(1).fill("Patients visit multiple clinics to find availability.");
  await editors.nth(2).fill("Reduce appointment search times.");
  expect(await page.locator("main").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole("button", { name: "Create Brief", exact: true }).click();
  await expect(page.getByRole("heading", { name: "New clinic brief", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await page.getByLabel("Brief Title").fill("Updated clinic brief");
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Updated clinic brief", exact: true })).toBeVisible();
  expect(writes[0].body).toContain('"organizationId":"org-test"');
  expect(writes[1].body).toContain('"title":"Updated clinic brief"');
});

test("new partners can open public onboarding from the sign-in page", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/partners/login");
  await page.getByRole("link", { name: "Submit a partner brief" }).click();
  await expect(page).toHaveURL(/\/onboard-partner$/);
  await expect(page.getByRole("heading", { name: "Organisation Details" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Step 1, Organisation" })).toHaveAttribute("aria-current", "step");
});
