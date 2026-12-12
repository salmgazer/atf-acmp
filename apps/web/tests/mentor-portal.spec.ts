import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const team = {
  id: "mosaic-team", name: "Mosaic Clinic Team", status: "active",
  brief: { id: "clinic-brief", title: "Help patients find available clinic appointments", organization: { name: "Mosaic Health" } },
  members: [{ id: "one", role: "lead", participant: { firstName: "Nia", lastName: "Mensah", country: "Ghana", email: "nia@example.test", institution: "Mosaic University" } }],
};
const user = { id: "mentor-account", email: "amara@example.test", firstName: "Amara", lastName: "Okafor", role: "mentor", isActive: true, onboardingComplete: true };
const mentor = { ...user, id: "mentor-test", status: "active", company: "Mosaic Labs", title: "Engineering Lead", phone: "+234800000001", bio: "I support teams with product discovery and testing.", maxTeams: 3, expertise: ["Product discovery", "UX research"], assignments: [{ isActive: true }] };
const confirmed = { id: "confirmed-1", teamId: team.id, team, sessionNumber: 1, scheduledAt: "2030-06-03T11:00:00Z", durationMinutes: 45, question: "How should we test the first prototype?", status: "confirmed", googleMeetLink: "https://meet.google.com/test-link", actionItems: [] };
const requestOne = { ...confirmed, id: "requested-1", scheduledAt: "2030-06-07T11:00:00Z", sessionNumber: 2, status: "scheduled", question: "Review our pilot plan" };
const requestTwo = { ...confirmed, id: "requested-2", scheduledAt: "2030-06-10T11:00:00Z", sessionNumber: 3, status: "scheduled", question: "Review the rollout checklist" };
const channels = [
  { id: "general", name: "General discussion", type: "announcement" },
  { id: "mosaic-mentoring", teamId: team.id, name: "Mosaic mentoring", type: "mentor_team" },
].map((channel) => ({ channel: { ...channel, memberCount: 2 }, unreadCount: 0 }));

async function setup(page: Page, context: BrowserContext) {
  await context.addCookies([
    { name: "auth_token", value: "present", url: "http://localhost:63781" },
    { name: "auth_portal", value: "mentor", url: "http://localhost:63781" },
  ]);
  await page.addInitScript((account) => {
    localStorage.setItem("auth_token", "test-token");
    localStorage.setItem("acmp-auth-store", JSON.stringify({
      state: { user: account, token: "test-token", portal: "mentor", isAuthenticated: true }, version: 0,
    }));
  }, user);
  await page.routeWebSocket("**/socket.io/**", (socket) => socket.close());

  const writes: { path: string; method: string; body: any; authorization?: string; contentType?: string }[] = [];
  const bookings = [{ ...confirmed }, { ...requestOne }, { ...requestTwo }];
  const logged = [{ id: "session-logged", teamId: team.id, team, sessionDate: "2026-11-26", durationMinutes: 30, sessionType: "regular", topicsDiscussed: ["Project setup"], actionItems: [] }];
  let profile: typeof mentor & { profileImageUrl?: string } = { ...mentor };
  let slots = [{ id: "slot-old", dayOfWeek: 3, startTime: "09:00", endTime: "11:00", durationMinutes: 45, bufferMinutes: 15, isActive: true, slotCount: 2, timezone: "Africa/Lagos" }];
  let exceptions: { id: string; date: string; isUnavailable: boolean; reason?: string }[] = [];
  let unread = true;

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api/, "");
    const method = request.method();
    const contentType = request.headers()["content-type"];
    const body = contentType?.startsWith("multipart/") ? undefined : request.postDataJSON();
    if (method !== "GET" && method !== "OPTIONS") writes.push({ path, method, body, authorization: request.headers().authorization, contentType });
    let data: unknown = [];

    if (path === "/auth/me") data = user;
    else if (path === "/mentor-portal/me") {
      if (method === "PATCH") profile = { ...profile, ...body };
      data = profile;
    } else if (path === "/mentor-portal/me/profile-picture") {
      profile = { ...profile, profileImageUrl: "/logos/image_only/Brand-Mark_Red.png" };
      data = profile;
    } else if (path === "/mentor-portal/my/teams") data = [team];
    else if (path === "/mentor-portal/my/sessions") {
      if (method === "POST") logged.unshift({ id: "session-new", team, ...body });
      data = method === "POST" ? logged[0] : logged;
    } else if (path === "/mentor-portal/sessions") data = bookings;
    else if (/^\/mentor-portal\/sessions\/[^/]+\/(confirm|decline)$/.test(path)) {
      const booking = bookings.find((item) => item.id === path.split("/")[3]);
      if (booking) booking.status = path.endsWith("/confirm") ? "confirmed" : "declined";
      data = booking;
    } else if (path === "/mentor/availability") data = { slots, totalWeeklySlots: slots.length * 2, defaultTimezone: "Africa/Lagos" };
    else if (path === "/mentor/availability/slots") {
      slots.push({ ...body, id: "slot-new", isActive: true, slotCount: 2 });
      data = slots.at(-1);
    } else if (path.startsWith("/mentor/availability/slots/")) {
      const slotId = path.split("/").at(-1);
      if (method === "DELETE") slots = slots.filter((slot) => slot.id !== slotId);
      if (method === "PUT") slots = slots.map((slot) => slot.id === slotId ? { ...slot, ...body } : slot);
      data = slots.find((slot) => slot.id === slotId) ?? {};
    } else if (path === "/mentor/availability/exceptions/range") {
      exceptions.push({ id: "off-1", date: body.startDate, isUnavailable: true, reason: body.reason }, { id: "off-2", date: body.endDate, isUnavailable: true, reason: body.reason });
      data = exceptions;
    } else if (path === "/mentor/availability/exceptions") data = exceptions;
    else if (path.startsWith("/mentor/availability/exceptions/")) {
      exceptions = exceptions.filter((day) => day.id !== path.split("/").at(-1));
      data = {};
    } else if (path === "/chat/channels/my") data = channels;
    else if (path === "/chat/channels/unread-count") data = { count: 0 };
    else if (path.endsWith("/messages")) data = { messages: [], hasMore: false };
    else if (path.startsWith("/chat/channels/") && !path.endsWith("/members")) data = channels.find(({ channel }) => channel.id === path.split("/").at(-1))?.channel ?? {};
    else if (path === "/notifications/count") data = { unread: unread ? 1 : 0, total: 1 };
    else if (path === "/notifications/read-all" || path === "/notifications/notice/read") { unread = false; data = { count: 1 }; }
    else if (path === "/notifications/my") {
      const note = { id: "notice", title: "Mentoring question from Mosaic", body: "The team sent you a message.", type: "chat_message", isRead: !unread, actionUrl: "/mentor/chat?channel=mosaic-mentoring", createdAt: "2026-12-02T11:00:00Z" };
      data = { data: url.searchParams.get("unreadOnly") === "true" && !unread ? [] : [note], unreadCount: unread ? 1 : 0, totalPages: 1, page: 1 };
    }
    await route.fulfill({ json: data ?? {} });
  });
  return { writes };
}

test("the dashboard surfaces real requests and the team's mobile Chat link opens its conversation", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page, context);
  await page.goto("/mentor/dashboard");
  await expect(page.getByRole("heading", { name: "Welcome back, Amara" })).toBeVisible();
  await expect(page.getByRole("link", { name: "2 booking requests need a response" })).toBeVisible();
  await page.getByRole("region", { name: "Your teams" }).getByRole("link", { name: /Mosaic Clinic Team/ }).click();
  await expect(page.getByRole("heading", { name: team.name })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Chat", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Mosaic mentoring" })).toBeVisible();
  const composer = page.getByPlaceholder("Message Mosaic mentoring");
  await composer.fill("Draft for the team");
  const browse = page.getByRole("button", { name: "Browse channels" });
  await browse.click();
  const drawer = page.getByRole("dialog", { name: "Chat channels" });
  await drawer.getByRole("button", { name: "General discussion" }).click();
  await expect(page.getByPlaceholder("Message General discussion")).toHaveValue("");
  await browse.click();
  await drawer.getByRole("button", { name: "Mosaic mentoring" }).click();
  await expect(composer).toHaveValue("Draft for the team");
  expect(await page.locator("main").evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
});

test("mentors accept and decline booking requests and see the outcomes in their calendar", async ({ page, context }) => {
  const { writes } = await setup(page, context);
  await page.goto("/mentor/calendar");
  const requests = page.getByRole("region", { name: /Booking requests/ });
  const pilot = requests.getByRole("listitem").filter({ hasText: requestOne.question });
  await pilot.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Booking requests (1)" })).toBeVisible();
  await requests.getByRole("button", { name: "Decline", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Decline Session Request" });
  await dialog.getByLabel("Reason (optional)").fill("I have a conflicting booking.");
  await dialog.getByRole("button", { name: "Decline Session" }).click();
  await expect(requests).toHaveCount(0);
  await page.getByText("Past and closed bookings (1)").click();
  await expect(page.getByText("Declined", { exact: true })).toBeVisible();
  expect(writes).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: "/mentor-portal/sessions/requested-1/confirm", method: "PUT" }),
    expect.objectContaining({ path: "/mentor-portal/sessions/requested-2/decline", method: "PUT", body: { reason: "I have a conflicting booking." } }),
  ]));
});

test("mentors add and edit a weekly slot in its time zone and remove a date range", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { writes } = await setup(page, context);
  await page.goto("/mentor/availability");
  const weekly = page.getByRole("region", { name: "Weekly Schedule" });
  await weekly.getByRole("button", { name: "Add Slot" }).click();
  let dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Time zone")).toHaveValue("Africa/Lagos");
  await dialog.getByLabel("Time zone").fill("Africa/Accra");
  await dialog.getByRole("button", { name: "Save slot" }).click();
  await expect(weekly.getByText(/Africa\/Accra/)).toBeVisible();
  await weekly.getByRole("button", { name: /Edit Monday/ }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Buffer between sessions").selectOption("0");
  await dialog.getByRole("button", { name: "Save slot" }).click();
  await page.getByRole("button", { name: "Date Range" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Start date").fill("2030-06-15");
  await dialog.getByLabel("End date").fill("2030-06-16");
  await dialog.getByRole("button", { name: "Save time off" }).click();
  await page.getByRole("button", { name: /Remove exception for Jun 15, 2030/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("No time off scheduled.")).toBeVisible();
  expect(writes.find(({ method }) => method === "PUT")?.body).toEqual({ dayOfWeek: 1, startTime: "09:00", endTime: "12:00", durationMinutes: 45, bufferMinutes: 0, timezone: "Africa/Accra" });
  expect(writes.filter(({ method }) => method === "DELETE").map(({ path }) => path)).toEqual(["/mentor/availability/exceptions/off-1", "/mentor/availability/exceptions/off-2"]);
});

test("a logged session appears in the team's history with the notes just entered", async ({ page, context }) => {
  const { writes } = await setup(page, context);
  await page.goto(`/mentor/teams/${team.id}`);
  await page.getByRole("button", { name: "Log Session", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Log Mentoring Session" });
  await dialog.getByLabel("Session Notes").fill("The team chose a prototype to test.");
  await dialog.getByLabel("Topics Discussed").fill("Prototype review");
  await dialog.getByRole("button", { name: "Log Session", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Logged Sessions (2)" })).toBeVisible();
  await expect(page.getByText("Prototype review", { exact: true })).toBeVisible();
  expect(writes.find(({ path, method }) => path === "/mentor-portal/my/sessions" && method === "POST")?.body).toMatchObject({
    teamId: team.id, notes: "The team chose a prototype to test.", topicsDiscussed: ["Prototype review"],
  });
});

test("the mentor profile discards cancelled edits and authenticates picture uploads", async ({ page, context }) => {
  const { writes } = await setup(page, context);
  await page.goto("/mentor/profile");
  await page.getByRole("button", { name: "Edit profile" }).click();
  await page.getByLabel("Bio").fill("Unsaved changes");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Edit profile" }).click();
  await expect(page.getByLabel("Bio")).toHaveValue(mentor.bio);
  await page.getByLabel("Bio").fill("My updated mentoring bio.");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("My updated mentoring bio.")).toBeVisible();
  const fileChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Change profile picture" }).click();
  await (await fileChooser).setFiles({ name: "test.png", mimeType: "image/png", buffer: Buffer.from([137, 80, 78, 71]) });
  await expect(page.getByText("Profile picture updated", { exact: true })).toBeVisible();
  expect(writes.find(({ method }) => method === "PATCH")?.body.bio).toBe("My updated mentoring bio.");
  expect(writes.find(({ path }) => path.endsWith("/profile-picture"))).toMatchObject({ authorization: "Bearer test-token", contentType: expect.stringMatching(/^multipart\/form-data; boundary=/) });
});

test("mentor notifications acknowledge the item and open its linked channel", async ({ page, context }) => {
  const { writes } = await setup(page, context);
  await page.goto("/mentor/notifications");
  await page.getByRole("button", { name: "Unread", exact: true }).click();
  await page.getByRole("link", { name: /Mentoring question from Mosaic/ }).click();
  await expect(page.getByRole("heading", { name: "Mosaic mentoring" })).toBeVisible();
  await expect.poll(() => writes.find(({ path }) => path === "/notifications/notice/read")?.method).toBe("PATCH");
});
