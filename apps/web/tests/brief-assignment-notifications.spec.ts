import { test, expect, type Page, type BrowserContext } from '@playwright/test';
const cohortId = '599653e3-5625-4d6b-b700-018259e3bb11';
const snapshot = 'a'.repeat(64);
async function setup(page: Page, context: BrowserContext, options: { empty?: boolean; stale?: boolean; fail?: boolean } = {}) {
  const user = { id: 'staff', email: 'synthetic@example.test', role: 'program_manager', firstName: 'Synthetic' };
  await context.addCookies([{ name: 'auth_token', value: 'present', url: 'http://localhost:63781' }, { name: 'auth_portal', value: 'staff', url: 'http://localhost:63781' }]);
  await page.addInitScript(({ user, cohortId }) => {
    localStorage.setItem('auth_token', 'test-token');
    localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user, token: 'test-token', portal: 'staff', isAuthenticated: true }, version: 0 }));
    localStorage.setItem('acmp-staff-cohort-store', JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, cohortId });
  const sends: any[] = [], errors: string[] = []; let previews = 0, fail = options.fail;
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown = [];
    if (path.endsWith('/auth/me')) data = user;
    else if (path.endsWith('/cohorts')) data = { data: [{ id: cohortId, name: 'Synthetic cohort', status: 'active' }], total: 1 };
    else if (path.endsWith('/matching/preview')) data = null;
    else if (path.endsWith('/matching/notifications/preview')) {
      previews++;
      if (fail) return route.fulfill({ status: 500, json: { message: 'Temporary error' } });
      data = { cohortId, snapshot, recipientCount: options.empty ? 0 : 3, teamCount: options.empty ? 0 : 1, teams: options.empty ? [] : [{ teamId: 'synthetic-team', teamName: 'Synthetic team', briefId: 'synthetic-brief', briefTitle: 'Partner problem', recipients: 3 }], previouslyRequested: 9, pending: 2, failed: 0 };
    } else if (path.endsWith('/matching/notifications/send')) {
      sends.push(route.request().postDataJSON());
      if (options.stale) return route.fulfill({ status: 400, json: { message: 'Assignments changed. Review a fresh notification preview before sending.' } });
      data = { cohortId, queued: 3, teams: 1 };
    } else if (path.endsWith('/unread-count')) data = { count: 0 };
    return route.fulfill({ json: data });
  });
  await page.goto('/staff/matching?cohortId=' + cohortId);
  return { sends, errors, previews: () => previews, recover: () => { fail = false; } };
}

test('existing-assignment notices require preview and explicit confirmation, with team and brief review links', async ({ page, context }) => {
  const state = await setup(page, context);
  expect(state.previews()).toBe(0);
  await page.getByRole('button', { name: 'Notify assigned teams', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Notify teams with assigned briefs', exact: true });
  await expect(dialog).toContainText('3 participants across 1 team');
  await expect(dialog).toContainText('Team-created briefs');
  await expect(dialog.getByRole('link', { name: 'Synthetic team', exact: true })).toHaveAttribute('href', '/staff/teams/synthetic-team');
  await expect(dialog.getByRole('link', { name: 'Partner problem', exact: true })).toHaveAttribute('href', '/staff/briefs/synthetic-brief');
  expect(state.sends).toEqual([]);
  await page.getByRole('button', { name: 'Send assignment notifications', exact: true }).click();
  await expect.poll(() => state.sends.length).toBe(1);
  expect(state.sends[0]).toEqual({ snapshot });
  await expect(page.getByText('Queued 3 notifications for 1 team. Delivery continues in the background.')).toBeVisible();
  expect(state.errors).toEqual([]);
});

test('cancelling the preview sends nothing and an empty audience cannot be sent', async ({ page, context }) => {
  const state = await setup(page, context, { empty: true });
  await page.getByRole('button', { name: 'Notify assigned teams', exact: true }).click();
  await expect(page.getByText('No new recipients need an assignment notification.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send assignment notifications', exact: true })).toBeDisabled();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(state.sends).toEqual([]);
});

test('changed recipients require staff to load a new preview and never automatically resend', async ({ page, context }) => {
  const state = await setup(page, context, { stale: true });
  await page.getByRole('button', { name: 'Notify assigned teams', exact: true }).click();
  await page.getByRole('button', { name: 'Send assignment notifications', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Assignments changed');
  await expect(page.getByRole('button', { name: 'Send assignment notifications', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Reload preview', exact: true }).click();
  await expect.poll(state.previews).toBe(2);
  expect(state.sends).toHaveLength(1);
});

test('a failed recipient preview is retryable and never enables sending', async ({ page, context }) => {
  const state = await setup(page, context, { fail: true });
  await page.getByRole('button', { name: 'Notify assigned teams', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Could not load notification recipients');
  await expect(page.getByRole('button', { name: 'Send assignment notifications', exact: true })).toBeDisabled();
  state.recover(); await page.getByRole('button', { name: 'Retry preview', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('3 participants across 1 team');
  expect(state.sends).toEqual([]);
});
