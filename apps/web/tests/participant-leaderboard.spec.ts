import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const cohortId = "leaderboard-cohort";
const participantId = "leaderboard-participant";
const teamId = "team-orbit";
const routePath = "/participant/leaderboard";
const countries = ["Ghana", "Nigeria", "Kenya", "South Africa"];
const entries = Array.from({ length: 23 }, (_, index) => ({
  rank: index + 1,
  teamId: index === 20 ? teamId : `team-${index + 1}`,
  teamName: index === 20 ? "Team Orbit" : ["Civic Circuit", "Harvest Lab", "Care Studio", "BrightGrid", "Fieldwork AI", "LedgerLoop", "Coastline", "WellSpring"][index] ?? `Challenge Team ${index + 1}`,
  country: countries[index % countries.length],
  verticalId: index % 2 === 0 ? "health" : "agriculture",
  verticalName: index % 2 === 0 ? "Health" : "Agriculture",
  memberCount: 3 + index % 3,
  finalScore: 96.8 - index * 0.7,
  stageScores: [],
  evaluatedAt: "2026-12-11T17:00:00Z",
}));

async function setup(page: Page, context: BrowserContext, options: { privateBoard?: boolean; showScores?: boolean; pendingMembership?: boolean; firstPageTeam?: boolean } = {}) {
  const user = { id: participantId, participantId, cohortId, cohort: { countries: ["GH", "NG", "KE", "ZA", "Senegal"] }, firstName: "Amara", lastName: "Mensah", email: "participant@example.test", role: "participant", status: "assigned", onboardingComplete: true, mustChangePassword: false, country: "Ghana" };
  const teamEntry = entries.find(entry => entry.teamId === teamId)!;
  const team = { id: teamId, name: teamEntry.teamName, cohortId, status: "active", members: [{ participantId, status: options.pendingMembership ? "pending" : "confirmed" }] };
  const standings = options.firstPageTeam ? entries.slice(0, 12).map(entry => entry.rank === 4 ? { ...entry, teamId, teamName: team.name } : entry) : entries;
  const requests: URL[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await context.addCookies([
    { name: "auth_token", value: "present", url: "http://localhost:63781" },
    { name: "auth_portal", value: "participant", url: "http://localhost:63781" },
  ]);
  await page.addInitScript((user) => {
    localStorage.setItem("auth_token", "leaderboard-test-token");
    localStorage.setItem("acmp-auth-store", JSON.stringify({ state: { user, token: "leaderboard-test-token", portal: "participant", isAuthenticated: true }, version: 0 }));
  }, user);
  await page.routeWebSocket(/socket\.io/, socket => socket.close());
  await page.route("**/*onesignal*", route => route.abort());
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const path = url.pathname.replace(/^\/api/, "");
    let data: unknown = [];
    if (path === "/auth/me" || path === "/participants/me") data = user;
    else if (path === `/cohorts/${cohortId}`) return route.fulfill({ status: 403, json: { message: "Forbidden" } });
    else if (path === `/teams/my/${participantId}`) data = team;
    else if (path === `/briefs/verticals/${cohortId}`) data = [{ id: "health", name: "Health" }, { id: "agriculture", name: "Agriculture" }];
    else if (path === `/leaderboard/team/${teamId}`) data = { rank: teamEntry.rank, totalTeams: standings.length };
    else if (path === "/leaderboard") {
      const limit = Number(url.searchParams.get("limit") || "20");
      const offset = Number(url.searchParams.get("offset") || 0);
      const country = url.searchParams.get("country");
      const verticalId = url.searchParams.get("verticalId");
      const ranked = standings.filter(entry => (!country || entry.country === country) && (!verticalId || entry.verticalId === verticalId));
      data = {
        entries: ranked.slice(offset, offset + limit).map((entry, index) => ({ ...entry, rank: offset + index + 1 })),
        meta: { cohortId, cohortName: "AI Challenge 2026", total: ranked.length, limit, offset, isPublic: !options.privateBoard, showScores: options.showScores !== false },
      };
    }
    await route.fulfill({ json: data });
  });
  await page.goto(routePath);
  return { requests, errors };
}

test("uses the enrolled cohort and keeps overall team rank visible through pagination and filtering", async ({ page, context }) => {
  const { requests, errors } = await setup(page, context);
  const overall = page.getByRole("region", { name: "Your team’s overall standing" });
  await expect(overall).toContainText("#21");
  await expect(overall).toContainText("of 23 teams");
  await expect(page.getByRole("table", { name: "Team rankings" }).getByText("Your team", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Next standings page" }).click();
  await expect(page.getByRole("row", { name: /Team Orbit Your team/ })).toBeVisible();
  await expect(page.getByText("21–23 of 23")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Team standings", exact: true })).toBeFocused();
  await page.getByRole("combobox", { name: "Country", exact: true }).click();
  await page.getByRole("option", { name: "Nigeria", exact: true }).click();
  await expect(page.getByRole("table", { name: "Team rankings" }).getByText("Your team", { exact: true })).toHaveCount(0);
  await expect(overall).toContainText("#21");
  await page.getByRole("combobox", { name: "Country", exact: true }).click();
  await page.getByRole("option", { name: "Kenya", exact: true }).click();
  await expect(page.getByRole("table", { name: "Team rankings" }).getByText("Care Studio", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Country", exact: true }).click();
  await page.getByRole("option", { name: "Senegal", exact: true }).click();
  await expect(page.getByText("No teams match these filters.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByRole("table", { name: "Team rankings" }).getByText("Civic Circuit", { exact: true })).toBeVisible();
  expect(requests.filter(url => url.pathname.endsWith("/leaderboard")).every(url => url.searchParams.get("cohortId") === cohortId)).toBe(true);
  expect(errors).toEqual([]);
});

test("private standings do not reveal rank or issue a team-rank request", async ({ page, context }) => {
  const { requests, errors } = await setup(page, context, { privateBoard: true });
  await expect(page.getByRole("heading", { name: "Standings haven’t been published" })).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Your team’s overall standing" })).toHaveCount(0);
  expect(requests.some(url => url.pathname.includes("/leaderboard/team/"))).toBe(false);
  expect(errors).toEqual([]);
});

test("ranks-only standings fit a phone and pending team membership is not highlighted", async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const { requests, errors } = await setup(page, context, { showScores: false, pendingMembership: true, firstPageTeam: true });
  const table = page.getByRole("table", { name: "Team rankings" });
  const team = table.getByRole("row").filter({ hasText: "Team Orbit" });
  await expect(team).toContainText("Agriculture · South Africa · 3 members");
  await expect(table.getByRole("columnheader", { name: "Score", exact: true })).toHaveCount(0);
  await expect(team.getByText("Your team", { exact: true })).toHaveCount(0);
  expect(await table.evaluate(element => element.parentElement!.scrollWidth <= element.parentElement!.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(requests.some(url => url.pathname.includes("/leaderboard/team/"))).toBe(false);
  expect(errors).toEqual([]);
});
