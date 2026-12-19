import { test, expect, type Page, type BrowserContext } from '@playwright/test';

const origin = 'http://localhost:63781';
const participant = { id: 'loading-participant', participantId: 'SYNTHETIC-LOADING', email: 'loading@example.test', role: 'participant', firstName: 'Loading', lastName: 'Test', country: 'Ghana', cohortId: 'loading-cohort', cohort: { countries: ['Ghana'], deadlines: { teamFormationEnd: '2040-01-01T23:59:00Z' } }, onboardingComplete: true, mustChangePassword: false, skills: [], interests: [] };
const progress = { team: null, canEdit: false, canSubmitOwnBrief: false, steps: ['team', 'problem', 'proposal', 'warmup', 'evaluation', 'build'].map((key, index) => ({ key, number: index + 1, name: key, completed: false, status: index ? 'locked' : 'available' })) };

async function setup(page: Page, context: BrowserContext) {
  await page.setViewportSize({ width: 390, height: 844 });
  await context.addCookies([{ name: 'auth_token', value: 'present', url: origin }, { name: 'auth_portal', value: 'participant', url: origin }]);
  await page.addInitScript(user => {
    if (sessionStorage.getItem('loading-test-seeded')) return;
    sessionStorage.setItem('loading-test-seeded', 'yes');
    localStorage.setItem('theme', 'dark');
    localStorage.setItem('auth_token', 'synthetic-access');
    localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user, token: 'synthetic-access', portal: 'participant', isAuthenticated: true }, version: 0 }));
  }, participant);
  await page.route('**/*onesignal*', route => route.abort());
  await page.routeWebSocket(/socket\.io/, socket => socket.close());
  const staffCohortRequests: string[] = [];
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/cohorts/loading-cohort') {
      staffCohortRequests.push(path);
      return route.fulfill({ status: 403, json: { message: 'Staff only' } });
    }
    if (path.endsWith('/participants/me') || path.endsWith('/auth/me')) return route.fulfill({ json: participant });
    if (path.endsWith('/team-workflow')) return route.fulfill({ json: progress });
    if (path.includes('/teams/my/')) return route.fulfill({ json: null });
    if (path.endsWith('/count') || path.endsWith('/unread-count')) return route.fulfill({ json: { count: 0 } });
    return route.fulfill({ json: [] });
  });
  return { staffCohortRequests };
}

test('a temporary profile failure shows recovery controls and retries without changing the session', async ({ page, context }) => {
  const state = await setup(page, context);
  let unavailable = true;
  await page.route('**/api/participants/me', route => unavailable ? route.fulfill({ status: 503, json: { message: 'Temporary profile failure' } }) : route.fallback());
  await page.goto('/participant/dashboard');
  await expect(page.getByRole('heading', { name: 'We couldn’t load your profile' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('auth_token'))).toBe('synthetic-access');
  await expect(page.locator('svg.animate-spin')).toHaveCount(0);
  unavailable = false;
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, Loading', exact: true })).toBeVisible();
  await expect(page.getByText('2040-01-01 23:59 UTC', { exact: true })).toBeVisible();
  expect(state.staffCohortRequests).toEqual([]);
});

test('an empty profile cannot leave a participant on an endless onboarding spinner', async ({ page, context }) => {
  await setup(page, context);
  await page.route('**/api/participants/me', route => route.fulfill({ json: null }));
  await page.goto('/participant/dashboard');
  await expect(page.getByRole('heading', { name: 'We couldn’t load your profile' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to sign in' }).click();
  await expect(page).toHaveURL(/\/participant\/login$/);
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('auth_token'))).toBeNull();
});

test('a slow profile request offers an escape and still completes if the connection recovers', async ({ page, context }) => {
  await setup(page, context);
  await page.clock.install();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/participants/me', async route => { await gate; await route.fulfill({ json: participant }); });
  await page.goto('/participant/dashboard');
  await expect(page.getByRole('status')).toContainText('Loading your dashboard');
  await page.clock.fastForward(13000);
  await expect(page.getByText('This is taking longer than expected.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload page' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to sign in' })).toBeVisible();
  release();
  await expect(page.getByRole('heading', { name: 'Welcome, Loading', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload page' })).toHaveCount(0);
});

test('an unresponsive session refresh times out and returns to sign in', async ({ page, context }) => {
  test.setTimeout(50000);
  await setup(page, context);
  await page.route('**/api/participants/me', route => route.fulfill({ status: 401, json: { message: 'Expired access token' } }));
  await page.route('**/api/auth/refresh', () => new Promise<void>(() => {}));
  await page.goto('/participant/dashboard');
  await expect(page).toHaveURL(/\/participant\/login$/, { timeout: 40000 });
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
});

test('saved browser storage outliving its cookies restores the marker and loads the dashboard', async ({ page, context }) => {
  await setup(page, context);
  await context.clearCookies();
  await page.goto('/participant/login');
  await expect(page.getByRole('heading', { name: 'Welcome, Loading', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/participant\/dashboard$/);
  expect((await context.cookies()).some(cookie => cookie.name === 'auth_token' && cookie.value === 'present')).toBe(true);
});

test('expired cookies and an expired saved session reach sign in instead of looping', async ({ page, context }) => {
  await setup(page, context);
  await context.clearCookies();
  await page.route('**/api/participants/me', route => route.fulfill({ status: 401, json: { message: 'Expired session' } }));
  await page.route('**/api/auth/refresh', route => route.fulfill({ status: 401, json: { message: 'Session credential is missing' } }));
  await page.goto('/participant/login');
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/participant\/login$/);
  expect(await page.evaluate(() => localStorage.getItem('auth_token'))).toBeNull();
});

test('blocked browser cookies discard a saved session and display sign in', async ({ page, context }) => {
  await setup(page, context);
  await context.clearCookies();
  await page.addInitScript(() => Object.defineProperty(document, 'cookie', { configurable: true, get: () => '', set: () => {} }));
  await page.goto('/participant/login');
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/participant\/login$/);
  expect(await page.evaluate(() => localStorage.getItem('auth_token'))).toBeNull();
});
