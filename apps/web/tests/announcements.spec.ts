import { test, expect, type Page, type BrowserContext } from '@playwright/test';

test.use({ timezoneId: 'Africa/Accra' });

const cohortId = '599653e3-5625-4d6b-b700-018259e3bb11';
const teamId = '7ddb2e29-bce6-42df-8355-b860524799f4';
const item = { id: '68d3cf2b-7972-440c-a943-d05ad130f3a7', title: 'Official cohort update', content: 'Please read the new programme update.', cohortId, audience: 'participant', audienceValue: null, status: 'published', isPinned: true, readCount: 0, publishedAt: '2026-12-01T12:00:00Z', createdAt: '2026-12-01T12:00:00Z', isRead: false };
async function setup(page: Page, context: BrowserContext, options: { portal?: 'participant' | 'staff' | 'mentor' | 'partner'; role?: string; fail?: boolean; empty?: boolean; total?: number; existing?: boolean; detailFail?: boolean } = {}) {
  const portal = options.portal || 'staff';
  const user = { id: 'self', email: 'synthetic@example.test', firstName: 'Synthetic', lastName: 'User', role: options.role || (portal === 'partner' ? 'organization' : portal === 'staff' ? 'program_manager' : portal), country: 'Ghana', cohortId, onboardingComplete: true, mustChangePassword: false, isActive: true, skills: [], interests: [] };
  await context.addCookies([{ name: 'auth_token', value: 'present', url: 'http://localhost:63781' }, { name: 'auth_portal', value: portal, url: 'http://localhost:63781' }]);
  await page.addInitScript(({ user, cohortId, portal }) => {
    localStorage.setItem('auth_token', 'test-token');
    localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user, token: 'test-token', portal, isAuthenticated: true }, version: 0 }));
    localStorage.setItem('acmp-staff-cohort-store', JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, cohortId, portal });
  const writes: { path: string; body: any }[] = [], reads: string[] = [], errors: string[] = [];
  let fail = !!options.fail, read = false;
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname, method = route.request().method();
    if (method !== 'GET') writes.push({ path, body: route.request().postDataJSON() });
    let data: unknown = [];
    if (path.endsWith('/auth/me') || path.endsWith('/participants/me')) data = user;
    else if (path.endsWith('/cohorts')) data = { data: [{ id: cohortId, name: 'AI Challenge', status: 'active' }], total: 1 };
    else if (path.endsWith('/announcements/audience-options')) data = { teams: [{ id: teamId, name: 'Synthetic team' }], verticals: [{ id: 'health', name: 'Health' }] };
    else if (path.endsWith('/announcements/preview')) data = { total: 3, participants: 3, mentors: 0, organizations: 0 };
    else if (path.includes('/announcements') && method === 'POST' && path.endsWith('/read')) { read = true; data = { success: true }; }
    else if (path.endsWith('/admin/announcements') && method === 'POST') data = { ...item, ...route.request().postDataJSON() };
    else if (path.endsWith('/admin/announcements') || /\/announcements\/(participant|mentor|organization)$/.test(path)) {
      if (fail) return route.fulfill({ status: 500, json: { message: 'Internal server error' } });
      reads.push(url.searchParams.get('offset') || '0');
      data = { data: options.empty ? [] : portal === 'staff' && !options.existing ? [] : [{ ...item, isRead: read }], meta: { total: options.total || (options.empty || portal === 'staff' && !options.existing ? 0 : 1), limit: 20, offset: Number(url.searchParams.get('offset') || 0) } };
    } else if (path.endsWith('/announcements/' + item.id)) {
      if (options.detailFail) return route.fulfill({ status: 404, json: { message: 'Announcement not found' } });
      data = item;
    } else if (path.endsWith('/unread-count')) data = { count: 0 };
    return route.fulfill({ json: data });
  });
  await page.goto((portal === 'partner' ? '/partners' : '/' + portal) + '/announcements');
  return { writes, reads, errors, recover: () => { fail = false; } };
}
async function fill(page: Page) {
  await page.getByRole('button', { name: 'New announcement', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill('Programme update');
  await page.getByLabel('Message', { exact: true }).fill('An official announcement for this cohort.');
}

test('staff can reach announcements from navigation and preview before explicitly publishing', async ({ page, context }) => {
  const state = await setup(page, context);
  await expect(page.getByRole('link', { name: 'Announcements', exact: true })).toBeVisible();
  await expect(page.getByText('The Announcements chat channel remains open for community conversations.')).toBeVisible();
  await fill(page);
  await page.getByRole('button', { name: 'Review announcement', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('3 recipients');
  expect(state.writes.filter(w => w.path.endsWith('/admin/announcements'))).toHaveLength(0);
  await page.getByRole('button', { name: 'Publish announcement', exact: true }).click();
  await expect.poll(() => state.writes.filter(w => w.path.endsWith('/admin/announcements')).length).toBe(1);
  expect(state.writes.find(w => w.path.endsWith('/admin/announcements'))!.body).toMatchObject({ cohortId, audience: 'participant', publishImmediately: true });
  expect(state.errors).toEqual([]);
});

test('saving a draft does not publish or schedule the message', async ({ page, context }) => {
  const state = await setup(page, context); await fill(page);
  await page.getByLabel('Schedule (optional, your local time)').fill('2020-01-01T14:30');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect.poll(() => state.writes.filter(w => w.path.endsWith('/admin/announcements')).length).toBe(1);
  const body = state.writes.find(w => w.path.endsWith('/admin/announcements'))!.body;
  expect(body.publishImmediately).toBe(false); expect(body.scheduledAt).toBeUndefined();
});

test('selected team audiences require choices and show a recipient preview', async ({ page, context }) => {
  const state = await setup(page, context); await fill(page);
  await page.getByLabel('Audience', { exact: true }).selectOption('team');
  await expect(page.getByRole('button', { name: 'Review announcement', exact: true })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Synthetic team', exact: true }).check();
  await page.getByRole('button', { name: 'Review announcement', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('3 recipients');
  expect(state.writes.find(w => w.path.endsWith('/preview'))!.body).toMatchObject({ cohortId, audience: 'team', audienceValue: [teamId] });
});

test('staff schedule a reviewed announcement with an explicit time zone', async ({ page, context }) => {
  const state = await setup(page, context); await fill(page);
  await page.getByLabel('Schedule (optional, your local time)').fill('2040-01-01T14:30');
  await page.getByRole('button', { name: 'Review announcement', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm schedule', exact: true }).click();
  await expect.poll(() => state.writes.filter(w => w.path.endsWith('/admin/announcements')).length).toBe(1);
  expect(state.writes.find(w => w.path.endsWith('/admin/announcements'))!.body).toMatchObject({ scheduledAt: '2040-01-01T14:30:00.000Z', publishImmediately: false });
});

test('published announcement audiences are locked and edits do not republish', async ({ page, context }) => {
  const state = await setup(page, context, { existing: true });
  await page.getByRole('button', { name: 'Edit ' + item.title, exact: true }).click();
  await expect(page.getByLabel('Audience', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('Schedule (optional, your local time)')).toHaveCount(0);
  await page.getByLabel('Title', { exact: true }).fill('Correction');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0].body).toEqual({ title: 'Correction', content: item.content, isPinned: true });
});

test('view-only staff can read announcements but cannot publish or edit', async ({ page, context }) => {
  await setup(page, context, { existing: true, role: 'viewer' });
  await expect(page.getByRole('button', { name: 'New announcement', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit ' + item.title, exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: item.title, exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText(item.content);
});

test('participant server errors show recovery instead of a misleading empty state', async ({ page, context }) => {
  const state = await setup(page, context, { portal: 'participant', fail: true });
  await expect(page.getByRole('alert').filter({ hasText: 'Announcements could not be loaded' })).toContainText('could not be loaded', { timeout: 15000 });
  await expect(page.getByText('No announcements yet', { exact: true })).toHaveCount(0);
  state.recover(); await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByRole('button', { name: new RegExp(item.title) })).toBeVisible();
});

test('participant reads published details, paginates and acknowledges without posting chat messages', async ({ page, context }) => {
  const state = await setup(page, context, { portal: 'participant', total: 21 });
  await page.getByRole('button', { name: new RegExp(item.title) }).click();
  await expect(page.getByRole('dialog')).toContainText(item.content);
  await expect.poll(() => state.writes.filter(w => w.path.endsWith('/read')).length).toBe(1);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect.poll(() => state.reads.includes('20')).toBe(true);
  expect(state.writes.every(w => w.path.endsWith('/read'))).toBe(true);
  expect(state.errors).toEqual([]);
});

test('notification deep links open a visible announcement and handle revoked access', async ({ page, context }) => {
  const state = await setup(page, context, { portal: 'participant', detailFail: true });
  await page.goto('/participant/announcements?id=' + item.id);
  await expect(page.getByRole('dialog')).toContainText('Announcement unavailable');
  expect(state.writes.filter(w => w.path.endsWith('/read'))).toHaveLength(0);
});

for (const portal of ['mentor', 'partner'] as const) test(`${portal} has a working official announcement feed`, async ({ page, context }) => {
  const state = await setup(page, context, { portal });
  await page.getByRole('button', { name: new RegExp(item.title) }).click();
  await expect(page.getByRole('dialog')).toContainText(item.content);
  expect(state.errors).toEqual([]);
});
