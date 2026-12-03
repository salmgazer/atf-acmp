import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const teamId = 'recruitment-team', cohortId = 'recruitment-cohort', selfId = 'recruitment-lead', date = '2026-12-01T08:00:00Z';
async function setup(page: Page, context: BrowserContext, options: { staff?: boolean; role?: string; closed?: boolean; failFirst?: boolean; detail?: boolean } = {}) {
  const portal = options.staff ? 'staff' : 'participant';
  const user = { id: selfId, role: options.staff ? 'program_manager' : 'participant', firstName: 'Example', lastName: 'Lead', email: 'self@example.test', country: 'Ghana', cohortId, status: 'assigned', onboardingComplete: true, mustChangePassword: false, skills: [], interests: [] };
  const cohort = { id: cohortId, name: 'Recruitment cohort', status: 'active', teamSizeMin: 3, teamSizeMax: 5 };
  const members = Array.from({ length: options.closed ? 4 : 9 }, (_, index) => ({ id: 'membership-' + index, teamId, participantId: index ? 'person-' + index : selfId, role: index ? 'member' : options.role || 'lead', status: index < 4 ? 'confirmed' : 'pending', joinedAt: date, participant: { ...user, id: index ? 'person-' + index : selfId, participantId: 'EXAMPLE-' + index, firstName: index ? 'Example' : 'Example', lastName: index ? 'Member ' + index : 'Lead' } }));
  const team = { id: teamId, cohortId, cohort, name: 'Example complete team', status: 'forming', recruitmentOpen: !options.closed, inviteCode: 'RECRUIT1', createdAt: date, members, briefPreference: 'partner' };
  const writes: Array<{ path: string; body: unknown }> = [];
  await context.addCookies([{ name: 'auth_token', value: 'present', url: 'http://localhost:63781' }, { name: 'auth_portal', value: portal, url: 'http://localhost:63781' }]);
  await page.addInitScript(({ user, portal, cohortId }) => {
    localStorage.setItem('auth_token', 'test-token');
    localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user, token: 'test-token', portal, isAuthenticated: true }, version: 0 }));
    localStorage.setItem('acmp-staff-cohort-store', JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, portal, cohortId });
  await page.routeWebSocket('**/*', socket => socket.close()); await page.route('**/*onesignal*', route => route.abort());
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname; let data: unknown = [];
    if (req.method() === 'PATCH' && path.endsWith('/recruitment')) {
      writes.push({ path, body: req.postDataJSON() });
      if (options.failFirst && writes.length === 1) { await route.fulfill({ status: 503, json: { message: 'Could not save. Please retry.' } }); return; }
      team.recruitmentOpen = req.postDataJSON().recruitmentOpen;
      const removed = team.recruitmentOpen ? 0 : team.members.filter(member => member.status === 'pending').length;
      if (!team.recruitmentOpen) team.members = team.members.filter(member => member.status === 'confirmed');
      data = { ...team, clearedPendingRequestCount: removed };
    } else if (path.endsWith('/auth/me') || path.endsWith('/participants/me')) data = user;
    else if (path.endsWith('/teams/my/' + selfId) || path.endsWith('/teams/' + teamId)) data = team;
    else if (path.endsWith('/pending-members')) data = team.members.filter(member => member.status === 'pending');
    else if (path.endsWith('/cohorts')) data = { data: [cohort], total: 1 };
    else if (path.endsWith('/cohorts/' + cohortId)) data = cohort;
    else if (path.endsWith('/teams')) data = { data: [team], total: 1, page: 1, totalPages: 1 };
    else if (path.endsWith('/teams/statistics')) data = { total: 1, forming: 1, active: 0, withBrief: 0, averageMembers: 4 };
    else if (path.endsWith('/sessions')) data = { upcoming: [], past: [] };
    else if (path.endsWith('/formation/preview')) data = null;
    else if (path.endsWith('/unread-count')) data = { count: 0 };
    await route.fulfill({ json: data });
  });
  await page.goto(options.staff ? options.detail ? '/staff/teams/' + teamId : '/staff/teams' : '/participant/team');
  return { team, writes };
}

test('a lead explicitly closes recruitment, removes pending requests and reopens without restoring them', async ({ page, context }) => {
  const state = await setup(page, context);
  const control = page.getByRole('region', { name: 'Team recruitment', exact: true });
  await control.getByRole('button', { name: 'Mark team complete', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Mark your team complete?' });
  await expect(dialog).toContainText('remove 5 pending join requests');
  await dialog.getByRole('button', { name: 'Keep recruitment open', exact: true }).click(); expect(state.writes).toEqual([]);
  expect(state.team.members).toHaveLength(9);
  await control.getByRole('button', { name: 'Mark team complete', exact: true }).click();
  await dialog.getByRole('button', { name: 'Mark team complete', exact: true }).click();
  await expect(control.getByText('Team complete', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
  expect(state.team.members).toHaveLength(4);
  expect(state.team.members.every(member => member.status === 'confirmed')).toBe(true);
  await expect(page.getByText('5 pending join requests removed.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Invite', exact: true })).toHaveCount(0);
  await expect(page.getByText('Invite Code', { exact: true })).toHaveCount(0);
  await control.getByRole('button', { name: 'Reopen recruitment', exact: true }).click();
  await expect(control.getByText('Open to new members', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Invite', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
  expect(state.writes).toEqual([{ path: '/api/teams/' + teamId + '/recruitment', body: { recruitmentOpen: false } }, { path: '/api/teams/' + teamId + '/recruitment', body: { recruitmentOpen: true } }]);
});

for (const role of ['member', 'co_lead']) test(`${role} sees the closed status without recruitment controls`, async ({ page, context }) => {
  const state = await setup(page, context, { role, closed: true });
  const control = page.getByRole('region', { name: 'Team recruitment', exact: true });
  await expect(control.getByText('Team complete', { exact: true })).toBeVisible();
  await expect(control.getByRole('button')).toHaveCount(0); expect(state.writes).toEqual([]);
});

test('failed closure preserves open recruitment and lets the lead retry on mobile', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await setup(page, context, { failFirst: true });
  const control = page.getByRole('region', { name: 'Team recruitment', exact: true });
  await control.getByRole('button', { name: 'Mark team complete', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Mark your team complete?' });
  await dialog.getByRole('button', { name: 'Mark team complete', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Could not save');
  await dialog.getByRole('button', { name: 'Mark team complete', exact: true }).click();
  await expect(control.getByText('Team complete', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await control.screenshot({ path: '/tmp/acmp-team-recruitment-mobile.png' });
});

test('the staff table and CSV distinguish four confirmed members from five pending requests', async ({ page, context }) => {
  await setup(page, context, { staff: true });
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: 'Example complete team', exact: true }) });
  await expect(row).toContainText('4 confirmed'); await expect(row).toContainText('5 pending');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV', exact: true }).click();
  const csv = await readFile((await (await downloaded).path())!, 'utf8');
  expect(csv).toContain('Confirmed Members'); expect(csv).toContain('Pending Requests');
  expect(csv).toContain(',4,5,Open,');
});

test('staff team details label confirmed and pending counts separately and show recruitment closure', async ({ page, context }) => {
  await setup(page, context, { staff: true, closed: true, detail: true });
  await expect(page.getByText('4 confirmed · 0 pending', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Team Members (4 confirmed · 0 pending)', exact: true })).toBeVisible();
  await expect(page.getByText('Team complete · Recruitment closed', { exact: true })).toBeVisible();
});
