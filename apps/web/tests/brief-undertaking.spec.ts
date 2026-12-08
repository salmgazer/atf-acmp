import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { PARTICIPANT_UNDERTAKING_VERSION, PARTICIPANT_UNDERTAKING_SHA256 } from '../../../packages/shared/src/constants/participant-undertaking';

async function setup(page: Page, context: BrowserContext, options: { unassigned?: boolean; accepted?: boolean; preview?: boolean; fail?: boolean; oldDocument?: boolean } = {}) {
  const user = { id: 'self', participantId: 'FAKE-SELF', firstName: 'Synthetic', lastName: 'Member', email: 'synthetic@example.test', role: 'participant', country: 'Ghana', cohortId: 'cohort', onboardingComplete: true, mustChangePassword: false, skills: [], interests: [], ...(options.preview ? { impersonation: { viewId: 'view', staffId: 'staff', expiresAt: new Date(Date.now() + 600000).toISOString() } } : {}) };
  const brief = { id: 'brief', title: 'Current assigned problem', cohortId: 'cohort', source: 'partner', status: 'approved', problemCountry: 'Ghana', description: 'Description', maxTeams: 25, teamsCount: 1, imageUrls: [], tags: [] };
  const status = { required: !options.unassigned && !options.accepted, documentVersion: options.oldDocument ? 'new-version' : PARTICIPANT_UNDERTAKING_VERSION, documentSha256: PARTICIPANT_UNDERTAKING_SHA256, pdfPath: '/documents/participant-data-undertaking-2026-12-08.pdf', assignment: options.unassigned ? null : { id: 'assignment', teamId: 'team', teamName: 'Synthetic team', briefId: 'brief', briefTitle: brief.title }, acceptedAt: options.accepted ? '2026-12-08T10:00:00Z' : null };
  const bodies: any[] = [], errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.addCookies([{ name: 'auth_token', value: 'present', url: 'http://localhost:63781' }, { name: 'auth_portal', value: 'participant', url: 'http://localhost:63781' }]);
  await page.addInitScript(user => { localStorage.setItem('auth_token', 'test-token'); localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user, token: 'test-token', portal: 'participant', isAuthenticated: true }, version: 0 })); }, user);
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*onesignal*', route => route.abort());
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    let data: unknown = [];
    if (path.endsWith('/auth/me')) data = user;
    else if (path.endsWith('/participants/me')) data = { ...user, briefUndertaking: status };
    else if (path.endsWith('/brief-undertakings/me')) {
      bodies.push(request.postDataJSON());
      if (options.fail) { await route.fulfill({ status: 503, json: { message: 'Acceptance could not be saved. Please retry.' } }); return; }
      status.required = false; status.acceptedAt = new Date().toISOString(); data = status;
    } else if (path.endsWith('/teams/my/self')) data = { id: 'team', name: 'Synthetic team', briefId: options.unassigned ? null : brief.id, brief: options.unassigned ? null : brief, members: [{ participantId: 'self', participant: user, role: 'lead', status: 'confirmed' }] };
    else if (path.endsWith('/briefs/approved')) data = [brief];
    else if (path.endsWith('/briefs/brief')) data = brief;
    else if (path.endsWith('/unread-count')) data = { count: 0 };
    await route.fulfill({ json: data });
  });
  return { status, bodies, errors, options };
}
const modal = (page: Page) => page.getByRole('dialog', { name: 'Data use and confidentiality undertaking' });
async function confirm(page: Page) {
  for (const box of await modal(page).getByRole('checkbox').all()) await box.check();
}

test('assigned members must review all terms and explicitly confirm all statements, then continue independently', async ({ page, context }) => {
  const state = await setup(page, context);
  await page.goto('/participant/briefs');
  const dialog = modal(page);
  await expect(dialog).toBeVisible(); await expect(dialog).toContainText('Current assigned problem');
  await expect(dialog.getByRole('heading', { name: '10. How to contact ATF' })).toHaveCount(1);
  await expect(dialog.getByRole('link', { name: 'Open the original PDF' })).toHaveAttribute('href', '/documents/participant-data-undertaking-2026-12-08.pdf');
  await expect(dialog.getByRole('button', { name: 'I Accept', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape'); await expect(dialog).toBeVisible(); await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeHidden();
  await confirm(page); await dialog.getByRole('button', { name: 'I Accept', exact: true }).click();
  await expect(dialog).toHaveCount(0); await expect(page.getByRole('region', { name: "Your team's assigned brief" })).toBeVisible();
  expect(state.bodies).toEqual([{ assignmentId: 'assignment', briefId: 'brief', documentVersion: PARTICIPANT_UNDERTAKING_VERSION, documentSha256: PARTICIPANT_UNDERTAKING_SHA256, ageConfirmed: true, informationConfirmed: true, termsAccepted: true }]);
  await page.reload(); await expect(page.getByRole('region', { name: "Your team's assigned brief" })).toBeVisible(); await expect(dialog).toHaveCount(0); expect(state.errors).toEqual([]);
});

test('already-progressed teams are prompted even when entering a later stage directly', async ({ page, context }) => {
  const state = await setup(page, context);
  await page.goto('/participant/submissions/proposal-record'); await expect(modal(page)).toBeVisible(); expect(state.bodies).toEqual([]); expect(state.errors).toEqual([]);
});

test('a new assignment prompts a fresh acceptance with unchecked statements', async ({ page, context }) => {
  const state = await setup(page, context, { accepted: true }); await page.goto('/participant/briefs');
  await expect(page.getByRole('region', { name: "Your team's assigned brief" })).toBeVisible();
  state.status.required = true; state.status.acceptedAt = null; state.status.assignment!.id = 'replacement-assignment'; state.status.assignment!.briefTitle = 'A different assigned problem';
  await page.evaluate(() => window.dispatchEvent(new Event('brief-undertaking-required')));
  await expect(modal(page)).toContainText('A different assigned problem');
  for (const box of await modal(page).getByRole('checkbox').all()) await expect(box).not.toBeChecked();
  await confirm(page); await modal(page).getByRole('button', { name: 'I Accept', exact: true }).click(); await expect(modal(page)).toHaveCount(0);
  expect(state.bodies[0].assignmentId).toBe('replacement-assignment');
});

test('a failed save keeps the undertaking open and can be retried without losing confirmation', async ({ page, context }) => {
  const state = await setup(page, context, { fail: true }); await page.goto('/participant/briefs');
  await expect(modal(page)).toBeVisible(); await confirm(page); await modal(page).getByRole('button', { name: 'I Accept', exact: true }).click();
  await expect(modal(page).getByRole('alert')).toContainText('Acceptance could not be saved');
  state.options.fail = false; await modal(page).getByRole('button', { name: 'I Accept', exact: true }).click(); await expect(modal(page)).toHaveCount(0); expect(state.bodies).toHaveLength(2);
});

for (const options of [{ unassigned: true }, { accepted: true }, { preview: true }]) test(`does not demand acceptance for ${JSON.stringify(options)}`, async ({ page, context }) => {
  const state = await setup(page, context, options); await page.goto('/participant/briefs');
  await expect(page.getByRole('heading', { name: 'Current assigned problem', exact: true })).toBeVisible(); await expect(modal(page)).toHaveCount(0); expect(state.bodies).toEqual([]); expect(state.errors).toEqual([]);
});

test('requires a reload if the server document is newer than the displayed terms', async ({ page, context }) => {
  const state = await setup(page, context, { oldDocument: true }); await page.goto('/participant/briefs');
  await expect(modal(page).getByRole('alert')).toContainText('undertaking has been updated'); await expect(modal(page).getByRole('button', { name: 'I Accept', exact: true })).toHaveCount(0); expect(state.bodies).toEqual([]);
});

test('mobile participants can scroll through the terms and reach the acceptance controls', async ({ page, context }) => {
  await setup(page, context); await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/participant/briefs');
  await expect(modal(page)).toBeVisible(); await confirm(page); await modal(page).getByRole('button', { name: 'I Accept', exact: true }).scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(modal(page).getByRole('button', { name: 'I Accept', exact: true })).toBeInViewport();
});

test('staff see personal acceptance status, linked participants and retained history on the team page', async ({ page, context }) => {
  const user = { id: 'staff', firstName: 'Synthetic', lastName: 'Staff', email: 'staff@example.test', role: 'program_manager' };
  await context.addCookies([{ name: 'auth_token', value: 'present', url: 'http://localhost:63781' }, { name: 'auth_portal', value: 'staff', url: 'http://localhost:63781' }]);
  await page.addInitScript(user => { localStorage.setItem('auth_token', 'test-token'); localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user, token: 'test-token', portal: 'staff', isAuthenticated: true }, version: 0 })); }, user);
  await page.routeWebSocket('**/*', socket => socket.close()); await page.route('**/*onesignal*', route => route.abort());
  const writes: string[] = [], errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (request.method() !== 'GET') writes.push(path);
    let data: unknown = [];
    if (path.endsWith('/auth/me')) data = user;
    else if (path.endsWith('/teams/team/sessions')) data = { upcoming: [], past: [] };
    else if (path === '/api/teams/team') data = { id: 'team', name: 'Synthetic team', cohortId: 'cohort', status: 'active', inviteCode: 'FAKETEAM', createdAt: '2026-12-01T10:00:00Z', briefId: 'brief', brief: { id: 'brief', title: 'Assigned problem' }, members: [] };
    else if (path.endsWith('/admin/brief-undertakings/teams/team')) data = { assignmentId: 'current', briefId: 'brief', briefTitle: 'Assigned problem', documentVersion: PARTICIPANT_UNDERTAKING_VERSION, members: [{ participantId: 'accepted-person', name: 'Synthetic Accepted', acceptedAt: '2026-12-08T12:15:00Z', acceptedName: 'Synthetic Accepted' }, { participantId: 'pending-person', name: 'Synthetic Pending', acceptedAt: null, acceptedName: null }], history: [{ id: 'old', participantId: 'accepted-person', participantName: 'Synthetic Accepted', briefId: 'old-brief', briefTitle: 'Previous problem', assignmentId: 'old-assignment', acceptedAt: '2026-12-07T10:00:00Z', documentVersion: PARTICIPANT_UNDERTAKING_VERSION }] };
    else if (path.endsWith('/unread-count')) data = { count: 0 };
    await route.fulfill({ json: data });
  });
  await page.goto('/staff/teams/team');
  await page.waitForLoadState('networkidle'); expect(errors).toEqual([]);
  const panel = page.getByRole('region', { name: 'Brief undertaking acceptances' });
  await expect(panel).toContainText('1 of 2 members accepted'); await expect(panel).toContainText('Pending acceptance'); await expect(panel).toContainText('2026-12-08 12:15:00 UTC');
  await expect(panel.getByRole('link', { name: 'Synthetic Pending' })).toHaveAttribute('href', '/staff/participants/pending-person');
  await panel.getByText('Previous acceptances (1)', { exact: true }).click(); await expect(panel).toContainText('Previous problem');
  expect(writes).toEqual([]); expect(errors).toEqual([]);
});
