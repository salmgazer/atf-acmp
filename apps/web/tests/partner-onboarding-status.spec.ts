import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const cohortId = '318cb096-48d3-4d3b-8db6-4ef6e6c21356';
const partners = [
  { id: 'signed-in', name: 'Signed In Company', country: 'Ghana', status: 'approved', onboardingStatus: 'onboarded', lastLoginAt: '2026-12-01T11:30:00Z' },
  { id: 'awaiting', name: 'Awaiting Company', country: 'Ghana', status: 'approved', onboardingStatus: 'not_onboarded', lastLoginAt: null },
  { id: 'linked-contact', name: 'Linked Contact Company', country: 'Kenya', status: 'approved', onboardingStatus: 'onboarded', lastLoginAt: '2026-11-30T09:15:00Z' },
  { id: 'pending', name: 'Pending Company', country: 'Ghana', status: 'pending', onboardingStatus: 'not_onboarded', lastLoginAt: null },
].map(partner => ({ ...partner, email: `${partner.id}@example.test`, cohortId, isActive: true, createdAt: '2026-11-01T12:00:00Z' }));

async function setup(page: Page, context: BrowserContext, role = 'program_manager') {
  const user = { id: 'staff-test', role, email: 'staff@example.test', firstName: 'Test' };
  await context.addCookies([{ name: 'auth_token', value: 'present', url: 'http://localhost:63781' }, { name: 'auth_portal', value: 'staff', url: 'http://localhost:63781' }]);
  await page.addInitScript(({ user, cohortId }) => {
    localStorage.setItem('auth_token', 'test-token');
    localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user, token: 'test-token', portal: 'staff', isAuthenticated: true }, version: 0 }));
    localStorage.setItem('acmp-staff-cohort-store', JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, cohortId });
  const requests: URL[] = [], sent: unknown[] = [];
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    requests.push(url);
    const selected = partners.filter(partner => (!url.searchParams.get('country') || partner.country === url.searchParams.get('country'))
      && (!url.searchParams.get('onboarding') || partner.onboardingStatus === url.searchParams.get('onboarding'))
      && partner.name.toLowerCase().includes((url.searchParams.get('search') || '').toLowerCase()));
    let data: unknown = [];
    if (path.endsWith('/auth/me')) data = user;
    else if (path.endsWith('/cohorts')) data = { data: [{ id: cohortId, name: 'Partner status cohort', status: 'active', countries: ['GH', 'KE'] }], total: 1 };
    else if (path.endsWith('/organizations/statistics')) data = {
      total: selected.length, pending: selected.filter(p => p.status === 'pending').length,
      approved: selected.filter(p => p.status === 'approved').length, rejected: 0,
      onboarded: selected.filter(p => p.onboardingStatus === 'onboarded').length,
      notOnboarded: selected.filter(p => p.onboardingStatus === 'not_onboarded').length,
    };
    else if (path.endsWith('/organizations')) {
      const rows = selected.filter(p => !url.searchParams.get('status') || p.status === url.searchParams.get('status'));
      const pageNumber = Number(url.searchParams.get('page') || '1');
      const pageSize = url.searchParams.get('limit') === '500' ? 1 : 2;
      data = { data: rows.slice((pageNumber - 1) * pageSize, pageNumber * pageSize), total: rows.length, totalPages: Math.ceil(rows.length / pageSize), page: pageNumber };
    } else if (path.endsWith('/organizations/signed-in')) data = partners[0];
    else if (path.endsWith('/organizations/awaiting')) data = partners[1];
    else if (path.endsWith('/briefs')) data = { data: [], total: 0 };
    else if (path.endsWith('/resend-eligible-invites')) {
      sent.push(route.request().postDataJSON());
      data = { id: 'onboarding-batch', state: 'queued', total: 1, processed: 0, sent: 0, failed: 0, skipped: 0, failures: [] };
    } else if (path.endsWith('/invite-resends/onboarding-batch')) data = { id: 'onboarding-batch', state: 'completed', total: 1, processed: 1, sent: 1, failed: 0, skipped: 0, failures: [] };
    await route.fulfill({ json: data });
  });
  await page.goto('/staff/partners');
  await expect(page.getByRole('link', { name: 'Signed In Company', exact: true })).toBeVisible();
  return { requests, sent };
}

async function onboarding(page: Page, value: string) {
  if (!await page.getByRole('combobox', { name: 'Filter partners by onboarding' }).isVisible()) await page.getByRole('button', { name: /Filters/ }).click();
  await page.getByRole('combobox', { name: 'Filter partners by onboarding' }).click();
  await page.getByRole('option', { name: value, exact: true }).click();
}

test('separates approval from onboarding, shows last sign-in and aggregate counts', async ({ page, context }) => {
  await setup(page, context);
  await expect(page.getByRole('columnheader', { name: 'Onboarding', exact: true })).toBeVisible();
  const signed = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'Signed In Company', exact: true }) });
  await expect(signed.getByText('Onboarded', { exact: true })).toBeVisible();
  await expect(signed.getByText('Last sign-in: 2026-12-01 11:30 UTC')).toBeVisible();
  const awaiting = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'Awaiting Company', exact: true }) });
  await expect(awaiting.getByText('Approved', { exact: true })).toBeVisible();
  await expect(awaiting.getByText('Not yet onboarded', { exact: true })).toBeVisible();
  await expect(page.getByText('Onboarded', { exact: true }).first().locator('..')).toHaveText('Onboarded2');
  await expect(page.getByText('Not yet onboarded', { exact: true }).first().locator('..')).toHaveText('Not yet onboarded2');
});

test('filter resets selection and pagination, combines with country/status/search and clears', async ({ page, context }) => {
  const { requests } = await setup(page, context);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Select Linked Contact Company', exact: true }).check();
  await onboarding(page, 'Not yet onboarded');
  await expect(page.getByText('1 selected on this page')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Awaiting Company', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Pending Company', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Approved', exact: true }).click();
  await page.getByRole('combobox', { name: 'Filter partners by country' }).click();
  await page.getByRole('option', { name: 'Ghana', exact: true }).click();
  await page.getByPlaceholder('Search partners...').fill('Awaiting');
  await expect(page.getByRole('link', { name: 'Awaiting Company', exact: true })).toBeVisible();
  await expect.poll(() => requests.some(url => url.pathname.endsWith('/organizations') && url.searchParams.get('onboarding') === 'not_onboarded' && url.searchParams.get('status') === 'approved' && url.searchParams.get('country') === 'Ghana' && url.searchParams.get('search') === 'Awaiting' && url.searchParams.get('page') === '1')).toBe(true);
  await expect.poll(() => requests.some(url => url.pathname.endsWith('/statistics') && url.searchParams.get('onboarding') === 'not_onboarded')).toBe(true);
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Filter partners by onboarding' })).toHaveText('All onboarding statuses');
});

test('filtered CSV export includes onboarding and sign-in data across all matching pages', async ({ page, context }) => {
  const { requests } = await setup(page, context);
  await onboarding(page, 'Onboarded');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV', exact: true }).click();
  const csv = await readFile((await (await download).path())!, 'utf8');
  expect(csv).toContain('Onboarding,Last Sign-in (UTC)');
  expect(csv).toContain('Signed In Company');
  expect(csv).toContain('Linked Contact Company');
  expect(csv).toContain('2026-12-01T11:30:00Z');
  expect(csv).not.toContain('Awaiting Company');
  const exports = requests.filter(url => url.pathname.endsWith('/organizations') && url.searchParams.get('limit') === '500');
  expect(exports.map(url => url.searchParams.get('page'))).toEqual(['1', '2']);
  expect(exports.every(url => url.searchParams.get('onboarding') === 'onboarded' && url.searchParams.get('cohortId') === cohortId)).toBe(true);
});

test('bulk invitations respect the onboarding filter', async ({ page, context }) => {
  const { sent } = await setup(page, context);
  await onboarding(page, 'Not yet onboarded');
  await page.getByRole('button', { name: 'Resend approved invites', exact: true }).click();
  await page.getByRole('button', { name: 'Send invitations', exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ cohortId, onboarding: 'not_onboarded' });
});

test('partner details explain onboarding and show UTC sign-in history', async ({ page, context }) => {
  await setup(page, context);
  await page.getByRole('link', { name: 'Signed In Company', exact: true }).click();
  await expect(page).toHaveURL(/\/staff\/partners\/signed-in$/);
  await expect(page.getByRole('heading', { name: 'Partner Details', exact: true })).toBeVisible();
  await expect(page.getByText('Onboarded', { exact: true })).toBeVisible();
  await expect(page.getByText('Last sign-in: 2026-12-01 11:30 UTC')).toBeVisible();
  await expect(page.getByText('Onboarded means a company contact has successfully signed in to the partner portal.')).toBeVisible();
});

test('read-only staff can review onboarding without gaining management actions', async ({ page, context }) => {
  await setup(page, context, 'viewer');
  await onboarding(page, 'Not yet onboarded');
  await expect(page.getByRole('link', { name: 'Awaiting Company', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Resend approved invites', exact: true })).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
});
