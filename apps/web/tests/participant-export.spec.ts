import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

const cohortId = "f402a196-cc8a-4aa8-8b14-c42637af4a72";
type Scenario = "complete" | "duplicate" | "incomplete" | "changed";
async function setup(page: Page, context: BrowserContext, scenario: Scenario = "complete") {
  const user = { id: "export-staff", role: "program_manager", email: "staff@example.test", firstName: "Staff" };
  const cohort = { id: cohortId, name: "Export cohort", status: "active", groups: [] };
  const people = Array.from({ length: 3189 }, (_, i) => ({ id: "participant-" + i, participantId: "EXPORT-" + String(i).padStart(4, "0"), email: `export${i}@example.test`, firstName: "Export", lastName: "Learner " + i, country: "Ghana", group: null, cohortId, status: "imported", mustChangePassword: true, onboardingComplete: false, createdAt: "2026-12-01T12:00:00.000Z", skills: [], interests: [] }));
  await context.addCookies([{ name: "auth_token", value: "present", url: "http://localhost:63781" }, { name: "auth_portal", value: "staff", url: "http://localhost:63781" }]);
  await page.addInitScript(({ user, cohortId }) => {
    localStorage.setItem("auth_token", "export-test-access");
    localStorage.setItem("acmp-auth-store", JSON.stringify({ state: { user, token: "export-test-access", portal: "staff", isAuthenticated: true }, version: 0 }));
    localStorage.setItem("acmp-staff-cohort-store", JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, cohortId });
  const exportRequests: URLSearchParams[] = [];
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url()), path = url.pathname.replace(/^\/api/, "");
    let data: unknown = [];
    if (path === "/auth/me") data = user;
    else if (path === "/cohorts") data = { data: [cohort], total: 1 };
    else if (path === "/participants/statistics") data = { total: people.length, imported: people.length, byCountry: { Ghana: people.length } };
    else if (path === "/participants") {
      const limit = Number(url.searchParams.get("limit") || 20), pageNumber = Number(url.searchParams.get("page") || 1);
      let rows = people.slice((pageNumber - 1) * limit, pageNumber * limit), total = people.length;
      if (limit === 500) {
        exportRequests.push(url.searchParams);
        if (scenario === "duplicate" && pageNumber === 2) rows = [people[0], ...rows.slice(1)];
        if (scenario === "incomplete" && pageNumber === 7) rows = [];
        if (scenario === "changed" && pageNumber === 2) total++;
      }
      data = { data: rows, total, page: pageNumber, limit, totalPages: Math.ceil(total / limit) };
    } else if (path.endsWith("/unread-count")) data = { count: 0 };
    await route.fulfill({ json: data });
  });
  await page.goto("/staff/participants");
  await expect(page.getByRole("heading", { name: "Participants", exact: true })).toBeVisible();
  return { people, exportRequests, errors };
}

test("downloads all 3189 participant rows exactly once across seven pages with current filters", async ({ page, context }) => {
  const { people, exportRequests, errors } = await setup(page, context);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByRole("button", { name: "Inactive", exact: true }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV", exact: true }).click();
  const download = await downloading;
  const csv = await readFile((await download.path())!, "utf8");
  const lines = csv.trimEnd().split(/\r?\n/);
  expect(lines).toHaveLength(people.length + 1);
  expect(lines[0]).toContain("Participant ID,Email,First Name,Last Name");
  const participantIds = lines.slice(1).map(line => line.split(",")[0]);
  expect(participantIds).toEqual(people.map(person => person.participantId));
  expect(new Set(participantIds).size).toBe(people.length);
  expect(exportRequests.map(params => params.get("page"))).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
  expect(exportRequests.every(params => params.get("cohortId") === cohortId && params.get("status") === "imported")).toBe(true);
  await expect(page.getByText("Exported 3189 participants", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

for (const [scenario, message] of [
  ["duplicate", "The export returned repeated participants. Please retry or contact support."],
  ["incomplete", "The participant export was incomplete. Please retry."],
  ["changed", "Participants changed during the export. Please retry."],
] as const) test(`refuses a ${scenario} export instead of downloading a misleading CSV`, async ({ page, context }) => {
  const { errors } = await setup(page, context, scenario);
  const downloads: string[] = []; page.on("download", download => downloads.push(download.suggestedFilename()));
  await page.getByRole("button", { name: "Export CSV", exact: true }).click();
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export CSV", exact: true })).toBeEnabled();
  expect(downloads).toEqual([]);
  expect(errors).toEqual([]);
});
