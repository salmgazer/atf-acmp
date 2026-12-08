import { test, expect, type Page } from '@playwright/test';

const origin = 'http://localhost:63781';
const portals = [
  { portal: 'staff', base: '/staff', role: 'super_admin', password: true },
  { portal: 'participant', base: '/participant', role: 'participant', password: true },
  { portal: 'partner', base: '/partners', role: 'organization', password: false },
  { portal: 'mentor', base: '/mentor', role: 'mentor', password: false },
] as const;
type Entry = typeof portals[number];
const errors = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => { const list: string[] = []; errors.set(page, list); page.on('pageerror', error => list.push(error.message)); });
test.afterEach(({ page }) => { expect(errors.get(page)).toEqual([]); });

async function backend(page: Page, entry: Entry) {
  const user = { id: 'synthetic-user', email: 'synthetic@example.test', firstName: 'Synthetic', lastName: 'User', role: entry.role, onboardingComplete: true, mustChangePassword: false, participantId: 'FAKE-USER', cohortId: 'synthetic-cohort', country: 'Ghana', skills: [], interests: [] };
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*onesignal*', route => route.abort());
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown = [];
    if (path.endsWith('/auth/login') || path.endsWith('/auth/verify-code')) data = { user, accessToken: 'synthetic-access', expiresIn: 3600 };
    else if (path.endsWith('/auth/me') || path.endsWith('/participants/me') || path.endsWith('/mentor-portal/me')) data = user;
    else if (path.endsWith('/setup/status')) data = { isSetupComplete: true };
    else if (path.endsWith('/organizations/me')) data = { id: 'synthetic-org', name: 'Synthetic Partner', cohortId: 'synthetic-cohort' };
    else if (path.endsWith('/cohorts') || path.endsWith('/briefs')) data = { data: [], total: 0, page: 1, totalPages: 1 };
    else if (path.includes('/teams/my/')) data = null;
    else if (path.endsWith('/unread-count')) data = { count: 0 };
    await route.fulfill({ json: data });
  });
  return user;
}

async function login(page: Page, entry: Entry) {
  await page.locator('input[type=email]').fill('synthetic@example.test');
  if (entry.password) {
    await page.locator('input[type=password]').fill('Synthetic-password-123!');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  } else {
    await page.getByRole('button', { name: 'Continue with Email', exact: true }).click();
    await page.getByLabel('Verification Code', { exact: true }).fill('123456');
    await page.getByRole('button', { name: 'Verify Code', exact: true }).click();
  }
}

for (const entry of portals) {
  test(`${entry.portal}: opening the root then signing in reaches the dashboard`, async ({ page }) => {
    await backend(page, entry);
    const response = await page.goto(entry.base);
    expect(response?.status()).toBe(200);
    expect(new URL(page.url()).pathname).toBe(`${entry.base}/login`);
    expect(new URL(page.url()).searchParams.get('returnTo')).toBe(entry.base);
    await login(page, entry);
    await expect(page).toHaveURL(`${entry.base}/dashboard`);
    await expect(page.getByText('This page could not be found.')).toHaveCount(0);
    await expect(page.locator('main')).toBeVisible();
  });

  test(`${entry.portal}: old root return links with trailing slashes resolve to the dashboard`, async ({ page }) => {
    await backend(page, entry);
    const returnTo = `${entry.base}/?view=recent#top`;
    await page.goto(`${entry.base}/login?returnTo=${encodeURIComponent(returnTo)}`);
    await login(page, entry);
    await expect(page).toHaveURL(`${entry.base}/dashboard?view=recent#top`);
  });

  test(`${entry.portal}: sign-in preserves an inner page and its query parameters`, async ({ page }) => {
    await backend(page, entry);
    await page.goto(`${entry.base}/dashboard?view=recent`);
    await expect(page).toHaveURL(new RegExp(`${entry.base}/login\\?`));
    expect(new URL(page.url()).searchParams.get('returnTo')).toBe(`${entry.base}/dashboard?view=recent`);
    await login(page, entry);
    await expect(page).toHaveURL(`${entry.base}/dashboard?view=recent`);
  });

  test(`${entry.portal}: an authenticated root request redirects before rendering a missing page`, async ({ context }) => {
    await context.addCookies([{ name: 'auth_token', value: 'present', url: origin }, { name: 'auth_portal', value: entry.portal, url: origin }]);
    for (const suffix of ['', '/', '?view=recent']) {
      const response = await context.request.get(entry.base + suffix, { maxRedirects: 0 });
      expect([307, 308]).toContain(response.status());
      const target = new URL(response.headers().location, origin);
      if (suffix === '/') {
        expect([entry.base, entry.base + '/dashboard']).toContain(target.pathname);
      } else {
        expect(target.pathname).toBe(entry.base + '/dashboard');
        expect(target.search).toBe(suffix);
      }
    }
  });

  for (const target of ['https://outside.example.test/', '//outside.example.test/', '/another-portal/dashboard']) test(`${entry.portal}: rejects an out-of-portal return address ${target}`, async ({ page }) => {
    await backend(page, entry);
    await page.goto(`${entry.base}/login?returnTo=${encodeURIComponent(target)}`);
    await login(page, entry);
    await expect(page).toHaveURL(`${entry.base}/dashboard`);
    expect(new URL(page.url()).origin).toBe(origin);
  });
}

test('unrelated path prefixes are not mistaken for portal routes', async ({ request }) => {
  for (const path of ['/staffing', '/participants-extra', '/partnerships', '/mentorship']) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status()).toBe(404); expect(response.headers().location).toBeUndefined();
  }
});
