import { test, expect, type Page, type BrowserContext } from "@playwright/test";

const staffId = "view-staff", targetId = "view-participant", cohortId = "view-cohort", teamId = "view-team";
const staffToken = "original-staff-access", viewToken = "limited-view-access";
const date = "2026-12-01T00:00:00.000Z";
const briefId = "view-brief";

async function setup(page: Page, context: BrowserContext, {
  role = "program_manager",
  rejectStart = false,
  invalidView,
  onboarded = false,
}: {
  role?: string;
  rejectStart?: boolean;
  invalidView?: "missing-token" | "expired";
  onboarded?: boolean;
} = {}) {
  const staff = { id: staffId, role, email: "support@example.test", firstName: "Support", lastName: "Staff", mustChangePassword: false };
  const target = { id: targetId, participantId: "SYNTHETIC-VIEW", cohortId, email: "participant@example.test", firstName: "Target", lastName: "Participant", country: "Ghana", status: "active", onboardingComplete: onboarded, mustChangePassword: !onboarded, skills: [], interests: [], builderConfirm: true, preference: {}, createdAt: date, updatedAt: date };
  const impersonation = { viewId: "view-session", staffId, staffName: "Support Staff", expiresAt: new Date(Date.now() + (invalidView === "expired" ? -1000 : 900000)).toISOString() };
  const participantUser = { ...target, role: "participant", impersonation };
  const cohort = { id: cohortId, name: "View cohort", status: "active", countries: ["Ghana"], teamSizeMin: 3, teamSizeMax: 5 };
  const brief = { id: briefId, cohortId, title: "Example partner brief", status: "approved", organizationId: "view-partner", organization: { name: "Example partner" }, teamsCount: 11, maxTeams: 25, tags: [], imageUrls: [], revisionCount: 0, createdAt: date };
  const team = { id: teamId, name: "Example team", status: "forming", cohortId, cohort, inviteCode: "VIEW1234", briefPreference: "partner", recruitmentOpen: true, createdAt: date,
    members: [{ id: "view-member", teamId, participantId: targetId, role: "lead", status: "confirmed", joinedAt: date, participant: target }] };
  const requests: Array<{ path: string; method: string; token: string }> = [];
  const clientErrors: string[] = [];
  page.on("pageerror", error => clientErrors.push(error.message));
  let expired = false;
  await context.addCookies([{ name: "auth_token", value: "present", url: "http://localhost:63781" }, { name: "auth_portal", value: "staff", url: "http://localhost:63781" }]);
  await context.addInitScript(user => {
    if (!localStorage.getItem("acmp-auth-store")) {
      localStorage.setItem("auth_token", "original-staff-access");
      localStorage.setItem("acmp-auth-store", JSON.stringify({ state: { user, token: "original-staff-access", portal: "staff", isAuthenticated: true }, version: 0 }));
    }
  }, staff);
  await context.route("**/socket.io/**", route => route.abort());
  await context.route("**/api/**", async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname, method = req.method();
    const token = req.headers().authorization || "";
    requests.push({ path, method, token });
    if (path.endsWith("/admin/participant-views") && method === "POST") {
      expect(token).toBe("Bearer " + staffToken); expect(req.postDataJSON()).toEqual({ participantId: targetId });
      await route.fulfill(rejectStart ? { status: 403, json: { message: "Staff access is no longer authorized" } } : { json: { ...(invalidView === "missing-token" ? {} : { accessToken: viewToken }), expiresIn: 900, user: participantUser } }); return;
    }
    if (path.endsWith("/auth/participant-view/end")) { expect(token).toBe("Bearer " + viewToken); await route.fulfill({ json: { message: "Participant view ended" } }); return; }
    if (expired && token === "Bearer " + viewToken) { await route.fulfill({ status: 401, json: { message: "Participant view expired" } }); return; }
    let data: unknown = [];
    if (path.endsWith("/auth/me")) data = token === "Bearer " + viewToken ? participantUser : staff;
    else if (path.endsWith("/participants/me")) data = target;
    else if (path.endsWith("/participants/statistics")) data = { total: 1, active: 0, inactive: 1, ready: 0, assigned: 0, onboardingCompleted: 0 };
    else if (path.endsWith("/participants")) data = { data: [target], total: 1, page: 1, totalPages: 1 };
    else if (path.endsWith("/cohorts")) data = { data: [cohort], total: 1 };
    else if (path.endsWith("/cohorts/" + cohortId)) data = cohort;
    else if (path.endsWith("/briefs/" + briefId)) data = brief;
    else if (path.endsWith("/teams/statistics")) data = { total: 1, forming: 1, active: 0, withBrief: 0, averageMembers: 1 };
    else if (path.endsWith("/teams")) {
      if (url.searchParams.has("briefId")) {
        expect(url.searchParams.get("briefId")).toBe(briefId);
        expect(url.searchParams.get("cohortId")).toBe(cohortId);
        const pageNumber = Number(url.searchParams.get("page"));
        const otherTeams = Array.from({ length: 10 }, (_, index) => ({ id: `other-team-${index}`, name: `Other assigned team ${index + 1}` }));
        data = { data: pageNumber === 1 ? otherTeams : [team], total: 11, page: pageNumber, totalPages: 2 };
      } else {
        data = { data: [team], total: 1, page: 1, totalPages: 1 };
      }
    }
    else if (path.endsWith("/teams/" + teamId) || path.endsWith("/teams/my/" + targetId)) data = team;
    else if (path.endsWith("/sessions")) data = { upcoming: [], past: [] };
    else if (path.endsWith("/formation/preview")) data = null;
    else if (path.endsWith("/unread-count")) data = { count: 0 };
    await route.fulfill({ json: data });
  });
  const open = async () => {
    await page.goto("/staff/participants");
    await page.getByRole("button", { name: "Actions for Target Participant" }).click();
    await page.getByRole("menuitem", { name: "View as participant", exact: true }).click();
    await page.waitForURL("**/participant/onboarding");
    await expect(page.getByRole("region", { name: "Read-only participant view" })).toBeVisible();
  };
  return { requests, open, clientErrors, expire: () => { expired = true; } };
}

test("staff enter an isolated participant view and return with the original staff session intact", async ({ page, context }) => {
  const state = await setup(page, context); await state.open();
  await expect(page.getByPlaceholder("Create a strong password")).toHaveAttribute("readonly", "");
  await expect(page.getByRole("button", { name: "Change Password & Continue" })).toBeDisabled();
  const stored = await page.evaluate(() => ({ token: localStorage.getItem("auth_token"), state: JSON.parse(localStorage.getItem("acmp-auth-store")!), cookie: document.cookie }));
  expect(stored.token).toBe(staffToken); expect(stored.state.state.user.role).toBe("program_manager"); expect(stored.cookie).toContain("auth_portal=staff");
  await page.reload(); await expect(page.getByRole("region", { name: "Read-only participant view" })).toBeVisible();
  await page.goto("/participant/team");
  await expect(page.getByRole("button", { name: "Mark team complete", exact: true })).toBeDisabled();
  expect(state.requests.filter(req => req.token === "Bearer " + viewToken && !["GET", "HEAD"].includes(req.method))).toEqual([]);
  await page.getByRole("button", { name: "Return to staff" }).click();
  await page.waitForURL("**/staff/participants");
  await expect(page.getByRole("region", { name: "Read-only participant view" })).toHaveCount(0);
  expect(state.requests.some(req => req.path.endsWith("/auth/participant-view/end"))).toBe(true);
  expect(await page.evaluate(() => sessionStorage.getItem("acmp-participant-view"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("auth_token"))).toBe(staffToken);
  expect(state.clientErrors).toEqual([]);
});

test("another staff tab stays authenticated as staff during the participant view", async ({ page, context }) => {
  const state = await setup(page, context); await state.open();
  const other = await context.newPage(); await other.goto("/staff/participants");
  await expect(other.getByRole("button", { name: "Actions for Target Participant" })).toBeVisible();
  await expect(other.getByRole("region", { name: "Read-only participant view" })).toHaveCount(0);
  expect(await other.evaluate(() => sessionStorage.getItem("acmp-participant-view"))).toBeNull();
});
test("a preview document never falls back to a writable staff token when its tab marker disappears", async ({ page, context }) => {
  await page.clock.install();
  const state = await setup(page, context); await state.open(); await page.goto("/participant/team");
  await expect(page.getByRole("button", { name: "Mark team complete", exact: true })).toBeDisabled();
  await page.evaluate(() => sessionStorage.removeItem("acmp-participant-view"));
  const before = state.requests.length;
  await page.clock.fastForward(31000);
  await page.getByRole("link", { name: "Home", exact: true }).click(); await page.waitForURL("**/participant/onboarding");
  await expect(page.getByRole("region", { name: "Read-only participant view" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("auth_token"))).toBe(staffToken);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("acmp-auth-store")!).state.user.role)).toBe("program_manager");
  expect(state.requests.slice(before).some(req => req.path.endsWith("/participants/me") && req.token === "Bearer " + viewToken)).toBe(true);
  expect(state.requests.slice(before).some(req => req.token === "Bearer " + staffToken)).toBe(false);
  await page.getByRole("button", { name: "Return to staff" }).click(); await page.waitForURL("**/staff/participants");
});

for (const role of ["super_admin", "program_manager"]) test(`${role} can start viewing from a team lead or individual member card`, async ({ page, context }) => {
  await setup(page, context, { role });
  await page.goto("/staff/teams"); await expect(page.getByRole("button", { name: "View as Target Participant" })).toBeVisible();
  await page.goto("/staff/teams/" + teamId);
  await page.getByRole("button", { name: "View as Target Participant" }).click();
  await page.waitForURL("**/participant/onboarding");
  await expect(page.getByRole("region", { name: "Read-only participant view" })).toContainText("Target Participant");
});
test("staff can open an assigned team and view its Team page as the confirmed lead", async ({ page, context }) => {
  const state = await setup(page, context, { onboarded: true });
  await page.route(url => url.pathname.endsWith("/teams") && url.searchParams.get("briefId") === briefId, route => route.fulfill({ json: [] }), { times: 1 });
  await page.goto("/staff/briefs/" + briefId);
  const assignments = page.getByRole("region", { name: "Assigned teams" });
  await expect(assignments.getByRole("alert")).toContainText("Couldn’t load assigned teams.");
  await assignments.getByRole("button", { name: "Try again" }).click();
  await expect(assignments.getByRole("link")).toHaveCount(10);
  await assignments.getByRole("button", { name: "Next page of assigned teams" }).click();
  const assignedTeam = assignments.getByRole("link", { name: "Example team", exact: true });
  await expect(assignedTeam).toHaveAttribute("href", "/staff/teams/" + teamId);
  await assignedTeam.click();
  await page.getByRole("button", { name: "View as team lead", exact: true }).click();
  await page.waitForURL("**/participant/team");
  await expect(page.getByRole("region", { name: "Read-only participant view" })).toContainText("Target Participant");
  await expect(page.getByRole("button", { name: "Mark team complete", exact: true })).toBeDisabled();
  expect(state.requests.filter(req => req.token === "Bearer " + viewToken && !["GET", "HEAD"].includes(req.method))).toEqual([]);
  await page.getByRole("button", { name: "Return to staff" }).click();
  await page.waitForURL("**/staff/teams/" + teamId);
  await expect(page.getByRole("button", { name: "View as team lead", exact: true })).toBeVisible();
  expect(state.clientErrors).toEqual([]);
});
for (const role of ["viewer", "evaluator"]) test(`${role} has no impersonation actions`, async ({ page, context }) => {
  const state = await setup(page, context, { role }); await page.goto("/staff/participants");
  await page.getByRole("button", { name: "Actions for Target Participant" }).click(); await expect(page.getByRole("menuitem", { name: "View as participant", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape"); await page.goto("/staff/teams");
  await expect(page.getByRole("button", { name: "View as Target Participant" })).toHaveCount(0);
  await page.goto("/staff/teams/" + teamId);
  await expect(page.getByRole("heading", { name: "Example team" })).toBeVisible();
  await expect(page.getByRole("button", { name: "View as team lead", exact: true })).toHaveCount(0);
  expect(state.requests.some(req => req.path.endsWith("/admin/participant-views"))).toBe(false);
});
test("a denied start leaves staff authentication and cookies unchanged", async ({ page, context }) => {
  await setup(page, context, { rejectStart: true }); await page.goto("/staff/participants");
  await page.getByRole("button", { name: "Actions for Target Participant" }).click(); await page.getByRole("menuitem", { name: "View as participant", exact: true }).click();
  await expect(page.getByText("Staff access is no longer authorized").first()).toBeVisible();
  expect(page.url()).toContain("/staff/participants"); expect(await page.evaluate(() => localStorage.getItem("auth_token"))).toBe(staffToken);
  expect(await page.evaluate(() => sessionStorage.getItem("acmp-participant-view"))).toBeNull();
});
for (const invalidView of ["missing-token", "expired"] as const) test(`an invalid ${invalidView} response stays on staff without overwriting authentication`, async ({ page, context }) => {
  const state = await setup(page, context, { invalidView });
  await page.goto("/staff/participants");
  await page.getByRole("button", { name: "Actions for Target Participant" }).click();
  await page.getByRole("menuitem", { name: "View as participant", exact: true }).click();
  await expect(page.getByText("The server did not provide a valid read-only participant view. Please try again.").first()).toBeVisible();
  expect(page.url()).toContain("/staff/participants");
  expect(await page.evaluate(() => localStorage.getItem("auth_token"))).toBe(staffToken);
  expect(await page.evaluate(() => sessionStorage.getItem("acmp-participant-view"))).toBeNull();
  expect(await page.evaluate(() => sessionStorage.getItem("acmp-participant-view:auth_token"))).toBeNull();
  expect(state.requests.some(req => req.token === "Bearer undefined")).toBe(false);
  expect(state.clientErrors).toEqual([]);
});
test("an expired view does not refresh or log out the original staff session", async ({ page, context }) => {
  const state = await setup(page, context); await state.open(); state.expire();
  await page.reload(); await expect(page.getByRole("alert").filter({ hasText: "Your participant view has ended" })).toBeVisible();
  expect(state.requests.some(req => /\/auth\/(refresh|logout)$/.test(req.path))).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem("auth_token"))).toBe(staffToken);
  await page.getByRole("button", { name: "Return to staff" }).click(); await page.waitForURL("**/staff/participants");
});
test("the view has an accessible exit on mobile and expires on its clock", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.clock.install();
  const state = await setup(page, context); await state.open();
  await expect(page.getByRole("button", { name: "Return to staff" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.clock.fastForward(16 * 60000);
  await expect(page.getByRole("region", { name: "Read-only participant view" })).toContainText("This view has expired");
  await expect(page.getByRole("alert").filter({ hasText: "Your participant view has ended" })).toBeVisible();
});
