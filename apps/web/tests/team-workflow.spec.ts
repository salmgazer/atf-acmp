import { test, expect, Page, BrowserContext } from "@playwright/test";
import { WARMUP_REVIEW_CHECKS } from "@acmp/shared";
const cohortId = "workflow-cohort", teamId = "workflow-team", participantId = "workflow-lead", briefId = "workflow-brief", submissionId = "workflow-proposal";
const date = "2040-02-01T23:59:00.000Z";
const briefAnswers = { hasOrganization: "No", setting: "Community clinics", sector: "Healthcare", country: "Ghana", city: "Accra", title: "Missed clinic appointments", problemStatement: "Patients miss appointments in community clinics.", description: "Patients cannot easily track their appointments.", affected: "About 100 people, based on clinic records.", cost: "Lost time and delayed care.", workarounds: "Paper cards are often misplaced.", urgency: "The clinic serves more patients now.", expectedOutcomes: "Fewer missed appointments.", improvement: "More patients attend on time.", dataDescription: "Two years of clinic appointment records.", contactName: "External Contact", contactRole: "Clinic manager", contactEmail: "contact@example.test", contactPhone: "+233123456789", contactConnection: "Manages appointments.", contactSupport: "Yes", contactConsent: true, discovery: "Research", discoveryDetails: "We interviewed clinic users.", consultationCount: 3, findings: "Appointment cards are often lost.", q1: "judgement", q2: "good_records", q3: "hard", q4: "yes", q5: "clear", q6: "very_often", contactReviewed: "Yes", q7: "meaningful", q8: "local", sensitivities: ["Health information"], conflict: "No", original: true, acceptReview: true, shareWithTeams: false };
const proposalAnswers = { projectName: "Clinic reminders", summary: "Help patients keep their appointments.", learning: "Patients need reminders.", solution: "A reminder service.", aiApproach: "Classify incoming requests.", whyAi: "Understand varied messages.", technology: "TypeScript and PostgreSQL.", dataPermission: "Clinic data with permission.", llmPlatform: "To be agreed with ATF", creditsPlan: "Small prototype tests.", demoScope: "Working reminders.", milestones: [1, 2, 3].map(i => ({ milestone: `Milestone ${i}`, date: `2040-01-0${i}` })), testing: "Test with clinic volunteers.", risks: "Data delays; start with synthetic data.", responsibleAi: "Keep a human reviewer.", directBeneficiaries: "Clinic patients.", indirectBeneficiaries: "Families.", indicators: [1, 2].map(i => ({ indicator: `Metric ${i}`, measurement: "Survey", target: "20" })), impactType: "Social impact", impactExplanation: "Improved access to care.", afterChallenge: "Pilot with another clinic.", skills: "Research and engineering.", mentorSupport: ["Technical or AI"], mentorSupportDetails: "Review the architecture.", weeklyHours: 6, original: true, aiWriting: "No", acceptRules: true, shareWithContact: true, surveyConsent: true };

async function setup(page: Page, context: BrowserContext, options: { staff?: boolean; viewer?: boolean; passed?: boolean; own?: boolean; choosing?: boolean; noTeam?: boolean; failProgress?: boolean; warmup?: boolean; missingExercise?: boolean; rolling?: boolean; formationClosed?: boolean; suitabilityWarning?: boolean } = {}) {
  const portal = options.staff ? "staff" : "participant";
  const user = { id: participantId, role: options.staff ? options.viewer ? "viewer" : "program_manager" : "participant", firstName: "Synthetic", lastName: "Lead", email: "synthetic@example.test", participantId: "SYNTHETIC-ID", participant: { id: participantId, cohortId }, cohortId, status: "assigned", onboardingComplete: true, mustChangePassword: false, country: "Ghana", skills: [], interests: [] };
  const team = { id: teamId, name: "Synthetic team", cohortId, briefId: options.choosing ? null : briefId, briefPreference: options.own ? "own" : "partner", githubRepoUrl: "https://github.com/example/project" };
  const stages: any[] = ["team", "problem", "proposal", "warmup", "evaluation", "build"].map((key, index) => ({ id: `workflow-stage-${key}`, cohortId, workflowKey: key, number: index + 1, name: ["Form a team", "Choose a problem", "Submit a proposal", "Team warmup", "Pass evaluation", "Build and submit"][index], deadline: date, type: "mixed", requirements: key === "warmup" && !options.missingExercise ? { exerciseUrl: "https://atf.example.test/warmup" } : {}, isActive: true, isOpen: true, allowLateSubmissions: false, stats: { total: 0 } }));
  const completedCount = options.noTeam ? 0 : options.passed ? 5 : options.warmup ? 3 : options.choosing ? 1 : 2;
  const progress: any = { mentorAccess: { unlocked: !!options.passed, reason: "Submit and obtain ATF approval for your proposal before accessing mentors." }, team: options.noTeam ? null : { ...team, briefTitle: options.choosing ? undefined : "Community clinic problem" }, canEdit: true, canSubmitOwnBrief: true, learningComplete: true, ownBrief: options.own ? { id: briefId, status: "draft" } : null, proposal: { id: submissionId, status: options.passed ? "approved" : "draft" }, steps: stages.map((stage, index) => ({ key: stage.workflowKey, number: stage.number, name: stage.name, stageId: stage.id, deadline: date, completed: index < completedCount, status: index < completedCount ? "completed" : index === completedCount ? "available" : "locked" })) };
  const cohort: any = { id: cohortId, name: "Synthetic cohort", status: "active", stageTimingMode: options.rolling ? "rolling" : "fixed", formationOpen: !options.formationClosed, deadlines: {}, countries: ["Ghana"] };
  if (options.rolling) {
    progress.timingMode = "rolling"; progress.formationOpen = !options.formationClosed;
    for (const [index, step] of progress.steps.entries()) {
      const started = index <= completedCount && !options.noTeam;
      const due = started && !["team", "evaluation"].includes(step.key) ? new Date(Date.now() + 7 * 86400000).toISOString() : null;
      const timing = { mode: "rolling", startedAt: started ? new Date().toISOString() : null, dueAt: due, completedAt: step.completed ? new Date().toISOString() : null, allowedDays: ["team", "evaluation"].includes(step.key) ? null : 7, previousStageId: index ? stages[index - 1].id : null, previousStageName: index ? stages[index - 1].name : null, unlocked: index <= completedCount && !(options.noTeam && options.formationClosed) };
      Object.assign(step, { timing, deadline: due, startDate: timing.startedAt });
      Object.assign(stages[index], { teamTiming: timing, deadline: due, previousStageId: timing.previousStageId, allowedDays: timing.allowedDays });
    }
  }
  let own = { id: briefId, status: "draft", answers: briefAnswers, fileUrls: [] as any[] }, submission: any = { id: submissionId, teamId, stageId: stages[2].id, stage: stages[2], team, status: options.staff ? "pending_approval" : "draft", content: options.warmup ? { deploymentUrl: "", repositoryUrl: "" } : proposalAnswers, fileUrls: [] };
  const writes: Array<{ path: string; body: any }> = [];
  let staffBriefAnswers = briefAnswers;
  await context.addCookies([{ name: "auth_token", value: "present", url: "http://localhost:63781" }, { name: "auth_portal", value: portal, url: "http://localhost:63781" }]);
  await page.addInitScript(({ user, portal, cohortId }) => { localStorage.setItem("auth_token", "test-token"); localStorage.setItem("acmp-auth-store", JSON.stringify({ state: { user, token: "test-token", portal, isAuthenticated: true }, version: 0 })); localStorage.setItem("acmp-staff-cohort-store", JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 })); }, { user, portal, cohortId });
  await page.routeWebSocket(/socket\.io/, socket => socket.close()); await page.route("**/*onesignal*", route => route.abort());
  await page.route("**/api/**", async route => {
    const request = route.request(), path = new URL(request.url()).pathname, method = request.method(); let data: unknown = [];
    if (method !== "GET") writes.push({ path, body: request.headers()["content-type"]?.includes("application/json") ? request.postDataJSON() : "upload" });
    if (path.endsWith("/auth/me") || path.endsWith("/participants/me")) data = user;
    else if (path.endsWith("/team-workflow")) {
      if (options.failProgress) { await route.fulfill({ status: 503, json: { message: "Progress unavailable" } }); return; }
      data = progress;
    } else if (path.endsWith("/team-workflow/brief")) {
      if (method === "POST") { const body = request.postDataJSON(); own = { ...own, answers: body.answers, fileUrls: body.fileUrls, status: body.submit ? "submitted" : "draft" }; }
      data = own;
    } else if (path.endsWith(`/admin/team-workflow/briefs/${briefId}/review`)) data = { id: briefId, status: request.postDataJSON().action };
    else if (path.endsWith(`/admin/team-workflow/briefs/${briefId}/contact-email`)) {
      const { email } = request.postDataJSON();
      staffBriefAnswers = { ...staffBriefAnswers, contactEmail: email };
      data = { contactEmail: email };
    } else if (path.endsWith(`/admin/team-workflow/briefs/${briefId}`)) data = {
      answers: staffBriefAnswers,
      fileUrls: [],
      minimumConsultations: 3,
      suitabilityRevision: date,
      suitabilityWarnings: options.suitabilityWarning ? ["Confirm what AI would do that simpler automation cannot."] : [],
    };
    else if (path.includes("/admin/submissions/")) {
      if (path.endsWith("/evaluate")) submission = { ...submission, status: "evaluated", evaluatedAt: "2026-11-18T12:00:00Z", feedback: { proposalScores: request.postDataJSON().criterionScores } };
      else if (path.endsWith("/approve")) submission = { ...submission, status: "approved" };
      data = submission;
    } else if (path.includes(`/submissions/my/stage/`)) data = path.endsWith("build") && submission.stageId !== "workflow-stage-build" ? null : submission;
    else if (path.endsWith("/submissions/draft") || path.endsWith("/submissions/submit")) { const body = request.postDataJSON(); data = submission = { ...submission, ...body, status: path.endsWith("/submit") ? options.warmup ? "submitted" : "pending_approval" : "draft", ...(options.warmup ? { feedback: null } : {}) }; }
    else if (path.endsWith("/submissions/upload-video")) data = { url: "https://storage.example.test/demo.mp4" };
    else if (path.endsWith("/submissions/upload-document")) data = { name: "Slides.pptx", url: "https://storage.example.test/slides.pptx", type: "application/vnd.openxmlformats-officedocument.presentationml.presentation", size: 100 };
    else if (path.includes("/admin/stages/") && method === "PATCH") data = { ...stages.find(stage => path.endsWith(stage.id)), ...request.postDataJSON() };
    else if (path.endsWith("/stages") || path.endsWith("/stats")) data = stages;
    else if (path.includes("/stages/")) data = stages.find(stage => path.endsWith(stage.id));
    else if (path.endsWith(`/briefs/${briefId}`)) data = { id: briefId, source: "team", cohortId, title: "Community clinic problem", description: "A clinic problem", status: "submitted", fitScore: 100, impactScore: 4, createdAt: "2026-11-18T12:00:00Z", imageUrls: [], tags: [], maxTeams: 25, teamsCount: 0 };
    else if (path.endsWith("/cohorts")) data = { data: [{ id: cohortId, name: "Synthetic cohort" }], total: 1 };
    else if (path.endsWith(`/cohorts/${cohortId}`)) data = cohort;
    else if (path.endsWith(`/cohorts/${cohortId}/timing`)) { Object.assign(cohort, { stageTimingMode: request.postDataJSON().timingMode, formationOpen: request.postDataJSON().formationOpen }); data = cohort; }
    else if (path.endsWith(`/teams/my/${participantId}`)) data = options.noTeam ? null : team;
    else if (path.endsWith("/teams")) data = { data: [], total: 0, page: 1, limit: 10, totalPages: 0 };
    else if (path.endsWith("/unread-count")) data = { count: 0 };
    await route.fulfill({ json: data });
  });
  return { writes, progress, stages, cohort, setSubmission: (changes: Record<string, unknown>) => { submission = { ...submission, ...changes }; } };
}

test("six steps use completion events, with no evaluation-stage participant submission", async ({ page, context }) => {
  const state = await setup(page, context); await page.goto("/participant/submissions");
  await expect(page.getByRole("heading", { name: "Submissions", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^[1-6]\. / })).toHaveCount(6);
  await expect(page.getByRole("link", { name: "Open proposal", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open final submission" })).toHaveCount(0);
  const review = page.locator("section").filter({ has: page.getByRole("heading", { name: "5. Pass evaluation" }) });
  await expect(review).toContainText("No separate form is required"); await expect(review.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Browse mentors and book your first call" })).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test("the participant roadmap opens warmup and evaluation during proposal review", async ({ page, context }) => {
  const state = await setup(page, context);
  state.progress.automaticProposalReview = true;
  state.progress.learningComplete = false;
  state.progress.proposal.status = "pending_approval";
  state.progress.steps[2].status = "awaiting_review";
  state.progress.steps[3].status = "available";
  state.progress.steps[4].status = "awaiting_review";
  await page.goto("/participant/dashboard");
  const current = page.getByRole("region", { name: "Submit a proposal", exact: true });
  await expect(current).toContainText("Awaiting approval");
  await expect(current.getByRole("link", { name: "View proposal" })).toHaveAttribute("href", "/participant/submissions/workflow-stage-proposal");
  await expect(current.getByRole("timer")).toHaveCount(0);
  const roadmap = page.getByRole("region", { name: "Programme roadmap" });
  const proposal = roadmap.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Submit a proposal", exact: true }) });
  const warmup = roadmap.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Team warmup", exact: true }) });
  await expect(proposal).toHaveAttribute("data-state", "current");
  await expect(proposal).toContainText("Awaiting approval");
  await expect(warmup).toHaveAttribute("data-state", "current");
  await expect(warmup.getByRole("link", { name: "Continue" })).toHaveAttribute("href", "/participant/submissions/workflow-stage-warmup");
  const evaluation = roadmap.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Pass evaluation", exact: true }) });
  await expect(evaluation).toContainText("Awaiting evaluation");
  await expect(evaluation.getByRole("link", { name: "View stage" })).toHaveAttribute("href", "/participant/submissions#stage-evaluation");
  const build = roadmap.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Build and submit", exact: true }) });
  await expect(build).toHaveAttribute("data-state", "locked");
  await expect(build).toContainText("Available after your proposal is approved");
  await page.goto("/participant/submissions");
  const proposalStage = page.getByRole("region", { name: "3. Submit a proposal", exact: true });
  await expect(proposalStage.getByText("Awaiting approval")).toBeVisible();
  await expect(proposalStage.getByRole("timer")).toHaveCount(0);
  await expect(proposalStage.locator("time")).toHaveAttribute("datetime", date);
  await expect(proposalStage.getByRole("link", { name: "View proposal", exact: true })).toBeVisible();
  await page.goto("/participant/submissions/workflow-stage-warmup");
  await expect(page.getByRole("button", { name: "Submit warmup for evaluation" })).toBeEnabled();
});

test("the dashboard roadmap and completed problem stage link directly to the assigned brief", async ({ page, context }) => {
  const state = await setup(page, context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/participant/dashboard');
  const roadmap = page.getByRole('region', { name: 'Programme roadmap', exact: true });
  const problem = roadmap.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Choose a problem', exact: true }) });
  await expect(problem).toHaveAttribute('data-state', 'completed');
  await expect(problem.getByRole('link', { name: 'Community clinic problem' })).toHaveAttribute('href', `/participant/briefs/${briefId}`);
  await problem.getByRole('link', { name: 'Community clinic problem' }).click();
  await expect(page.getByRole('heading', { name: 'Community clinic problem', exact: true })).toBeVisible();
  await page.goto('/participant/submissions');
  const stage = page.locator('section').filter({ has: page.getByRole('heading', { name: '2. Choose a problem', exact: true }) });
  await expect(stage.getByRole('link', { name: 'Community clinic problem' })).toHaveAttribute('href', `/participant/briefs/${briefId}`);
  await stage.getByRole('link', { name: 'Community clinic problem' }).click();
  await expect(page.getByRole('heading', { name: 'Community clinic problem', exact: true })).toBeVisible();
  expect(state.writes).toEqual([]);
});

test("the dashboard and stages explain that saved rankings are awaiting assignment", async ({ page, context }) => {
  const { progress } = await setup(page, context, { choosing: true, rolling: true });
  progress.steps[1].status = "awaiting_assignment";
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/participant/dashboard");
  const roadmap = page.getByRole("region", { name: "Programme roadmap" });
  const problem = roadmap.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Choose a problem", exact: true }) });
  await expect(problem).toContainText("Awaiting brief assignment");
  await expect(problem).toContainText("This stage completes when ATF assigns a brief.");
  await expect(problem.getByRole("link", { name: "View rankings" })).toHaveAttribute("href", "/participant/briefs/rank");
  const proposal = roadmap.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Submit a proposal", exact: true }) });
  await expect(proposal).toHaveAttribute("data-state", "locked");

  await page.goto("/participant/submissions");
  const stage = page.locator("section").filter({ has: page.getByRole("heading", { name: "2. Choose a problem", exact: true }) });
  await expect(stage).toContainText("Awaiting brief assignment");
  await expect(stage.getByRole("link", { name: "View rankings" })).toHaveAttribute("href", "/participant/briefs/rank");
});

test("an assigned brief waiting for registration links the lead directly to the team page", async ({ page, context }) => {
  const { progress } = await setup(page, context, { rolling: true });
  progress.team.registered = false;
  progress.steps[1].completed = false;
  progress.steps[1].status = "awaiting_registration";
  progress.steps[1].timing.dueAt = "2020-12-06T09:10:00.000Z";
  progress.steps[2].status = "locked";
  await page.goto("/participant/dashboard");
  const current = page.getByRole("region", { name: "Choose a problem", exact: true });
  await expect(current.getByRole("link", { name: "Go to team registration" })).toHaveAttribute("href", "/participant/team");
  const roadmap = page.getByRole("region", { name: "Programme roadmap" });
  const problem = roadmap.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Choose a problem", exact: true }) });
  await expect(problem).toContainText("Team registration required");
  await expect(problem.getByRole("link", { name: "Go to team registration" })).toHaveAttribute("href", "/participant/team");
  await expect(problem.getByRole("link", { name: "Community clinic problem" })).toBeVisible();
  await expect(problem).not.toContainText("overdue");
  await expect(roadmap.getByText("Available after your team is registered.")).toBeVisible();

  await page.goto("/participant/submissions");
  const stage = page.locator("section").filter({ has: page.getByRole("heading", { name: "2. Choose a problem", exact: true }) });
  await expect(stage.getByRole("link", { name: "Go to team registration" })).toHaveAttribute("href", "/participant/team");
  await expect(stage.getByRole("link", { name: "Rank briefs" })).toHaveCount(0);
  await expect(stage).not.toContainText("overdue");
});

test("saved deadlines display without timers while a stage is locked", async ({ page, context }) => {
  const { progress } = await setup(page, context, { rolling: true, warmup: true });
  const warmup = progress.steps.find((step: { key: string }) => step.key === "warmup");
  warmup.status = "locked";
  warmup.timing.unlocked = false;
  await page.goto("/participant/dashboard");
  const card = page.getByRole("region", { name: "Programme roadmap" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Team warmup", exact: true }) });
  await expect(card).toContainText("Upcoming · Locked");
  await expect(card.locator("time")).toHaveAttribute("datetime", warmup.deadline);
  await expect(card.getByRole("timer")).toHaveCount(0);
  await expect(page.getByText("Stage 4: Team warmup", { exact: true })).toHaveCount(0);
  await expect(page.getByText("No deadlines for open stages", { exact: true })).toBeVisible();

  await page.goto("/participant/submissions");
  const stage = page.locator("section").filter({ has: page.getByRole("heading", { name: "4. Team warmup", exact: true }) });
  await expect(stage.locator("time")).toHaveAttribute("datetime", warmup.deadline);
  await expect(stage.getByRole("timer")).toHaveCount(0);
  warmup.status = "available";
  warmup.timing.unlocked = true;
  await page.reload();
  await expect(stage.getByRole("timer")).toContainText("remaining");
});

test("membership is required and a non-submission step has no form even at a direct URL", async ({ page, context }) => {
  await setup(page, context, { noTeam: true }); await page.goto("/participant/submissions");
  await expect(page.getByRole("link", { name: "Go to teams" })).toBeVisible();
  await page.goto("/participant/submissions/workflow-stage-evaluation");
  await expect(page.getByText("This step has no submission form.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit", exact: true })).toHaveCount(0);
});

test("the own-problem form validates conditional answers and saves private drafts on mobile", async ({ page, context }) => {
  const state = await setup(page, context, { own: true }); await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/participant/briefs/own");
  await expect(page.getByRole("heading", { name: "Your team's problem brief" })).toBeVisible();
  await page.getByLabel("Sector", { exact: true }).selectOption("Other");
  await page.getByRole("button", { name: "Submit brief for review" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Specify the sector is required" })).toBeVisible();
  expect(state.writes).toHaveLength(0);
  await page.getByLabel("Specify the sector", { exact: true }).fill("Community transport");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved successfully" })).toBeVisible();
  expect(state.writes[0].body).toMatchObject({ answers: { sector: "Other", otherSector: "Community transport" }, submit: false });
  await expect(page.getByLabel(/share.*other teams/i)).toHaveCount(0);
  expect(state.writes[0].body.answers).not.toHaveProperty("shareWithTeams");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("proposal fields preserve milestones and use the assigned brief without asking users to choose it again", async ({ page, context }) => {
  const state = await setup(page, context); await page.goto("/participant/submissions/workflow-stage-proposal");
  await expect(page.getByText("Assigned brief: Community clinic problem", { exact: true })).toBeVisible();
  await page.getByLabel("Project name", { exact: true }).fill("Updated project name");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved successfully" })).toBeVisible();
  expect(state.writes.at(-1)?.body.content).toMatchObject({ projectName: "Updated project name", milestones: proposalAnswers.milestones });
  expect(state.writes.at(-1)?.body.content).not.toHaveProperty("approved");
});

for (const response of ["empty-200", "no-content-204", "json-null"] as const) test(`a first proposal opens and saves when its submission lookup returns ${response}`, async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const state = await setup(page, context);
  state.progress.proposal = null;
  let saved = false;
  await page.route("**/api/submissions/my/stage/workflow-stage-proposal", async route => {
    if (saved) return route.fallback();
    return route.fulfill(response === "json-null" ? { json: null } : { status: response === "no-content-204" ? 204 : 200, body: "" });
  });
  await page.goto("/participant/submissions/workflow-stage-proposal");
  await expect(page.getByRole("heading", { name: "Team proposal", exact: true }), `Client errors: ${errors.join("; ")}`).toBeVisible();
  await page.getByLabel("Project name", { exact: true }).fill("First proposal draft");
  saved = true;
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved successfully" })).toBeVisible();
  expect(state.writes.at(-1)?.body.content).toMatchObject({ projectName: "First proposal draft", briefId });
  expect(errors).toEqual([]);
});

test("MVP uploads require MP4 and PowerPoint and reuse the existing repository", async ({ page, context }) => {
  const state = await setup(page, context, { passed: true }); await page.goto("/participant/submissions/workflow-stage-build");
  await expect(page.getByRole("link", { name: "https://github.com/example/project", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Submit MVP", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Upload an MP4 video" })).toBeVisible(); expect(state.writes).toHaveLength(0);
  await page.getByLabel("MP4 demo video", { exact: false }).setInputFiles({ name: "demo.webm", mimeType: "video/webm", buffer: Buffer.from("synthetic") });
  await expect(page.getByRole("alert").filter({ hasText: "Choose an MP4" })).toBeVisible(); expect(state.writes).toHaveLength(0);
  await page.getByLabel("MP4 demo video", { exact: false }).setInputFiles({ name: "demo.mp4", mimeType: "video/mp4", buffer: Buffer.from("synthetic") });
  await page.getByLabel("Upload document").setInputFiles({ name: "Slides.pptx", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", buffer: Buffer.from("synthetic slides") });
  await expect(page.getByRole("link", { name: "Slides.pptx" })).toBeVisible();
  await page.getByRole("checkbox", { name: "We confirm the submitted code is under Apache 2.0." }).check();
  await page.getByRole("button", { name: "Submit MVP", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved successfully" })).toBeVisible();
  expect(state.writes.at(-1)?.body).toMatchObject({ stageId: "workflow-stage-build", videoUrl: "https://storage.example.test/demo.mp4", fileUrls: [{ name: "Slides.pptx" }], content: { acceptApacheLicense: true } });
  expect(state.writes.at(-1)?.body).not.toHaveProperty("githubUrl");
});

test("staff edits fixed step dates in UTC, without add/delete controls", async ({ page, context }) => {
  const state = await setup(page, context, { staff: true }); await page.goto(`/staff/cohorts/${cohortId}/stages`);
  await expect(page.getByRole("heading", { name: "3. Submit a proposal" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Stage", exact: true })).toHaveCount(0);
  await page.locator("#workflow-stage-proposal-deadline").fill("2040-02-02T22:45");
  await page.getByRole("button", { name: "Save step 3", exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0]).toMatchObject({ path: "/api/admin/stages/workflow-stage-proposal", body: { deadline: "2040-02-02T22:45:00Z", startDate: null } });
});

test("staff reads private brief evidence and records an explained contact verification decision", async ({ page, context }) => {
  const state = await setup(page, context, { staff: true }); await page.goto(`/staff/briefs/${briefId}`);
  await expect(page.getByRole("heading", { name: "Team brief review", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Assigned teams" })).toContainText("No teams are assigned to this brief.");
  await expect(page.getByText("contact@example.test", { exact: true })).toBeVisible();
  const approve = page.getByRole("button", { name: "Approve team brief", exact: true }); await expect(approve).toBeDisabled();
  await page.getByLabel("Review reason (required)").fill("We verified evidence and real-world support.");
  await page.getByRole("checkbox", { name: "I verified the contact's support and scored answers on a call." }).check();
  await approve.click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0]).toMatchObject({ path: `/api/admin/team-workflow/briefs/${briefId}/review`, body: { action: "approved", contactVerified: true } });
});

test("staff can correct a team brief contact email independently of review", async ({ page, context }) => {
  const state = await setup(page, context, { staff: true });
  await page.goto(`/staff/briefs/${briefId}`);
  await page.getByRole("button", { name: "Edit contact email" }).click();
  const email = page.getByLabel("Corrected contact email");
  await expect(email).toHaveValue("contact@example.test");
  await email.fill("corrected@example.test");
  await page.getByRole("button", { name: "Save contact email" }).click();
  await expect(page.getByText("corrected@example.test", { exact: true })).toBeVisible();
  expect(state.writes).toEqual([{
    path: `/api/admin/team-workflow/briefs/${briefId}/contact-email`,
    body: { email: "corrected@example.test", revision: date },
  }]);
});

test("staff sees recommendations and can approve a suitability exception with a reason", async ({ page, context }) => {
  const state = await setup(page, context, { staff: true, suitabilityWarning: true });
  await page.goto(`/staff/briefs/${briefId}`);
  const warnings = page.getByRole("region", { name: "Suitability warnings" });
  await expect(warnings).toContainText("Confirm what AI would do that simpler automation cannot.");
  const approve = page.getByRole("button", { name: "Approve with exception", exact: true });

  await expect(approve).toBeDisabled();
  await page.getByLabel("Review reason (required)").fill("Evidence shows AI can interpret varied notes beyond straightforward rules.");
  await expect(page.getByRole("button", { name: "Request changes", exact: true })).toBeEnabled();
  await expect(approve).toBeDisabled();
  await warnings.getByRole("checkbox").check();
  await approve.click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0]).toMatchObject({
    path: `/api/admin/team-workflow/briefs/${briefId}/review`,
    body: {
      action: "approved",
      feedback: "Evidence shows AI can interpret varied notes beyond straightforward rules.",
      acknowledgedSuitabilityRevision: date,
    },
  });
});

test("staff scores all proposal criteria before an explicit approval", async ({ page, context }) => {
  const state = await setup(page, context, { staff: true }); await page.goto(`/staff/submissions/proposals/${submissionId}`);
  const approve = page.getByRole("button", { name: "Approve proposal", exact: true }); await expect(approve).toBeDisabled();
  for (const id of ["problem", "solution", "feasibility", "responsible_ai", "impact", "capacity"]) await page.locator(`#score-${id}`).fill("4");
  await page.getByLabel("Feedback to the team").fill("The proposal is ready for building.");
  await page.getByRole("button", { name: "Save criterion scores" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Criterion scores saved" })).toBeVisible();
  await page.getByLabel("Feedback to the team").fill("The proposal is ready for building.");
  await approve.click(); await expect.poll(() => state.writes.length).toBe(2);
  expect(state.writes.map(write => write.path)).toEqual([`/api/admin/submissions/${submissionId}/evaluate`, `/api/admin/submissions/${submissionId}/approve`]);
});

test("read-only staff can inspect proposals but cannot score or approve", async ({ page, context }) => {
  await setup(page, context, { staff: true, viewer: true }); await page.goto(`/staff/submissions/proposals/${submissionId}`);
  await expect(page.getByRole("heading", { name: "Proposal review — Synthetic team" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save criterion scores" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Approve proposal" })).toHaveCount(0);
});

test("staff open the evaluation to prepare a private scoring draft", async ({ page, context }) => {
  const { stages, writes } = await setup(page, context, { staff: true });
  await page.route(`**/api/admin/submissions/${submissionId}`, route => route.fulfill({ json: {
    id: submissionId, teamId, stageId: stages[2].id, stage: { ...stages[2], requiresAiEvaluation: true },
    team: { id: teamId, name: "Synthetic team" }, status: "pending_approval", content: proposalAnswers,
    fileUrls: [], version: 2,
  } }));
  await page.route(`**/api/admin/evaluations/proposal/${submissionId}`, route => route.fulfill({ json: {
    canQueue: false, job: { status: "completed", progress: 100 }, evaluation: {
      aiOverallScore: 70, aiFeedback: "Explain how you will measure missed appointments.",
      evidenceLimitations: ["survey.pdf could not be read"], proposalContext: { submissionVersion: 2 },
      aiScores: ["problem", "solution", "feasibility", "responsible_ai", "impact", "capacity"].map(criterionId => ({
        criterionId, score: 3.5, maxScore: 5, explanation: "The proposal cites a clinic pilot.",
      })),
    },
  } }));
  await page.goto(`/staff/submissions/proposals/${submissionId}`);
  await expect(page.getByText("survey.pdf could not be read")).toBeVisible();
  await expect(page.getByRole("link", { name: "View full evaluation" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve proposal", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save criterion scores" })).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("automatic proposal decisions are visible to staff without manual decision controls", async ({ page, context }) => {
  const { stages, writes } = await setup(page, context, { staff: true });
  await page.route(`**/api/admin/submissions/${submissionId}`, route => route.fulfill({ json: {
    id: submissionId, teamId, stageId: stages[2].id,
    stage: { ...stages[2], requiresAiEvaluation: true, requirements: { proposalAiAutoApproval: true } },
    team: { id: teamId, name: "Synthetic team" }, status: "rejected", content: proposalAnswers, fileUrls: [], version: 2,
    feedback: { proposalDecisionSource: "ai" },
    rejectionReason: "Responsible AI (2/5): Explain how you will protect patient data.",
  } }));
  await page.route(`**/api/admin/evaluations/proposal/${submissionId}`, route => route.fulfill({ json: {
    canQueue: false, job: { status: "completed", progress: 100 }, evaluation: { aiOverallScore: 90, proposalContext: { submissionVersion: 2 } },
  } }));
  await page.goto(`/staff/submissions/proposals/${submissionId}`);
  await expect(page.getByText("Status: AI requested changes")).toBeVisible();
  await expect(page.getByText("Responsible AI (2/5): Explain how you will protect patient data.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Use AI scores as a draft" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Approve proposal" })).toHaveCount(0);
  expect(writes).toEqual([]);
});

for (const options of [{ noTeam: true }, { choosing: true, own: true }, {}, { passed: true }]) test(`dashboard shows the full roadmap with only unlocked actions: ${JSON.stringify(options)}`, async ({ page, context }) => {
  const state = await setup(page, context, options);
  await page.goto("/participant/dashboard");
  const roadmap = page.getByRole("region", { name: "Programme roadmap", exact: true });
  await expect(roadmap.getByRole("heading", { level: 3 })).toHaveCount(6);
  for (const step of state.progress.steps) {
    const card = roadmap.getByRole("listitem").filter({ has: page.getByRole("heading", { name: step.name, exact: true }) });
    await expect(card).toBeVisible();
    if (step.status === "locked") {
      await expect(card).toHaveAttribute("data-state", "locked");
      await expect(card).toContainText("Upcoming · Locked");
      await expect(card.getByRole("link")).toHaveCount(0);
    } else if (step.key === "proposal" && options.passed) {
      await expect(card.getByRole("link", { name: "View stage", exact: true })).toBeVisible();
      await expect(card.getByRole("link", { name: "Access mentors", exact: true })).toBeVisible();
    } else await expect(card.getByRole("link")).toBeVisible();
  }
  await expect(page.getByText(`Stage ${options.noTeam ? 1 : options.passed ? 6 : options.choosing ? 2 : 3} of 6`, { exact: true })).toBeVisible();
  const current = page.getByRole("region", { name: state.progress.steps.find((step: { completed: boolean }) => !step.completed).name, exact: true });
  const next = options.noTeam ? ["Find or form a team", "/participant/team"] : options.choosing ? ["Open team brief", "/participant/briefs/own"] : options.passed ? ["Open final submission", "/participant/submissions/workflow-stage-build"] : ["Open proposal", "/participant/submissions/workflow-stage-proposal"];
  await expect(current.getByRole("link", { name: next[0], exact: true })).toHaveAttribute("href", next[1]);
  await expect(page.getByText("No deadlines for open stages", { exact: true })).toHaveCount(0);
  expect(state.writes).toEqual([]);
  if (!options.noTeam && !options.choosing) {
    await roadmap.getByRole("link", { name: "Continue", exact: true }).click();
    await expect(page.getByRole("heading", { name: options.passed ? "Final MVP submission" : "Team proposal", exact: true })).toBeVisible();
  }
});

test("the dashboard shows the programme as complete when every stage is completed", async ({ page, context }) => {
  const { progress } = await setup(page, context, { passed: true });
  for (const step of progress.steps) Object.assign(step, { completed: true, status: "completed" });
  await page.goto("/participant/dashboard");
  const summary = page.getByRole("region", { name: "Programme complete", exact: true });
  await expect(summary.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "6");
  await expect(summary.getByRole("link", { name: "View programme stages" })).toHaveAttribute("href", "/participant/submissions");
  await expect(summary.getByRole("timer")).toHaveCount(0);
});

test("future opening dates keep a visible stage disabled and direct URLs cannot bypass the locked form", async ({ page, context }) => {
  const state = await setup(page, context);
  state.progress.steps[2].startDate = "2040-01-01T12:00:00Z";
  Object.assign(state.stages[2], { startDate: state.progress.steps[2].startDate });
  await page.goto("/participant/dashboard");
  const roadmap = page.getByRole("region", { name: "Programme roadmap", exact: true });
  const proposal = roadmap.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Submit a proposal", exact: true }) });
  await expect(proposal).toHaveAttribute("data-state", "locked");
  await expect(proposal).toContainText("Opens 2040-01-01 12:00 UTC");
  await expect(proposal.getByRole("link")).toHaveCount(0);
  await page.goto("/participant/submissions");
  const detail = page.locator("section").filter({ has: page.getByRole("heading", { name: "3. Submit a proposal", exact: true }) });
  await expect(detail).toHaveAttribute("data-state", "locked");
  await expect(detail.getByRole("link")).toHaveCount(0);
  await page.goto("/participant/submissions/workflow-stage-proposal");
  await expect(page.getByText("This submission window has not opened yet.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit proposal", exact: true })).toHaveCount(0);
  await page.goto("/participant/submissions/workflow-stage-build");
  await expect(page.getByText("Complete the previous steps and eligibility checks before opening this form.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit MVP", exact: true })).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

for (const viewport of [{ width: 1366, height: 900 }, { width: 390, height: 844 }]) test(`roadmap fits ${viewport.width}px in dark mode before a brief is assigned`, async ({ page, context }) => {
  await page.setViewportSize(viewport);
  await page.addInitScript(() => localStorage.setItem("theme", "dark"));
  await setup(page, context, { choosing: true, own: true });
  await page.goto("/participant/dashboard");
  const roadmap = page.getByRole("region", { name: "Programme roadmap", exact: true });
  await expect(roadmap.getByRole("listitem")).toHaveCount(6);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await roadmap.screenshot({ path: `/tmp/acmp-programme-roadmap-${viewport.width}.png` });
});


test('warmup follows the proposal, links the exercise and saves a deployment and separate repository for AI review', async ({ page, context }) => {
  const state = await setup(page, context, { warmup: true });
  await page.goto('/participant/submissions/workflow-stage-warmup');
  await expect(page.getByRole('heading', { name: 'Team warmup', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open the ATF warmup exercise' })).toHaveAttribute('href', 'https://atf.example.test/warmup');
  await page.getByLabel('Public deployment URL').fill('https://warmup.example.test/');
  await page.getByLabel('Warmup source repository').fill('https://github.com/example/warmup');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  expect(state.writes.at(-1)?.body).toMatchObject({ stageId: 'workflow-stage-warmup', content: { deploymentUrl: 'https://warmup.example.test/', repositoryUrl: 'https://github.com/example/warmup', briefId }, fileUrls: [] });
  await page.getByRole('checkbox', { name: /I shared a disposable test account privately with ATF/ }).check();
  await page.getByRole('button', { name: 'Submit warmup for evaluation' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'awaiting evaluation' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Submit warmup for evaluation' })).toHaveCount(0);
  expect(state.writes.at(-1)?.path).toBe('/api/submissions/submit');
  expect(state.writes.every(write => !write.path.includes('/teams/'))).toBe(true);
});

test('warmup explains that ATF must provide the exercise before submissions open', async ({ page, context }) => {
  await setup(page, context, { warmup: true, missingExercise: true }); await page.goto('/participant/submissions/workflow-stage-warmup');
  await expect(page.getByRole('status').filter({ hasText: 'ATF will share the exercise link here' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Submit warmup for evaluation' })).toHaveCount(0);
  await expect(page.getByLabel('Public deployment URL')).toBeDisabled();
});

test("staff can start optional human scoring for a submitted warmup", async ({ page, context }) => {
  const state = await setup(page, context, { staff: true });
  const review = { id: "warmup-review", version: 3, status: "pending_approval", team: { id: teamId, name: "Synthetic team" },
    stage: state.stages[3], submittedAt: date, content: { deploymentUrl: "https://warmup.example.test/" },
    githubUrl: "https://github.com/example/warmup", fileUrls: [], feedback: { warmup: { passed: false, awaitingPublication: true, qualityScore: 100, summary: "Source reviewed." } } };
  await page.route("**/api/admin/submissions/pending-approval**", route => route.fulfill({ json: { submissions: [review], total: 1 } }));
  let prepared = false;
  await page.route("**/api/admin/evaluations/warmup/warmup-review/human-review", route => { prepared = true; return route.fulfill({ json: { id: "warmup-evaluation" } }); });
  await page.goto("/staff/submissions/review");
  const row = page.getByRole("row").filter({ hasText: "Synthetic team" });
  await expect(row).toContainText("Awaiting assessment publication");
  await row.getByRole("button").click();
  await page.getByRole("menuitem", { name: "Human scoring", exact: true }).click();
  await expect(page).toHaveURL(/staff\/evaluations\/warmup-evaluation\/score$/);
  expect(prepared).toBe(true);
  expect(state.writes.some(write => write.path.endsWith("/approve"))).toBe(false);
});


test("rolling dashboard shows the personal countdown and disabled future stages on mobile", async ({ page, context }) => {
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  await setup(page, context, { rolling: true }); await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/participant/dashboard");
  const roadmap = page.getByRole("region", { name: "Programme roadmap" });
  await expect(roadmap.locator("li")).toHaveCount(6);
  await expect(roadmap.locator("li").filter({ has: page.getByRole("heading", { name: "Submit a proposal", exact: true }) })).toContainText("Your team’s deadline");
  await expect(roadmap.locator("li").filter({ has: page.getByRole("heading", { name: "Submit a proposal", exact: true }) }).getByRole("timer")).toContainText("remaining");
  const warmup = roadmap.locator("li").filter({ has: page.getByRole("heading", { name: "Team warmup", exact: true }) });
  await expect(warmup).toHaveAttribute("data-state", "locked");
  await expect(warmup).toContainText("7 days after you submit the proposal. The countdown has not started.");
  await expect(warmup.getByRole("timer")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test("rolling proposal form uses the personal deadline and future warmup stays locked", async ({ page, context }) => {
  await setup(page, context, { rolling: true });
  await page.goto("/participant/submissions/workflow-stage-proposal");
  await expect(page.getByRole("heading", { name: "Team proposal", exact: true })).toBeVisible();
  await expect(page.getByRole("timer")).toContainText("remaining");
  await page.goto("/participant/submissions/workflow-stage-warmup");
  await expect(page.getByText("Submit your proposal for the current brief to start team warmup", { exact: false })).toBeVisible();
});

test("staff can opt a cohort into rolling allowances and formation closure", async ({ page, context }) => {
  const state = await setup(page, context, { staff: true });
  await page.goto(`/staff/cohorts/${cohortId}/stages`);
  await page.getByLabel("Deadline model").selectOption("rolling");
  await page.getByLabel("Team formation", { exact: true }).selectOption("closed");
  const fields = page.getByLabel("Allowed days", { exact: true });
  await expect(fields).toHaveCount(4);
  await expect(page.getByRole("button", { name: "Save timing settings" })).toBeDisabled();
  for (let i = 0; i < 4; i++) await fields.nth(i).fill(String(5 + i));
  await page.getByRole("button", { name: "Save timing settings" }).click();
  await expect(page.getByText("Stage timing saved", { exact: true })).toBeVisible();
  expect(state.writes.find(write => write.path.endsWith("/timing"))?.body).toEqual({ timingMode: "rolling", formationOpen: false, stages: ["problem", "proposal", "warmup", "build"].map((key, index) => ({ stageId: `workflow-stage-${key}`, allowedDays: 5 + index })) });
  await expect(page.getByLabel("Deadline (UTC)", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Save step 2", exact: true }).click();
  const step = state.writes.at(-1)!;
  expect(step.body).not.toHaveProperty("deadline"); expect(step.body).not.toHaveProperty("startDate");
});

test("closed rolling formation disables team creation and joining", async ({ page, context }) => {
  await setup(page, context, { noTeam: true, rolling: true, formationClosed: true });
  await page.goto("/participant/team");
  await expect(page.getByRole("status").filter({ hasText: "Team formation is closed" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create Team", exact: true })).toBeDisabled();
  await page.getByPlaceholder("Enter 8-character code").fill("TESTCODE");
  await expect(page.getByRole("button", { name: "Join", exact: true })).toBeDisabled();
});


test("read-only staff can inspect rolling allowances but cannot change timing", async ({ page, context }) => {
  const state = await setup(page, context, { staff: true, viewer: true });
  state.cohort.stageTimingMode = "rolling";
  for (const stage of state.stages) Object.assign(stage, { allowedDays: ["team", "evaluation"].includes(stage.workflowKey) ? null : 7 });
  await page.goto(`/staff/cohorts/${cohortId}/stages`);
  await expect(page.getByLabel("Deadline model")).toHaveValue("rolling");
  await expect(page.getByLabel("Deadline model")).toBeDisabled();
  await expect(page.getByLabel("Allowed days", { exact: true }).first()).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save timing settings" })).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

test("unsaved rolling timing choices survive a stage-data refresh", async ({ page, context }) => {
  const state = await setup(page, context, { staff: true });
  await page.goto(`/staff/cohorts/${cohortId}/stages`);
  await page.getByLabel("Deadline model").selectOption("rolling");
  const fields = page.getByLabel("Allowed days", { exact: true });
  for (let index = 0; index < 4; index++) await fields.nth(index).fill(String(5 + index));
  Object.assign(state.stages[1], { instructions: "Updated instructions from another editor" });
  const refreshed = page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/stats"));
  await page.getByRole("button", { name: "Save step 2", exact: true }).click();
  await refreshed;
  await expect(page.getByLabel("Deadline model")).toHaveValue("rolling");
  for (let index = 0; index < 4; index++) await expect(fields.nth(index)).toHaveValue(String(5 + index));
});

test("participants can jump to the current submission stage on mobile", async ({ page, context }) => {
  const { progress } = await setup(page, context, { rolling: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/participant/submissions");
  await expect(page.getByRole("complementary", { name: "Team progress" })).toContainText("2 of 6 stages complete");
  await page.getByRole("link", { name: "Jump to current stage", exact: true }).click();
  await expect(page).toHaveURL(/#stage-proposal$/);
  const proposal = page.getByRole("region", { name: "3. Submit a proposal", exact: true });
  await expect(proposal.getByRole("link", { name: "Open proposal", exact: true })).toBeInViewport();
  await expect(proposal.locator("time")).toHaveAttribute("datetime", progress.steps[2].deadline);
  const warmup = page.getByRole("region", { name: "4. Team warmup", exact: true });
  await expect(warmup).toHaveAttribute("data-state", "locked");
  await expect(warmup.getByRole("link")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});


const warmupLinks = { deploymentUrl: "https://old-app.example.test/", repositoryUrl: "https://github.com/example/old-app", testAccountShared: true, briefId };
async function savedWarmup(page: Page, context: BrowserContext, status = "submitted") {
  const state = await setup(page, context, { warmup: true, rolling: true });
  state.setSubmission({ stageId: state.stages[3].id, stage: state.stages[3], status, content: warmupLinks, feedback: status === "evaluated" ? { warmup: { passed: true, summary: "Previous review" } } : null });
  return state;
}
test("a corrected partner assignment retains the completed warmup without offering a repeat submission", async ({ page, context }) => {
  const state = await savedWarmup(page, context, "evaluated");
  state.progress.team.briefId = "replacement-partner-brief";
  state.progress.warmup = { id: submissionId, carriedOver: true, status: "evaluated" };
  Object.assign(state.progress.steps[3], { status: "completed", completed: true });
  await page.goto("/participant/submissions/workflow-stage-warmup");
  await expect(page.getByText("You do not need to repeat this exercise.", { exact: false })).toBeVisible();
  await expect(page.getByLabel("Public deployment URL")).toHaveValue(warmupLinks.deploymentUrl);
  await expect(page.getByText("Previous review", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit warmup submission", exact: true })).toHaveCount(0);
  expect(state.writes.filter(write => write.path.includes("/submissions/"))).toHaveLength(0);
});
for (const status of ["submitted", "pending_approval", "evaluated"]) {
  test(`the lead can revise and resubmit a ${status} warmup before the deadline`, async ({ page, context }) => {
    const state = await savedWarmup(page, context, status);
    await page.goto("/participant/submissions/workflow-stage-warmup");
    await expect(page.getByLabel("Public deployment URL")).toHaveValue(warmupLinks.deploymentUrl);
    await page.getByRole("button", { name: "Edit warmup submission", exact: true }).click();
    await page.getByLabel("Public deployment URL").fill("https://corrected.example.test/");
    await page.getByLabel("Warmup source repository").fill("https://github.com/example/corrected");
    await page.getByRole("button", { name: "Resubmit warmup for evaluation", exact: true }).click();
    expect(state.writes.at(-1)).toMatchObject({ path: "/api/submissions/submit", body: { stageId: "workflow-stage-warmup", content: { deploymentUrl: "https://corrected.example.test/", repositoryUrl: "https://github.com/example/corrected", testAccountShared: true } } });
    await expect(page.getByLabel("Public deployment URL")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Edit warmup submission", exact: true })).toBeVisible();
    await expect(page.getByText("Previous review", { exact: true })).toHaveCount(0);
  });
}
test("an extended deadline reopens editing of an already-submitted warmup", async ({ page, context }) => {
  const state = await savedWarmup(page, context);
  const stage = state.stages[3];
  stage.deadline = new Date(Date.now() - 3600000).toISOString();
  stage.teamTiming.dueAt = stage.deadline;
  await page.goto("/participant/submissions/workflow-stage-warmup");
  await expect(page.getByLabel("Public deployment URL")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Edit warmup submission", exact: true })).toHaveCount(0);
  stage.deadline = new Date(Date.now() + 86400000).toISOString();
  stage.teamTiming.dueAt = stage.deadline;
  await page.reload();
  await page.getByRole("button", { name: "Edit warmup submission", exact: true }).click();
  await expect(page.getByLabel("Public deployment URL")).toBeEnabled();
  await expect(page.getByLabel("Warmup source repository")).toBeEnabled();
});
test("members without edit permission cannot revise a submitted warmup", async ({ page, context }) => {
  const state = await savedWarmup(page, context);
  state.progress.canEdit = false;
  await page.goto("/participant/submissions/workflow-stage-warmup");
  await expect(page.getByLabel("Public deployment URL")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Edit warmup submission", exact: true })).toHaveCount(0);
});
test("warmup polling preserves edits and failed resubmission retains the new links", async ({ page, context }) => {
  await page.clock.install();
  const state = await savedWarmup(page, context);
  await page.route("**/api/submissions/submit", route => route.fulfill({ status: 503, json: { message: "Please retry this submission" } }));
  await page.goto("/participant/submissions/workflow-stage-warmup");
  await page.getByRole("button", { name: "Edit warmup submission", exact: true }).click();
  await page.getByLabel("Public deployment URL").fill("https://corrected.example.test/");
  state.setSubmission({ version: 2 });
  await page.clock.fastForward(6000);
  await expect(page.getByLabel("Public deployment URL")).toHaveValue("https://corrected.example.test/");
  await page.getByRole("button", { name: "Resubmit warmup for evaluation", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Please retry this submission" })).toBeVisible();
  await expect(page.getByLabel("Public deployment URL")).toHaveValue("https://corrected.example.test/");
  await page.getByRole("button", { name: "Cancel changes", exact: true }).click();
  await expect(page.getByLabel("Public deployment URL")).toHaveValue(warmupLinks.deploymentUrl);
});
test("saving a warmup revision returns it to draft and removes the old pass result", async ({ page, context }) => {
  await savedWarmup(page, context, "evaluated");
  await page.goto("/participant/submissions/workflow-stage-warmup");
  await page.getByRole("button", { name: "Edit warmup submission", exact: true }).click();
  await page.getByLabel("Public deployment URL").fill("https://corrected.example.test/");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Draft$/ })).toBeVisible();
  await expect(page.getByLabel("Public deployment URL")).toBeEnabled();
  await expect(page.getByText("Previous review", { exact: true })).toHaveCount(0);
});
test("the warmup revision form locks when its deadline expires during editing", async ({ page, context }) => {
  await page.clock.install();
  const state = await savedWarmup(page, context);
  state.stages[3].deadline = new Date(Date.now() + 60_000).toISOString();
  state.stages[3].teamTiming.dueAt = state.stages[3].deadline;
  await page.goto("/participant/submissions/workflow-stage-warmup");
  await page.getByRole("button", { name: "Edit warmup submission", exact: true }).click();
  await expect(page.getByLabel("Public deployment URL")).toBeEnabled();
  await page.clock.fastForward(120_000);
  await expect(page.getByLabel("Public deployment URL")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Resubmit warmup for evaluation", exact: true })).toHaveCount(0);
});


test("AI pickup locks a warmup being edited and preserves unsaved links", async ({ page, context }) => {
  await page.clock.install();
  const state = await savedWarmup(page, context);
  state.setSubmission({ version: 4 });
  await page.goto("/participant/submissions/workflow-stage-warmup");
  await page.getByRole("button", { name: "Edit warmup submission", exact: true }).click();
  await page.getByLabel("Public deployment URL").fill("https://unsaved.example.test/");
  state.setSubmission({ evaluationStatus: "processing" });
  await page.clock.fastForward(6000);
  await expect(page.getByText("Evaluation is in progress.", { exact: false })).toBeVisible();
  await expect(page.getByLabel("Public deployment URL")).toBeDisabled();
  await expect(page.getByLabel("Public deployment URL")).toHaveValue("https://unsaved.example.test/");
  expect(state.writes).toHaveLength(0);
  state.setSubmission({ evaluationStatus: undefined });
  await page.clock.fastForward(6000);
  await expect(page.getByLabel("Public deployment URL")).toBeEnabled();
});

for (const status of ["pending_approval", "approved"] as const) test(`a ${status} proposal can be revised before its deadline`, async ({ page, context }) => {
  const state = await setup(page, context);
  state.setSubmission({ status, version: 7 });
  state.progress.proposal.status = status;
  await page.goto("/participant/submissions/workflow-stage-proposal");
  await expect(page.getByRole("button", { name: "Edit proposal", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit proposal", exact: true }).click();
  await page.getByLabel("Project name", { exact: true }).fill("A revised proposal");
  await expect(page.getByRole("button", { name: "Save draft", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Resubmit proposal", exact: true }).click();
  await expect(page.getByText("Saved successfully.", { exact: true })).toBeVisible();
  expect(state.writes.at(-1)?.body).toMatchObject({ expectedVersion: 7, content: { projectName: "A revised proposal" } });
});

test("proposal polling preserves the draft and its pinned version on a conflict", async ({ page, context }) => {
  await page.clock.install();
  const state = await setup(page, context);
  state.setSubmission({ version: 3 });
  await page.route("**/api/submissions/draft", route => route.fulfill({ status: 409, json: { message: "A teammate saved a newer version. Reload and review it." } }));
  await page.goto("/participant/submissions/workflow-stage-proposal");
  await page.getByLabel("Project name", { exact: true }).fill("My unsaved changes");
  state.setSubmission({ version: 4, content: { ...proposalAnswers, projectName: "Teammate title" } });
  await page.clock.fastForward(6000);
  await expect(page.getByLabel("Project name", { exact: true })).toHaveValue("My unsaved changes");
  const request = page.waitForRequest(request => request.url().endsWith("/submissions/draft") && request.method() === "POST");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  expect((await request).postDataJSON().expectedVersion).toBe(3);
  await expect(page.getByRole("alert").filter({ hasText: "A teammate saved a newer version" })).toBeVisible();
  await expect(page.getByLabel("Project name", { exact: true })).toHaveValue("My unsaved changes");
});

test("a final MVP can replace its materials before the deadline", async ({ page, context }) => {
  const state = await setup(page, context, { passed: true });
  state.setSubmission({ stageId: "workflow-stage-build", stage: state.stages[5], status: "submitted", version: 2,
    videoUrl: "https://storage.example.test/old-demo.mp4", content: { briefId, acceptApacheLicense: true },
    fileUrls: [{ name: "Slides.pptx", url: "https://storage.example.test/slides.pptx", type: "application/vnd.openxmlformats-officedocument.presentationml.presentation", size: 100 }] });
  await page.goto("/participant/submissions/workflow-stage-build");
  await page.getByRole("button", { name: "Edit MVP submission", exact: true }).click();
  await page.getByLabel("MP4 demo video", { exact: false }).setInputFiles({ name: "Revised.mp4", mimeType: "video/mp4", buffer: Buffer.from("synthetic replacement") });
  await page.getByRole("button", { name: "Resubmit MVP", exact: true }).click();
  await expect(page.getByText("Saved successfully.", { exact: true })).toBeVisible();
  expect(state.writes.at(-1)?.body).toMatchObject({ expectedVersion: 2, videoUrl: "https://storage.example.test/demo.mp4" });
});


test("a granted warmup correction window opens without reloading the form", async ({ page, context }) => {
  await page.clock.install();
  const state = await savedWarmup(page, context);
  state.stages[3].deadline = new Date(Date.now() - 86400000).toISOString();
  await page.goto("/participant/submissions/workflow-stage-warmup");
  await expect(page.getByLabel("Public deployment URL")).toBeDisabled();
  state.setSubmission({ status: "rejected", rejectionReason: "Please correct the demo link" });
  state.stages[3].deadline = new Date(Date.now() + 3 * 86400000).toISOString();
  await page.clock.fastForward(31000);
  await expect(page.getByLabel("Public deployment URL")).toBeEnabled();
  await expect(page.getByRole("button", { name: "Submit warmup for evaluation", exact: true })).toBeVisible();
});


test("a returned MVP shows the requested corrections and opens its materials for editing", async ({ page, context }) => {
  const state = await setup(page, context, { passed: true });
  state.setSubmission({ stageId: "workflow-stage-build", stage: state.stages[5], status: "rejected", version: 3,
    rejectionReason: "Replace the slides with evidence from user testing.", content: { briefId, acceptApacheLicense: true }, fileUrls: [] });
  state.progress.steps[5].status = "changes_requested";
  await page.goto("/participant/submissions/workflow-stage-build");
  await expect(page.getByRole("heading", { name: "Changes requested", exact: true })).toBeVisible();
  await expect(page.getByText("Replace the slides with evidence from user testing.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit MVP", exact: true })).toBeEnabled();
  await expect(page.getByLabel("MP4 demo video", { exact: false })).toBeEnabled();
});

for (const key of ["proposal", "warmup"]) test(`participants can read published ${key} scores including staff corrections`, async ({ page, context }) => {
  const state = await setup(page, context, { warmup: key === "warmup" });
  let published = true;
  await page.route(`**/api/evaluations/my/workflow-stage-${key}`, route => route.fulfill({ json: published ? {
    id: "published-assessment", isPublished: true, overallScore: 66.67,
    feedback: "Published review verified the deployment",
    criteria: [{ criterionId: "synthetic", criterionName: "Synthetic criterion", score: 2, maxScore: 5, feedback: "Corrected evidence" }],
  } : null }));
  await page.goto(`/participant/submissions/workflow-stage-${key}`);
  const results = page.getByRole("region", { name: "Published evaluation", exact: true });
  await expect(results).toContainText("66.7%");
  await expect(results).toContainText("Published review verified the deployment");
  await expect(results).toContainText("2/5");
  await expect(results).toContainText("Corrected evidence");
  await expect(results).not.toContainText(/AI|Gemini|Staff reviewed/);
  published = false;
  await page.reload();
  await expect(results).toHaveCount(0);
  expect(state.writes).toEqual([]);
});

for (const jobStatus of ["pending", "processing", "failed", "cancelled"]) test(`warmup ${jobStatus} status uses neutral evaluation wording`, async ({ page, context }) => {
  const state = await setup(page, context, { warmup: true });
  state.progress.warmup = { id: submissionId, status: "submitted", jobStatus };
  state.setSubmission({ stageId: "workflow-stage-warmup", stage: state.stages[3], status: "submitted", content: { briefId, deploymentUrl: "https://warmup.example.test", repositoryUrl: "https://github.com/synthetic/warmup" } });
  await page.goto("/participant/submissions/workflow-stage-warmup");
  await expect(page.getByRole("heading", { name: "Team warmup", exact: true })).toBeVisible();
  await expect(page.getByText(/awaiting AI|AI evaluation|AI assessment|approved by AI/i)).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Submitted — awaiting evaluation" })).toBeVisible();
  if (["failed", "cancelled"].includes(jobStatus)) await expect(page.getByRole("alert").filter({ hasText: "Your evaluation is awaiting review" })).toContainText("Your submission is saved");
});

for (const rolling of [false, true]) test(`submitted warmup stops overdue timers across dashboard, roadmap and form (${rolling ? "rolling" : "fixed"} deadlines)`, async ({page,context}) => {
  const state=await setup(page,context,{warmup:true,rolling});
  const warmup=state.progress.steps.find((s:{key:string})=>s.key==='warmup');
  warmup.status='awaiting_review';warmup.deadline='2026-12-25T21:05:00.000Z';
  if(warmup.timing)warmup.timing.dueAt=warmup.deadline;
  const stage=state.stages.find(s=>s.workflowKey==='warmup')!;stage.deadline=warmup.deadline;
  state.progress.warmup={id:'warmup-submission',status:'pending_approval',jobStatus:'completed'};
  state.setSubmission({id:'warmup-submission',stageId:stage.id,status:'pending_approval',submittedAt:'2026-12-15T19:33:00Z',content:{briefId,deploymentUrl:'https://example.test',repositoryUrl:'https://github.com/example/project'}});
  await page.goto('/participant/dashboard');
  const roadmap=page.getByRole('region',{name:'Programme roadmap'});
  const card=roadmap.getByRole('listitem').filter({has:page.getByRole('heading',{name:'Team warmup',exact:true})});
  await expect(card).toContainText('Awaiting result publication');await expect(card.getByRole('timer')).toHaveCount(0);
  await expect(card.locator('time')).toHaveAttribute('datetime',warmup.deadline);
  await expect(page.getByRole('region',{name:'Team warmup',exact:true}).getByRole('timer')).toHaveCount(0);
  await expect(page.getByText('Stage 4: Team warmup',{exact:true})).toHaveCount(0);
  await page.goto('/participant/submissions');
  const step=page.getByRole('region',{name:'4. Team warmup',exact:true});
  await expect(step).toContainText('Submission received — awaiting review.');await expect(step.getByRole('timer')).toHaveCount(0);
  await page.goto('/participant/submissions/'+stage.id);
  await expect(page.getByText('Awaiting result publication',{exact:true})).toBeVisible();await expect(page.getByRole('timer')).toHaveCount(0);
  await expect(page.locator('time').first()).toHaveAttribute('datetime',warmup.deadline);
  warmup.status='changes_requested';state.setSubmission({status:'rejected'});
  await page.reload();
  await expect(page.getByRole('timer')).toContainText('overdue');
  expect(state.writes).toEqual([]);
});
