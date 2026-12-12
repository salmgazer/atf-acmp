import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const participantId = "library-participant";
const date = "2026-12-10T14:00:00Z";
const journals = [
  { id: "journal-three", weekNumber: 3, title: "Testing the first prototype", content: "We ran the first round of usability tests with clinic staff. The biggest change is a shorter intake form for reception teams.", highlights: ["Completed four interviews"], challenges: ["Unreliable connectivity"], nextWeekGoals: ["Test offline mode"] },
  { id: "journal-two", weekNumber: 2, title: "From interviews to a prototype", content: "We mapped the existing check-in process and built a basic prototype to try with staff." },
  { id: "journal-one", weekNumber: 1, title: "Understanding clinic workflows", content: "This week we spoke with staff at three clinics and identified delays at the reception desk." },
].map(entry => ({
  status: "published", canEdit: entry.weekNumber === 3, hoursRemainingToEdit: 12,
  wordCount: entry.content.split(" ").length, createdAt: date, author: { firstName: "Amara", lastName: "Mensah" },
  ...entry,
}));
const resources = [
  { id: "guide", title: "Build Challenge participant guide", type: "document", description: "An overview of the stages, eligibility, and submission requirements.", fileSize: 1200000, tags: ["Getting started"], isFeatured: true },
  { id: "proposal", title: "Proposal planning template", type: "template", description: "Outline your problem, evidence, and the first version of your solution.", fileSize: 50000, tags: ["Proposal"], isFeatured: true },
  { id: "demo", title: "How to record your MVP demo", type: "video", description: "A walkthrough of recording a concise demo for the final submission.", tags: ["Build"] },
  { id: "research", title: "User interview checklist", type: "document", description: "Practical questions for interviewing and testing with intended users.", tags: ["Research"] },
].map(resource => ({ ...resource, accessUrl: "/sample-resource.pdf" }));
const announcement = { id: "announcement-one", title: "Proposal review is underway", content: "Check Submissions for your team’s decision. Teams asked to make changes can review their feedback there.", isPinned: true, isRead: false, publishedAt: date };

async function setup(page: Page, context: BrowserContext, options: { failEdit?: boolean } = {}) {
  const user = { id: participantId, role: "participant", cohortId: "library-cohort", participantId: "DEMO-014", firstName: "Amara", lastName: "Mensah", email: "amara@example.test", onboardingComplete: true, builderConfirm: true, mustChangePassword: false, status: "assigned", country: "Ghana" };
  const writes: Array<{ path: string; body: unknown }> = [];
  const errors: string[] = [];
  let announcements = [
    announcement,
    { ...announcement, id: "announcement-two", title: "Preparing for team warmup", content: "The team warmup opens after the proposal and learning requirements are met.", isPinned: false, isRead: true },
    { ...announcement, id: "announcement-three", title: "New templates in Resources", content: "The participant guide and proposal planning template are available in the Resource Library.", isPinned: false, isRead: true },
  ];
  let notifications = [
    { id: "note-one", isRead: false, createdAt: date, type: "announcement", title: announcement.title, body: "An official update from ATF.", actionUrl: "/participant/announcements?id=announcement-one" },
    { id: "note-two", isRead: true, createdAt: date, type: "brief_selected", title: "Your team has a brief", body: "Visit Briefs to read the details." },
  ];
  page.on("pageerror", error => errors.push(error.message));
  await context.addCookies([
    { name: "auth_token", value: "present", url: "http://localhost:63781" },
    { name: "auth_portal", value: "participant", url: "http://localhost:63781" },
  ]);
  await page.addInitScript(user => {
    localStorage.setItem("auth_token", "library-test-token");
    localStorage.setItem("acmp-auth-store", JSON.stringify({ state: { user, token: "library-test-token", portal: "participant", isAuthenticated: true }, version: 0 }));
  }, user);
  await page.routeWebSocket(/socket\.io/, socket => socket.close());
  await context.route("**/*onesignal*", route => route.abort());
  await context.route("**/sample-resource.pdf", route => route.fulfill({ contentType: "text/html", body: "<p>Sample guide</p>" }));
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api/, "");
    const method = route.request().method();
    if (method !== "GET") writes.push({ path, body: route.request().postDataJSON() });
    let data: unknown = [];
    if (path === "/auth/me" || path === "/participants/me") data = user;
    if (path === "/journals/my") data = journals;
    if (path === "/journals/journal-three" && options.failEdit) {
      return route.fulfill({ status: 404, json: { message: "Entry not found" } });
    }
    if (path.startsWith("/journals/") && path !== "/journals/my") data = journals.find(entry => path.endsWith(entry.id));
    if (path === "/journals" && method === "POST") data = { ...journals[0], ...route.request().postDataJSON(), id: "journal-new" };
    if (path === "/resources") {
      const search = url.searchParams.get("search")?.toLowerCase();
      const results = resources.filter(resource => !search || resource.title.toLowerCase().includes(search));
      data = { resources: results, total: results.length, page: 1, limit: 20 };
    }
    if (path === "/resources/tags") data = ["Getting started", "Proposal", "Build"];
    if (path === "/certificates/my") data = [
      { id: "certificate-one", certificateId: "ATF-BUILD-014", participantName: "Amara Mensah", teamName: "Team Orbit", cohortName: "AI Challenge 2026", tier: "completion", generatedAt: date, verificationUrl: "https://example.test/verify" },
    ];
    if (path === "/certificates/my/ATF-BUILD-014/download") {
      return route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4" });
    }
    if (path === "/announcements/participant") data = { data: announcements, meta: { total: 3 } };
    if (path === "/announcements/announcement-one") data = announcements[0];
    if (path === "/announcements/announcement-one/read") announcements = announcements.map(item => item.id === announcement.id ? { ...item, isRead: true } : item);
    if (path === "/notifications/read-all") notifications = notifications.map(note => ({ ...note, isRead: true }));
    if (path === "/notifications/my") {
      const visible = url.searchParams.get("unreadOnly") === "true" ? notifications.filter(note => !note.isRead) : notifications;
      data = { data: visible, page: 1, totalPages: 1, unreadCount: notifications.filter(note => !note.isRead).length };
    }
    if (path === "/notifications/count") data = { unread: notifications.filter(note => !note.isRead).length, total: notifications.length };
    if (path.startsWith("/teams/my/")) data = null;
    await route.fulfill({ json: data ?? null });
  });
  return { writes, errors };
}

test("the journal edit route shows recovery for a missing entry instead of creating a new one", async ({ page, context }) => {
  const state = await setup(page, context, { failEdit: true });
  await page.goto("/participant/journals/journal-three/edit");
  await expect(page.getByRole("heading", { name: "Could not open this entry" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish Entry", exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Back to journals", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Progress Journal" })).toBeVisible();
  expect(state.writes).toEqual([]);
  expect(state.errors).toEqual([]);
});

test("a new journal starts at the next week and sends a numeric week when published on a phone", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await setup(page, context);
  await page.goto("/participant/journals");
  await page.getByRole("link", { name: "New entry", exact: true }).click();
  await expect(page.getByLabel("Week Number")).toHaveValue("4");
  await page.getByLabel("Weekly Summary").fill("We tested the revised check-in form with reception staff.");
  await page.getByRole("button", { name: "Publish Entry", exact: true }).click();
  await expect(page).toHaveURL(/\/participant\/journals$/);
  expect(state.writes).toContainEqual(expect.objectContaining({ path: "/journals", body: expect.objectContaining({ weekNumber: 4 }) }));
  expect(state.errors).toEqual([]);
});

test("resource search stays usable and links open independently of download tracking", async ({ page, context }) => {
  const state = await setup(page, context);
  await page.goto("/participant/resources");
  const search = page.getByRole("searchbox", { name: "Search resources" });
  await search.pressSequentially("participant");
  await expect(page.getByRole("heading", { name: "Build Challenge participant guide" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Proposal planning template" })).toHaveCount(0);
  await expect(search).toBeFocused();
  const [resourcePage] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: "Download", exact: true }).click()]);
  await expect(resourcePage.getByText("Sample guide")).toBeVisible();
  await expect.poll(() => state.writes.some(write => write.path === "/resources/guide/download")).toBe(true);
  expect(state.errors).toEqual([]);
});

test("a Build Challenge certificate downloads as a PDF", async ({ page, context }) => {
  const state = await setup(page, context);
  await page.goto("/participant/certificates");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download PDF" }).click()]);
  expect(download.suggestedFilename()).toBe("ATF-BUILD-014.pdf");
  expect(state.errors).toEqual([]);
});

test("unread notifications can be cleared and help search links to the right portal page", async ({ page, context }) => {
  const state = await setup(page, context);
  await page.goto("/participant/notifications");
  await page.getByRole("button", { name: "Unread", exact: true }).click();
  await expect(page.getByText("Your team has a brief", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Mark all read", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No unread notifications" })).toBeVisible();
  await page.goto("/participant/help");
  await page.getByRole("searchbox", { name: "Search help topics" }).fill("deadline");
  await page.getByRole("button", { name: "Where are my team’s deadlines?" }).click();
  await expect(page.getByRole("link", { name: "View stages" })).toHaveAttribute("href", "/participant/submissions");
  expect(state.errors).toEqual([]);
});

test("forum search keeps focus while the results load", async ({ page, context }) => {
  const state = await setup(page, context);
  const emptyThreads = { data: [], page: 1, total: 0, totalPages: 1 };
  await page.route("**/api/forum/categories/cohort-discussion", route =>
    route.fulfill({ json: { id: "cohort-discussion", name: "Cohort discussion", isLocked: false } }),
  );
  let releaseResults!: () => void;
  const resultsReady = new Promise<void>(resolve => { releaseResults = resolve; });
  await page.route("**/api/forum/categories/cohort-discussion/threads?*", async route => {
    if (new URL(route.request().url()).searchParams.has("search")) await resultsReady;
    await route.fulfill({ json: emptyThreads });
  });

  await page.goto("/participant/forum/category/cohort-discussion");
  await expect(page.getByText("No threads yet")).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search threads" });
  try {
    await search.fill("deployment");
    await expect(page.getByText("Loading threads…")).toBeVisible();
    await expect(search).toBeFocused();
  } finally {
    releaseResults();
  }
  await expect(page.getByText("No threads match your search")).toBeVisible();
  await expect(search).toHaveValue("deployment");
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.getByText("No threads yet")).toBeVisible();
  expect(state.errors).toEqual([]);
});
