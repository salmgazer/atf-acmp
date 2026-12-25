import { test, expect, type Page, type BrowserContext } from '@playwright/test';

const cohortId = '599653e3-5625-4d6b-b700-018259e3bb11';
const briefId = '4385a3bb-933d-425b-b24f-4ad9348664c7';
const verticalId = 'dfa58335-5c4b-4639-b6c5-9aece205aaee';
async function setup(page: Page, context: BrowserContext, options: { role?: string; source?: string; status?: string; conflict?: boolean; verticalFailure?: boolean } = {}) {
  const user = { id: 'staff', email: 'synthetic@example.test', role: options.role || 'evaluator', firstName: 'Synthetic', lastName: 'Lead' };
  let brief = { id: briefId, cohortId, source: options.source || 'partner', status: options.status || 'approved', title: 'Legacy approved partner brief', description: 'Imported description', problemStatement: '', expectedOutcomes: '', tags: ['existing'], imageUrls: [], teamsCount: 3, maxTeams: 25, revisionCount: 0, currentVersion: 1, organizationId: 'partner', organization: { id: 'partner', name: 'Synthetic partner' }, createdAt: '2026-12-01T12:00:00Z', approvedAt: '2026-12-02T12:00:00Z', verticalId: undefined as string | undefined, vertical: undefined as { id: string; name: string } | undefined };
  const writes: any[] = [], errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.addCookies([{ name: 'auth_token', value: 'present', url: 'http://localhost:63781' }, { name: 'auth_portal', value: 'staff', url: 'http://localhost:63781' }]);
  await page.addInitScript(({ user, cohortId }) => {
    localStorage.setItem('auth_token', 'test-token');
    localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user, token: 'test-token', portal: 'staff', isAuthenticated: true }, version: 0 }));
    localStorage.setItem('acmp-staff-cohort-store', JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, cohortId });
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*onesignal*', route => route.abort());
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    let data: unknown = [];
    if (path.endsWith('/auth/me')) data = user;
    else if (path.endsWith('/cohorts')) data = { data: [{ id: cohortId, name: 'Synthetic cohort', status: 'active' }], total: 1 };
    else if (path.endsWith('/classification')) {
      writes.push(request.postDataJSON());
      if (options.conflict) return route.fulfill({ status: 409, json: { message: 'This brief has changed. Refresh the page and review its classification before saving again.' } });
      const payload = request.postDataJSON();
      brief = { ...brief, verticalId: payload.verticalId, vertical: { id: verticalId, name: 'Education' }, tags: payload.tags, currentVersion: 2 };
      data = brief;
    } else if (path.endsWith('/admin/team-workflow/briefs/' + briefId)) data = { answers: {}, fileUrls: [], minimumConsultations: 3, suitabilityWarnings: [], history: [] };
    else if (path.endsWith('/briefs/' + briefId)) data = brief;
    else if (path.endsWith('/briefs/verticals/' + cohortId)) {
      if (options.verticalFailure) return route.fulfill({ status: 503, json: { message: 'Unavailable' } });
      data = [{ id: verticalId, name: 'Education', cohortId, isActive: true, briefCap: 10, briefCount: 0 }];
    } else if (path.endsWith('/teams')) data = { data: [{ id: 'assigned-team', name: 'Existing assigned team', members: [], createdAt: '2026-12-01T12:00:00Z' }], total: 1, totalPages: 1 };
    else if (path.endsWith('/events')) data = { canManage: false, events: [] };
    else if (path.endsWith('/unread-count')) data = { count: 0 };
    return route.fulfill({ json: data });
  });
  await page.goto('/staff/briefs/' + briefId);
  return { writes, errors };
}

for (const role of ['evaluator', 'program_manager', 'super_admin']) test(`${role} corrects an approved legacy brief without reopening its approval`, async ({ page, context }) => {
  const state = await setup(page, context, { role });
  await page.getByRole('button', { name: 'Edit vertical & tags', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Approval and existing team assignments are kept');
  await dialog.getByRole('combobox', { name: 'Vertical', exact: true }).click();
  await page.getByRole('option', { name: 'Education', exact: true }).click();
  await dialog.getByLabel('Matching tags', { exact: true }).fill('Education, schools');
  await dialog.getByLabel('Edit note (optional)', { exact: true }).fill('Corrected imported sector');
  await dialog.getByRole('button', { name: 'Save classification', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0]).toEqual({ verticalId, expectedVersion: 1, tags: ['Education', 'schools'], comment: 'Corrected imported sector' });
  await expect(page.getByRole('region', { name: 'Matching classification', exact: true })).toContainText('Education');
  await expect(page.getByRole('heading', { name: 'Legacy approved partner brief', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Existing assigned team', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Matching classification', exact: true })).toContainText('Education');
  expect(state.errors).toEqual([]);
});

test('viewers cannot edit and team briefs never expose the partner classification editor', async ({ page, context }) => {
  await setup(page, context, { role: 'viewer' });
  await expect(page.getByRole('heading', { name: 'Legacy approved partner brief', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit vertical & tags', exact: true })).toHaveCount(0);
});

for (const options of [{ source: 'team', status: 'approved' }, { source: 'partner', status: 'draft' }, { source: 'partner', status: 'revision_requested' }]) test(`${options.source} ${options.status} briefs use their existing review workflow`, async ({ page, context }) => {
  const state = await setup(page, context, options);
  await expect(page.getByRole('heading', { name: 'Legacy approved partner brief', exact: true })).toBeVisible();
  if (options.source === 'team') await expect(page.getByRole('heading', { name: 'Team brief review', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit vertical & tags', exact: true })).toHaveCount(0);
  expect(state.errors).toEqual([]);
});

test('concurrent-edit errors retain input and do not silently overwrite a newer brief', async ({ page, context }) => {
  const state = await setup(page, context, { conflict: true });
  await page.getByRole('button', { name: 'Edit vertical & tags', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Vertical', exact: true }).click();
  await page.getByRole('option', { name: 'Education', exact: true }).click();
  await dialog.getByLabel('Matching tags', { exact: true }).fill('preserved draft');
  await dialog.getByRole('button', { name: 'Save classification', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Refresh the page');
  await expect(dialog.getByLabel('Matching tags', { exact: true })).toHaveValue('preserved draft');
  expect(state.writes).toHaveLength(1);
});

test('mobile classification form fits the viewport and cannot save before loading a valid vertical', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page, context, { verticalFailure: true });
  await page.getByRole('button', { name: 'Edit vertical & tags', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Save classification', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
