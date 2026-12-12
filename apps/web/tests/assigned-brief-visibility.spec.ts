import { test, expect, type Page, type BrowserContext } from '@playwright/test';

const assignedId = 'assigned-brief';
const title = 'An assigned problem with a full title that the team needs to read';
async function setup(page: Page, context: BrowserContext, options: { member?: boolean; own?: boolean; unassigned?: boolean; failSummary?: boolean; rejectable?: boolean; coLead?: boolean; submitted?: boolean; failRejection?: boolean } = {}) {
  const user = { id: 'self', participantId: 'EXAMPLE-SELF', firstName: 'Example', lastName: 'Member', email: 'self@example.test', role: 'participant', country: 'Ghana', cohortId: 'cohort', onboardingComplete: true, mustChangePassword: false, skills: [], interests: [] };
  const brief = { id: assignedId, title, source: options.own ? 'team' : 'partner', submittedByTeamId: options.own ? 'team' : null, shareWithTeams: false, cohortId: 'cohort', status: 'approved', problemCountry: 'Ghana', description: 'Full assigned problem description.', problemStatement: 'The full problem statement.', expectedOutcomes: 'The expected result.', imageUrls: [], tags: [], maxTeams: 1, teamsCount: 1, vertical: { id: 'health', name: 'Health' } };
  const other = { ...brief, id: 'other-brief', title: 'Another available problem', source: 'partner', vertical: { id: 'agriculture', name: 'Agriculture' }, maxTeams: 25, teamsCount: 0 };
  const team = { id: 'team', name: 'Example team', cohortId: 'cohort', briefId: options.unassigned ? null : assignedId, brief: options.unassigned ? null : { id: assignedId, title }, members: [{ participantId: 'self', status: 'confirmed', role: options.member ? 'member' : options.coLead ? 'co_lead' : 'lead', participant: user }] };
  const writes: string[] = [];
  const rejectionBodies: unknown[] = [];
  const history: Array<Record<string, unknown>> = [];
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
    else if (path.endsWith('/teams/team/brief-rejections')) data = { assignedBriefId: team.briefId, isTeamLead: !!options.rejectable && !options.member && !options.coLead, canReject: !!options.rejectable && !options.member && !options.coLead && !options.submitted && !options.own && !!team.briefId, unavailableReason: options.submitted ? 'Your team has already submitted work for this brief. Contact ATF to arrange a change.' : null, items: history };
    else if (path.endsWith('/teams/team/reject-brief')) {
      rejectionBodies.push(request.postDataJSON());
      if (options.failRejection) { await route.fulfill({ status: 503, json: { message: 'Temporarily unavailable. Please retry.' } }); return; }
      history.push({ id: 'rejection', briefId: assignedId, briefTitle: title, rejectedBy: user.id, rejectedByName: 'Example Member', reason: request.postDataJSON().reason, createdAt: '2026-12-02T12:00:00Z' });
      Object.assign(team, { briefId: null, brief: null }); data = team;
    }
    else if (path.endsWith('/briefs/approved')) data = [other, ...(options.own ? [] : [brief])].filter(item => !history.some(row => row.briefId === item.id) && (!url.searchParams.get('search') || item.title.includes(url.searchParams.get('search')!)) && (!url.searchParams.get('verticalId') || item.vertical.id === url.searchParams.get('verticalId')));
    else if (path.endsWith('/briefs/' + assignedId)) {
      if (options.failSummary) { await route.fulfill({ status: 503, json: { message: 'Temporarily unavailable' } }); return; }
      data = brief;
    } else if (path.endsWith('/briefs/verticals/cohort')) data = [brief.vertical, other.vertical].map(item => ({ ...item, isActive: true }));
    else if (path.endsWith('/events')) data = { canManage: false, events: [] };
    else if (path.endsWith('/unread-count')) data = { count: 0 };
    await route.fulfill({ json: data });
  });
  return { writes, rejectionBodies };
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
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(page.getByRole('searchbox', { name: 'Search briefs', exact: true })).toHaveValue('');
  await expect(page.getByRole('combobox', { name: 'Filter by sector', exact: true })).toContainText('All sectors');
  await expect(page.getByRole('heading', { name: 'Another available problem', exact: true })).toBeVisible();
});

test('an approved private team brief appears even though it is absent from the ranking catalogue', async ({ page, context }) => {
  await setup(page, context, { own: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
  await page.goto('/participant/briefs');
  const assigned = page.getByRole('region', { name: "Your team's approved brief" });
  await expect(assigned.getByRole('heading', { name: title })).toBeVisible();
  await expect(assigned.getByText('Created by your team · Approved by ATF')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Another available problem' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await assigned.screenshot({ path: '/tmp/acmp-assigned-brief-mobile.png' });
  await assigned.getByRole('link', { name: 'View approved brief' }).click();
  await expect(page.getByText('The full problem statement.', { exact: true })).toBeVisible();
  await expect(page.getByText('Created by your team · Approved by ATF')).toBeVisible();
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

test('catalogue previews open by keyboard and restore focus to the brief', async ({ page, context }) => {
  const state = await setup(page, context);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/participant/briefs');
  const preview = page.getByRole('button', { name: 'Preview Another available problem', exact: true });
  await preview.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Another available problem', exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Another available problem', exact: true })).toBeFocused();
  await expect(dialog.getByText('The full problem statement.', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'View full brief' })).toHaveAttribute('href', '/participant/briefs/other-brief');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(preview).toBeFocused();
  expect(state.writes).toEqual([]);
});


test('the lead must give a reason and explicitly confirm, while cancelling preserves the assignment', async ({ page, context }) => {
  const state = await setup(page, context, { rejectable: true });
  await page.goto('/participant/briefs');
  await page.getByRole('button', { name: 'Reject assigned brief', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Reject assigned brief?' });
  await expect(dialog.getByRole('button', { name: 'Confirm rejection' })).toBeDisabled();
  await dialog.getByLabel('Why is this brief unsuitable for your team?').fill('No');
  await expect(dialog.getByRole('button', { name: 'Confirm rejection' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Keep brief' }).click();
  await expect(page.getByRole('region', { name: "Your team's assigned brief" })).toBeVisible();
  expect(state.rejectionBodies).toEqual([]); expect(state.writes).toEqual([]);
});

test('confirmed rejection updates the page and displays the reason with next steps on mobile', async ({ page, context }) => {
  const state = await setup(page, context, { rejectable: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/participant/briefs');
  await page.getByRole('button', { name: 'Reject assigned brief', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Reject assigned brief?' });
  await dialog.getByLabel('Why is this brief unsuitable for your team?').fill('  We need a problem that matches our experience.  ');
  await dialog.screenshot({ path: '/tmp/acmp-brief-rejection-mobile.png' });
  await dialog.getByRole('button', { name: 'Confirm rejection' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: "Your team's assigned brief" })).toHaveCount(0);
  const history = page.getByRole('region', { name: 'Brief rejection history' });
  await expect(history.getByRole('link', { name: 'Rank alternatives' })).toHaveAttribute('href', '/participant/briefs/rank');
  await history.getByText('Rejected briefs (1)', { exact: true }).click();
  await expect(history).toContainText('We need a problem that matches our experience.');
  expect(state.rejectionBodies).toEqual([{ briefId: assignedId, reason: 'We need a problem that matches our experience.' }]);
  expect(state.writes).toEqual(['/api/teams/team/reject-brief']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const options of [{ member: true }, { coLead: true }, { own: true }]) test(`the rejection action is hidden for ${JSON.stringify(options)}`, async ({ page, context }) => {
  await setup(page, context, { rejectable: true, ...options }); await page.goto('/participant/briefs');
  await expect(page.getByRole('region', { name: options.own ? "Your team's approved brief" : "Your team's assigned brief" })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reject assigned brief', exact: true })).toHaveCount(0);
});

test('submitted work is protected with an explanation to contact ATF', async ({ page, context }) => {
  await setup(page, context, { rejectable: true, submitted: true }); await page.goto('/participant/briefs');
  await expect(page.getByText('Your team has already submitted work for this brief. Contact ATF to arrange a change.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reject assigned brief', exact: true })).toHaveCount(0);
});

test('the assigned detail page offers rejection and preserves the note after a server failure', async ({ page, context }) => {
  const state = await setup(page, context, { rejectable: true, failRejection: true });
  await page.goto('/participant/briefs/' + assignedId);
  const assignment = page.getByRole('region', { name: "Your team's brief" });
  await expect(assignment.getByText('Assigned to your team', { exact: true })).toBeVisible();
  await expect(assignment.getByRole('link', { name: 'View programme stages' })).toHaveAttribute('href', '/participant/submissions');
  await page.getByRole('button', { name: 'Reject assigned brief', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Reject assigned brief?' });
  const input = dialog.getByLabel('Why is this brief unsuitable for your team?');
  await input.fill('Our team needs a different domain.');
  await dialog.getByRole('button', { name: 'Confirm rejection' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Temporarily unavailable');
  await expect(input).toHaveValue('Our team needs a different domain.');
  expect(state.rejectionBodies).toHaveLength(1);
});
