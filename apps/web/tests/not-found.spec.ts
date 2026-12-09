import { test, expect, type Page } from '@playwright/test';

const errors = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => { const list: string[] = []; errors.set(page, list); page.on('pageerror', error => list.push(error.message)); });
test.afterEach(({ page }) => { expect(errors.get(page)).toEqual([]); });

test('an unknown public URL has a branded 404 and a working home link', async ({ page }) => {
  await page.route('**/*onesignal*', route => route.abort());
  const response = await page.goto('/this-page-does-not-exist');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Page not found', exact: true })).toBeVisible();
  await expect(page.getByText('Error 404', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Contact support', exact: true })).toHaveAttribute('href', 'mailto:support@atfchallenge.org');
  await page.getByRole('link', { name: 'Back to home', exact: true }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Choose Your Portal', exact: true })).toBeVisible();
});

test('the error and home navigation are available without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    const response = await page.goto('/unknown-page');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Page not found', exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Back to home', exact: true }).click();
    await expect(page).toHaveURL('/');
  } finally { await context.close(); }
});

for (const theme of ['light', 'dark']) test(`the 404 fits a mobile screen in ${theme} mode`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(theme => localStorage.setItem('theme', theme), theme);
  await page.route('**/*onesignal*', route => route.abort());
  await page.goto('/missing-page');
  await expect(page.getByRole('heading', { name: 'Page not found', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveClass(new RegExp(theme));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByRole('link', { name: 'Back to home', exact: true })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath(`not-found-mobile-${theme}.png`) });
});

for (const entry of [
  { portal: 'staff', base: '/staff', role: 'viewer' },
  { portal: 'participant', base: '/participant', role: 'participant' },
  { portal: 'partner', base: '/partners', role: 'organization' },
  { portal: 'mentor', base: '/mentor', role: 'mentor' },
]) test(`a signed-in ${entry.portal} user gets the same 404 and can return to their dashboard`, async ({ context, page }) => {
  const user = { id: 'synthetic-user', email: 'synthetic@example.test', firstName: 'Synthetic', lastName: 'User', role: entry.role, onboardingComplete: true, mustChangePassword: false, cohortId: 'synthetic-cohort', skills: [], interests: [] };
  await context.addCookies([{ name: 'auth_token', value: 'present', url: 'http://localhost:63781' }, { name: 'auth_portal', value: entry.portal, url: 'http://localhost:63781' }]);
  await page.addInitScript(({ user, portal }) => {
    localStorage.setItem('auth_token', 'synthetic-access');
    localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user, portal, token: 'synthetic-access', isAuthenticated: true }, version: 0 }));
  }, { user, portal: entry.portal });
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*onesignal*', route => route.abort());
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown = [];
    if (path.endsWith('/auth/me') || path.endsWith('/participants/me') || path.endsWith('/mentor-portal/me')) data = user;
    else if (path.endsWith('/cohorts') || path.endsWith('/briefs')) data = { data: [], total: 0 };
    else if (path.endsWith('/organizations/me')) data = { id: 'synthetic-org', name: 'Synthetic Partner' };
    else if (path.includes('/teams/my/')) data = null;
    else if (path.endsWith('/unread-count')) data = { count: 0 };
    await route.fulfill({ json: data });
  });
  const response = await page.goto(`${entry.base}/this-page-does-not-exist`);
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Page not found', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Back to home', exact: true }).click();
  await expect(page).toHaveURL(`${entry.base}/dashboard`);
});
