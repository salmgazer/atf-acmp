import { test, expect, type Page, type BrowserContext } from '@playwright/test';

const cohortId = '599653e3-5625-4d6b-b700-018259e3bb11';
const otherId = '22222222-2222-4222-8222-222222222222';
const cohorts = [{ id: cohortId, name: 'Requested cohort', status: 'active' }, { id: otherId, name: 'Other cohort', status: 'active' }];
const preview = {
  previewId: "d8483703-bdde-4ee7-8544-d71774f1d8da", policyVersion: "partner-only-brief-assignment-v3",
  cohortId, cohortName: 'Requested cohort', generatedAt: '2026-12-01T12:00:00Z', configUsed: {}, warnings: [], unmatchedTeamIds: [],
  statistics: { totalTeams: 1, matchedTeams: 1, unmatchedTeams: 0, totalBriefs: 1, briefsWithTeams: 1, briefsAtCapacity: 0, averageScore: 80, firstChoicePercentage: 100, topThreePercentage: 100, matchedToRankedBrief: 1, matchedToUnrankedBrief: 0 },
  matches: [{ teamId: 'team', teamName: 'Eligible partner team', briefId: 'brief', briefTitle: 'Partner brief', organizationName: 'Example partner', score: 80, rankPosition: 1, verticalMatch: true, skillOverlap: 0, scoreBreakdown: { rankingScore: 80, verticalScore: 0, skillScore: 0 } }],
};
type Mode = 'empty' | 'no-content' | 'null' | 'valid' | 'missing-statistics' | 'invalid-date' | 'missing-factors' | 'legacy-policy' | 'unknown-policy';

async function setup(page: Page, context: BrowserContext, options: { mode?: Mode; fail?: string; holdStatus?: boolean; emptyLists?: boolean; badRun?: boolean } = {}) {
  const user = { id: 'staff', email: 'staff@example.test', firstName: 'Example', lastName: 'Staff', role: 'program_manager' };
  const errors: string[] = [], writes: { method: string; path: string }[] = [], reads: string[] = [];
  let mode: Mode = options.mode || 'empty', failure = options.fail, assigned = false;
  let releaseStatus!: () => void;
  const heldStatus = options.holdStatus ? new Promise<void>(resolve => { releaseStatus = resolve; }) : Promise.resolve();
  await context.addCookies([{ name: 'auth_token', value: 'present', url: 'http://localhost:63781' }, { name: 'auth_portal', value: 'staff', url: 'http://localhost:63781' }]);
  await page.addInitScript(({ user, otherId }) => {
    localStorage.setItem('auth_token', 'synthetic');
    localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user, token: 'synthetic', portal: 'staff', isAuthenticated: true }, version: 0 }));
    localStorage.setItem('acmp-staff-cohort-store', JSON.stringify({ state: { globalCohortId: otherId }, version: 0 }));
  }, { user, otherId });
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket(/socket\.io/, socket => socket.close());
  await page.route('**/*onesignal*', route => route.abort());
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname, method = request.method();
    if (path.includes('/matching/')) {
      if (method === 'GET') reads.push(path); else writes.push({ method, path });
      if (failure && path.endsWith('/' + failure)) { await route.fulfill({ status: 503, json: { message: 'Please retry shortly' } }); return; }
    }
    let data: unknown = [];
    if (path.endsWith('/auth/me')) data = user;
    else if (path.endsWith('/cohorts')) data = { data: cohorts, total: 2, totalPages: 1 };
    else if (path.endsWith('/matching/preview')) {
      if (mode === 'empty' || mode === 'no-content') { await route.fulfill({ status: mode === 'empty' ? 200 : 204, body: '' }); return; }
      data = mode === 'null' ? null : mode === 'missing-statistics' ? {} : mode === 'invalid-date' ? { ...preview, generatedAt: 'invalid' } : mode === 'missing-factors' ? { ...preview, matches: [{ ...preview.matches[0], scoreBreakdown: null }] } : mode === 'legacy-policy' ? { ...preview, policyVersion: 'brief-assignment-v2' } : mode === 'unknown-policy' ? { ...preview, policyVersion: 'unknown-future-policy' } : preview;
    } else if (path.endsWith('/matching/brief-capacities')) {
      if (options.emptyLists) { await route.fulfill({ status: 200, body: '' }); return; }
      data = [{ briefId: 'brief', briefTitle: 'Partner brief', organizationName: 'Example partner', maxTeams: 5, currentTeams: 0, previewTeams: 0, availableSlots: 5 }];
    } else if (path.endsWith('/matching/team-status')) {
      await heldStatus;
      if (options.emptyLists) { await route.fulfill({ status: 200, body: '' }); return; }
      data = [{ teamId: 'team', teamName: 'Eligible partner team', memberCount: 3, hasPreferences: true, briefPreference: 'partner', currentBriefId: assigned ? 'brief' : null }, { teamId: 'own', memberCount: 3, hasPreferences: true, briefPreference: 'own', currentBriefId: null }, { teamId: 'assigned', memberCount: 3, hasPreferences: true, briefPreference: 'partner', currentBriefId: 'existing' }];
    } else if (path.endsWith('/matching/run')) { mode = 'valid'; data = options.badRun ? {} : preview; }
    else if (path.endsWith('/matching/finalize')) { assigned = true; mode = 'empty'; data = { assignedCount: 1, errors: [] }; }
    else if (path.endsWith('/unread-count')) data = { count: 0 };
    await route.fulfill({ json: data });
  });
  await page.goto(`/staff/matching?cohortId=${cohortId}`);
  return { errors, writes, reads, recover: () => { failure = undefined; mode = 'empty'; }, releaseStatus: () => releaseStatus() };
}

for (const mode of ['empty', 'no-content', 'null'] as const) {
  test(`a ${mode} preview response opens the assignment page without a crash or assignments`, async ({ page, context }) => {
    const state = await setup(page, context, { mode });
    await expect(page.getByRole('heading', { name: 'Partner Brief Assignment', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run Matching', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Finalize Assignments', exact: true })).toHaveCount(0);
    await expect(page.getByRole('combobox').filter({ hasText: 'Requested cohort' })).toBeVisible();
    expect(state.reads.length).toBeGreaterThanOrEqual(3);
    expect(state.reads.every(path => path.includes(cohortId))).toBe(true);
    expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
  });
}

test('empty capacity and team responses show zero eligibility and keep matching disabled', async ({ page, context }) => {
  const state = await setup(page, context, { emptyLists: true });
  await expect(page.getByRole('status').filter({ hasText: 'Loading brief assignment data' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Partner Brief Assignment', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run Matching', exact: true })).toBeDisabled();
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

for (const fail of ['preview', 'brief-capacities', 'team-status']) {
  test(`a failed ${fail} request is retryable and cannot trigger matching or finalization`, async ({ page, context }) => {
    const state = await setup(page, context, { fail });
    await expect(page.getByRole('alert').filter({ hasText: 'Could not load brief assignment data' })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Run Matching', exact: true })).toBeDisabled();
    expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
    state.recover();
    await page.getByRole('button', { name: 'Retry assignment data', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Run Matching', exact: true })).toBeEnabled();
    await expect(page.getByRole('alert').filter({ hasText: 'Could not load brief assignment data' })).toHaveCount(0);
  });
}

for (const mode of ['missing-statistics', 'invalid-date', 'missing-factors', 'legacy-policy', 'unknown-policy'] as const) {
  test(`a ${mode} preview reports an error rather than crashing or enabling assignment`, async ({ page, context }) => {
    const state = await setup(page, context, { mode });
    await expect(page.getByRole('alert').filter({ hasText: 'assignment preview response is invalid' })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Run Matching', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Finalize Assignments', exact: true })).toHaveCount(0);
    expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
    state.recover(); await page.getByRole('button', { name: 'Retry assignment data', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Run Matching', exact: true })).toBeEnabled();
  });
}

test('a saved preview cannot be finalized until the cohort eligibility data finishes loading', async ({ page, context }) => {
  const state = await setup(page, context, { mode: 'valid', holdStatus: true });
  await expect(page.getByRole('button', { name: 'Finalize Assignments', exact: true })).toBeDisabled();
  await expect(page.getByRole('status').filter({ hasText: 'Loading brief assignment data' })).toBeVisible();
  state.releaseStatus();
  await expect(page.getByRole('button', { name: 'Finalize Assignments', exact: true })).toBeEnabled();
  await expect(page.getByRole('cell', { name: 'Eligible partner team', exact: true })).toBeVisible();
  expect(state.errors).toEqual([]); expect(state.writes).toEqual([]);
});

test('a valid run previews and explicitly confirms partner assignments without calling team formation', async ({ page, context }) => {
  const state = await setup(page, context);
  await page.getByRole('button', { name: 'Run Matching', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'Eligible partner team', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Finalize Assignments', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Finalize Matching', exact: true });
  await expect(confirmation).toContainText('assign briefs to 1 teams');
  await confirmation.getByRole('button', { name: 'Confirm & Assign', exact: true }).click();
  await expect(confirmation).toHaveCount(0);
  expect(state.writes).toEqual([{ method: 'POST', path: `/api/admin/cohorts/${cohortId}/matching/run` }, { method: 'POST', path: `/api/admin/cohorts/${cohortId}/matching/finalize` }]);
  expect(state.errors).toEqual([]);
});

test('a malformed run response never becomes a finalizable preview', async ({ page, context }) => {
  const state = await setup(page, context, { badRun: true });
  await page.getByRole('button', { name: 'Run Matching', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Run Matching', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Finalize Assignments', exact: true })).toHaveCount(0);
  expect(state.writes).toHaveLength(1); expect(state.errors).toEqual([]);
});
