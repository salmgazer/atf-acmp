import { test, expect, type Page, type BrowserContext } from '@playwright/test';

const assignedId = 'assigned-brief';
const title = 'An assigned problem with a full title that the team needs to read';
async function setup(page: Page, context: BrowserContext, options: { member?: boolean; own?: boolean; unassigned?: boolean; failSummary?: boolean } = {}) {
  const user = { id: 'self', participantId: 'EXAMPLE-SELF', firstName: 'Example', lastName: 'Member', email: 'self@example.test', role: 'participant', country: 'Ghana', cohortId: 'cohort', onboardingComplete: true, mustChangePassword: false, skills: [], interests: [] };
  const brief = { id: assignedId, title, source: options.own ? 'team' : 'partner', submittedByTeamId: options.own ? 'team' : null, shareWithTeams: false, cohortId: 'cohort', status: 'approved', problemCountry: 'Ghana', description: 'Full assigned problem description.', problemStatement: 'The full problem statement.', expectedOutcomes: 'The expected result.', imageUrls: [], tags: [], maxTeams: 1, teamsCount: 1, vertical: { id: 'health', name: 'Health' } };
  const other = { ...brief, id: 'other-brief', title: 'Another available problem', source: 'partner', vertical: { id: 'agriculture', name: 'Agriculture' }, maxTeams: 25, teamsCount: 0 };
  const team = { id: 'team', name: 'Example team', cohortId: 'cohort', briefId: options.unassigned ? null : assignedId, brief: options.unassigned ? null : { id: assignedId, title }, members: [{ participantId: 'self', status: 'confirmed', role: options.member ? 'member' : 'lead', participant: user }] };
  const writes: string[] = [];
  await context.addCookies([{ name: 'auth_token', value: 'present', url: 'http://localhost:63781' }, { name: 'auth_portal', value: 'participant', url: 'http://localhost:63781' }]);
  await page.addInitScript(user => {
    localStorage.setItem('auth_token', 'test-token');
    localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user, token: 'test-token', portal: 'participant', isAuthenticated: true }, version: 0 }));
  }, user);
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*onesignal*', route => route.abort());
  await page.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    if (request.method() !== 'GET') writes.push(path);
    let data: unknown = [];
    if (path.endsWith('/auth/me') || path.endsWith('/participants/me')) data = user;
    else if (path.endsWith('/teams/my/self')) data = team;
    else if (path.endsWith('/briefs/approved')) data = [other, ...(options.own ? [] : [brief])].filter(item => (!url.searchParams.get('search') || item.title.includes(url.searchParams.get('search')!)) && (!url.searchParams.get('verticalId') || item.vertical.id === url.searchParams.get('verticalId')));
    else if (path.endsWith('/briefs/' + assignedId)) {
      if (options.failSummary) { await route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } }); return; }
      data = brief;
    } else if (path.endsWith('/briefs/verticals/cohort')) data = [brief.vertical, other.vertical].map(item => ({ ...item, isActive: true }));
    else if (path.endsWith('/events')) data = { canManage: false, events: [] };
    else if (path.endsWith('/unread-count')) data = { count: 0 };
    await route.fulfill({ json: data });
  });
  return { writes };
}

for (const member of [false, true]) test(`assigned brief is highlighted first and opens for a team ${member ? 'member' : 'lead'}`, async ({ page, context }) => {
  const state = await setup(page, context, { member });
  await page.goto('/participant/briefs');
  const assigned = page.getByRole('region', { name: "Your team's assigned brief", exact: true });
  await expect(assigned.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: title, exact: true })).toHaveCount(1);
  await expect(assigned).toHaveClass(/border-emerald-500/);
  await expect(assigned).not.toContainText('Full');
  expect(await assigned.evaluate(element => !!(element.compareDocumentPosition(document.querySelector('input[placeholder="Search briefs..."]')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await assigned.getByRole('link', { name: 'View assigned brief', exact: true }).click();
  await expect(page).toHaveURL('/participant/briefs/' + assignedId);
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await expect(page.getByText('The full problem statement.', { exact: true })).toBeVisible();
  expect(state.writes).toEqual([]);
});

test('the assigned brief remains pinned outside search and sector filters', async ({ page, context }) => {
  await setup(page, context);
  await page.goto('/participant/briefs');
  const assigned = page.getByRole('region', { name: "Your team's assigned brief" });
  await page.getByPlaceholder('Search briefs...').fill('No match');
  await expect(page.getByRole('heading', { name: 'No other briefs found' })).toBeVisible();
  await expect(assigned.getByRole('link', { name: 'View assigned brief' })).toBeVisible();
  await page.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Agriculture', exact: true }).click();
  await expect(assigned.getByRole('heading', { name: title })).toBeVisible();
});

test('an approved private team brief appears even though it is absent from the ranking catalogue', async ({ page, context }) => {
  await setup(page, context, { own: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
  await page.goto('/participant/briefs');
  const assigned = page.getByRole('region', { name: "Your team's assigned brief" });
  await expect(assigned.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Another available problem' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await assigned.screenshot({ path: '/tmp/acmp-assigned-brief-mobile.png' });
  await assigned.getByRole('link', { name: 'View assigned brief' }).click();
  await expect(page.getByText('The full problem statement.', { exact: true })).toBeVisible();
});

test('a temporary summary failure retains the assigned title and navigation with an explicit retry', async ({ page, context }) => {
  await setup(page, context, { failSummary: true });
  await page.goto('/participant/briefs');
  const assigned = page.getByRole('region', { name: "Your team's assigned brief" });
  await expect(assigned.getByRole('heading', { name: title })).toBeVisible();
  await expect(assigned.getByRole('alert')).toContainText('Could not load the brief summary', { timeout: 15000 });
  await expect(assigned.getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(assigned.getByRole('link', { name: 'View assigned brief' })).toHaveAttribute('href', '/participant/briefs/' + assignedId);
});

test('participants without an assignment retain the normal catalogue and ranking entry point', async ({ page, context }) => {
  await setup(page, context, { unassigned: true });
  await page.goto('/participant/briefs');
  await expect(page.getByRole('heading', { name: 'Another available problem' })).toBeVisible();
  await expect(page.getByRole('region', { name: "Your team's assigned brief" })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Rank Briefs', exact: true })).toBeVisible();
});
