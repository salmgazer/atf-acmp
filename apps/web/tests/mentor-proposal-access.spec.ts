import { test, expect, type Page, type BrowserContext } from "@playwright/test";

const participantId = "mentor-gate-lead", teamId = "mentor-gate-team", mentorId = "mentor-gate-mentor", cohortId = "mentor-gate-cohort", claimId = "mentor-gate-claim";
async function setup(page: Page, context: BrowserContext, options: { unlocked?: boolean; claimed?: boolean; failStatus?: boolean } = {}) {
  const user = { id: participantId, participantId, participant: { id: participantId, cohortId }, cohortId, role: "participant", email: "synthetic@example.test", firstName: "Synthetic", lastName: "Lead", country: "Ghana", onboardingComplete: true, mustChangePassword: false, builderConfirm: true, skills: [], interests: [] };
  const mentor = { id: mentorId, firstName: "Synthetic", lastName: "Mentor", company: "Example", title: "Engineer", bio: "Guides teams", capabilities: [], expertise: [], isAvailable: true, availableClaimSlots: 3 };
  const team = { id: teamId, name: "Synthetic mentor team", cohortId, briefId: "mentor-gate-brief", briefTitle: "Example problem", briefPreference: "partner", status: "forming" };
  const claim = { id: claimId, mentorId, teamId, status: "active", sessionCount: 0, swapUsed: false, claimedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 14 * 86400000).toISOString(), mentor, scheduledSessions: [] };
  const state = { unlocked: options.unlocked === true, claimed: options.claimed === true, failStatus: options.failStatus === true };
  const requests: Array<{ path: string; method: string }> = [], errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await context.addCookies([{ name: "auth_token", value: "present", url: "http://localhost:63781" }, { name: "auth_portal", value: "participant", url: "http://localhost:63781" }]);
  await context.addInitScript(user => { localStorage.setItem("auth_token", "mentor-gate-token"); localStorage.setItem("acmp-auth-store", JSON.stringify({ state: { user, token: "mentor-gate-token", portal: "participant", isAuthenticated: true }, version: 0 })); }, user);
  await page.routeWebSocket(/socket\.io/, socket => socket.close()); await page.route("**/*onesignal*", route => route.abort());
  await page.route("**/api/**", async route => {
    const req = route.request(), path = new URL(req.url()).pathname; requests.push({ path, method: req.method() }); let data: unknown = [];
    if (path.endsWith("/mentor-claims/team-status")) {
      if (state.failStatus) { await route.fulfill({ status: 503, json: { message: "Access check unavailable" } }); return; }
      // Include an old claim while locked to verify cached/legacy claims never bypass the portal gate.
      data = { hasClaim: state.claimed, claim: state.claimed ? claim : undefined, canSwap: false, sessionsRemaining: state.unlocked ? 3 : 0, mentorClaimUnlocked: state.unlocked,
        unlockingStageName: "Submit a proposal", unlockingStageReason: state.unlocked ? undefined : "Your proposal is awaiting ATF approval. Mentors become available once it is approved." };
    } else if (path.endsWith("/mentor-claims/browse")) data = { data: [mentor], total: 1, page: 1, limit: 20, totalPages: 1 };
    else if (path.includes("/mentor-claims/eligibility/")) data = { eligible: state.unlocked, mentorClaimUnlocked: state.unlocked, mentorHasCapacity: true, teamHasActiveClaim: state.claimed };
    else if (path.endsWith(`/mentor-claims/${claimId}/sessions`)) data = [];
    else if (path.includes("/availability/slots")) data = { slots: [], mentorId, timezone: "UTC" };
    else if (path.endsWith("/auth/me") || path.endsWith("/participants/me")) data = user;
    else if (path.endsWith(`/teams/my/${participantId}`)) data = team;
    else if (path.endsWith("/team-workflow")) data = { team, canEdit: true, learningComplete: true, mentorAccess: { unlocked: state.unlocked, reason: "Mentors unlock after ATF approves your proposal." },
      proposal: { id: "proposal", status: state.unlocked ? "approved" : "pending_approval" }, steps: ["team", "problem", "proposal", "warmup", "evaluation", "build"].map((key, index) => ({ key, number: index + 1, name: ["Form a team", "Choose a problem", "Submit a proposal", "Team warmup", "Pass evaluation", "Build and submit"][index], stageId: `gate-${key}`, completed: index < 3, status: index < 3 ? "completed" : "locked" })) };
    else if (path.endsWith("/team-workflow/extensions")) data = { teamId, isLead: true, serverNow: new Date().toISOString(), stages: [], requests: [] };
    else if (path.endsWith("/unread-count")) data = { count: 0 };
    await route.fulfill({ json: data });
  });
  return { requests, errors, state };
}

for (const path of ["/participant/mentors", `/participant/mentors/${mentorId}`, "/participant/mentors/sessions"]) {
  for (const claimed of [false, true]) test(`unapproved proposals block ${path} with ${claimed ? "an existing" : "no"} claim`, async ({ page, context }) => {
    const result = await setup(page, context, { claimed }); await page.goto(path);
    await expect(page.getByRole("heading", { name: "Mentors unlock after proposal approval", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "View proposal stage", exact: true })).toHaveAttribute("href", "/participant/submissions");
    expect(result.requests.filter(req => req.path.includes("/browse") || req.path.includes("/availability/") || req.path.endsWith(`/${claimId}/sessions`))).toEqual([]);
    expect(result.requests.filter(req => req.method !== "GET")).toEqual([]); expect(result.errors).toEqual([]);
  });
}
test("approved proposals can browse mentors and open mentor details", async ({ page, context }) => {
  const result = await setup(page, context, { unlocked: true }); await page.goto("/participant/mentors");
  await expect(page.getByRole("heading", { name: "Find a Mentor", exact: true })).toBeVisible();
  await expect(page.getByText("Synthetic Mentor", { exact: true })).toBeVisible();
  await page.goto(`/participant/mentors/${mentorId}`); await expect(page.getByRole("heading", { name: "Mentor Profile", exact: true })).toBeVisible();
  expect(result.requests.some(req => req.path.includes("/browse"))).toBe(true); expect(result.errors).toEqual([]);
});
test("approved teams with a claim can access the session booking page", async ({ page, context }) => {
  const result = await setup(page, context, { unlocked: true, claimed: true }); await page.goto("/participant/mentors/sessions");
  await expect(page.getByRole("heading", { name: "Sessions with Synthetic Mentor", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Book First Session|Book Next Session|Book Session/ }).first()).toBeVisible();
  expect(result.requests.some(req => req.path.endsWith(`/${claimId}/sessions`))).toBe(true); expect(result.errors).toEqual([]);
});
test("an access check failure keeps mentors hidden and offers retry", async ({ page, context }) => {
  const result = await setup(page, context, { unlocked: true, failStatus: true }); await page.goto("/participant/mentors");
  await expect(page.getByRole("heading", { name: "Could not verify mentor access", exact: true })).toBeVisible();
  expect(result.requests.some(req => req.path.includes("/browse"))).toBe(false);
  result.state.failStatus = false; await page.getByRole("button", { name: "Retry mentor access", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Find a Mentor", exact: true })).toBeVisible(); expect(result.errors).toEqual([]);
});
test("a proposal approval arriving while the team waits unlocks mentor browsing", async ({ page, context }) => {
  await page.clock.install(); const result = await setup(page, context); await page.goto("/participant/mentors");
  await expect(page.getByRole("heading", { name: "Mentors unlock after proposal approval", exact: true })).toBeVisible();
  result.state.unlocked = true; await page.clock.fastForward(31000);
  await expect(page.getByRole("heading", { name: "Find a Mentor", exact: true })).toBeVisible();
  expect(result.errors).toEqual([]);
});
test("revoked approval hides a cached mentor claim and prevents new availability fetches", async ({ page, context }) => {
  await page.clock.install(); const result = await setup(page, context, { unlocked: true, claimed: true }); await page.goto("/participant/mentors/sessions");
  await expect(page.getByRole("heading", { name: "Sessions with Synthetic Mentor", exact: true })).toBeVisible();
  result.state.unlocked = false; await page.clock.fastForward(31000);
  await expect(page.getByRole("heading", { name: "Mentors unlock after proposal approval", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sessions with Synthetic Mentor", exact: true })).toHaveCount(0); expect(result.errors).toEqual([]);
});
test("the stages page links to mentors only after proposal approval", async ({ page, context }) => {
  const result = await setup(page, context); await page.goto("/participant/submissions");
  await expect(page.getByRole("link", { name: "Browse mentors and book your first call", exact: true })).toHaveCount(0);
  await expect(page.getByText("Mentors unlock after ATF approves your proposal.", { exact: true })).toBeVisible();
  result.state.unlocked = true; await page.reload();
  const link = page.getByRole("link", { name: "Browse mentors and book your first call", exact: true }); await expect(link).toBeVisible();
  await expect(page.locator("section").filter({ has: page.getByRole("heading", { name: "3. Submit a proposal", exact: true }) }).getByRole("link", { name: "Browse mentors and book your first call", exact: true })).toBeVisible();
  expect(result.errors).toEqual([]);
});
test("the locked mentor page is usable on a phone", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await setup(page, context, { claimed: true }); await page.goto("/participant/mentors");
  await expect(page.getByRole("heading", { name: "Mentors unlock after proposal approval", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
