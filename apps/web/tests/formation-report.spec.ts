import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import fs from 'node:fs/promises';
import { FORMATION_REPORT_REASONS, type FormationReportRow } from '@acmp/shared';

const cohortId = '00000000-0000-4000-8000-000000000010';
const contact = (id: string) => ({ id, participantId: 'TEST-'+id, name: 'Synthetic '+id, email: id+'@example.test', phone: '+233000000', whatsapp: '+233000000' });
const row = (index: number, pending = true): FormationReportRow => ({
  participant: { ...contact('participant-'+index), country: index % 2 ? 'Nigeria' : 'Ghana', group: index % 2 ? 'Batch B' : 'Batch A', institution: 'Synthetic school', status: 'ready', onboardingComplete: true },
  reason: pending ? 'pending_approval' : 'full_team', issues: [], pendingSince: pending ? (index % 2 ? '2026-11-21T09:00:00Z' : '2026-11-11T09:00:00Z') : null, waitingDays: pending ? (index % 2 ? 8 : 18) : null,
  team: pending ? { id: 'team-'+index%170, name: 'Synthetic team '+index%170, confirmedMembers: 2, pendingMembers: 3, proposed: false, lead: contact('lead-'+index%170), coLead: null } : null,
  matching: { preferredRole: 'builder', firstChoiceSector: 'health', backupSector: 'education', teamStatus: pending ? 'need_team' : 'full_team', crossCountryWilling: true, availabilityNotes: null, completedAt: '2026-11-01Z' },
  builder: { status: 'awaiting', counted: true, language: 'JavaScript', proficiency: 'Beginner', development: true, testing: true, deployment: true, confirmed: false },
  learning: { halfway: true, finished: true, certificate: true, nonComputing: false },
});
async function setup(page: Page, context: BrowserContext, options: { role?: string; fail?: boolean; stale?: boolean; closed?: boolean; preview?: boolean } = {}) {
  const user = { id: 'synthetic-staff', email: 'staff@example.test', role: options.role || 'program_manager', firstName: 'Synthetic', lastName: 'Staff' };
  await context.addCookies([{ name: 'auth_token', value: 'present', url: 'http://localhost:63781' }, { name: 'auth_portal', value: 'staff', url: 'http://localhost:63781' }]);
  await page.addInitScript(({ user, cohortId }) => { localStorage.setItem('auth_token', 'synthetic'); localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user, token: 'synthetic', portal: 'staff', isAuthenticated: true }, version: 0 })); localStorage.setItem('acmp-staff-cohort-store', JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 })); }, { user, cohortId });
  await page.routeWebSocket(/socket\.io/, socket => socket.close()); await page.route('**/*onesignal*', route => route.abort());
  let rows = Array.from({ length: 536 }, (_, i) => row(i, i < 473));
  const imported = { ...row(9999, false), participant: { ...row(9999).participant, status: 'imported', onboardingComplete: false }, reason: 'onboarding_incomplete' as const };
  const requests: URL[] = [], writes: string[] = [], errors: string[] = [], releaseThresholds: number[] = []; let fail = options.fail;
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname; let data: unknown = [];
    if (request.method() !== 'GET') writes.push(path);
    if (path.endsWith('/auth/me')) data = user;
    else if (path.endsWith('/cohorts')) data = { data: [{ id: cohortId, name: 'Synthetic cohort', status: 'active', groups: ['Batch A', 'Batch B'] }], total: 1 };
    else if (path.endsWith('/formation/report/pending-release')) {
      const releasing = request.method() === 'POST';
      const threshold = releasing ? request.postDataJSON().minWaitingDays : Number(url.searchParams.get('minWaitingDays'));
      const qualifies = (item: FormationReportRow) => item.reason === 'pending_approval' && item.waitingDays != null && item.waitingDays >= threshold;
      const count = rows.filter(qualifies).length;
      if (releasing) {
        releaseThresholds.push(threshold);
        rows = rows.filter(item => !qualifies(item));
      }
      data = releasing ? { released: count } : { eligible: count };
    } else if (path.includes('/formation/report')) {
      requests.push(url);
      if (fail) return route.fulfill({ status: 503, json: { message: 'Report temporarily unavailable' } });
      const scope = url.searchParams.get('scope') || 'ready', country = url.searchParams.get('country'), group = url.searchParams.get('group'), search = (url.searchParams.get('search') || '').toLowerCase(), reason = url.searchParams.get('reason');
      const scopeRows = scope === 'all' ? [...rows, imported] : rows;
      const previewOnly = url.searchParams.get('previewUnassigned') === 'true', minWaiting = Number(url.searchParams.get('minWaitingDays') || 0);
      const contextRows = scopeRows.filter(r => (!previewOnly || r.reason === 'full_team') && (!minWaiting || r.waitingDays != null && r.waitingDays >= minWaiting) && (!country || r.participant.country === country) && (!group || r.participant.group === group) && (!search || [r.participant.name, r.participant.email, r.team?.name, r.team?.lead?.name].some(v => v?.toLowerCase().includes(search))));
      const selected = contextRows.filter(r => !reason || r.reason === reason);
      if (path.endsWith('/export')) {
        const leads = [...new Map(selected.filter(r => r.reason === 'pending_approval').map(r => [r.team!.id, r.team!.lead!])).values()];
        const exported = url.searchParams.get('format') === 'leads' ? leads : selected.map(r => r.participant);
        data = { total: exported.length, csv: '\uFEFF"Name","Email"\r\n'+exported.map(p => `"${p.name}","${p.email}"`).join('\r\n') };
      } else {
        const limit = Number(url.searchParams.get('limit') || 25), current = Number(url.searchParams.get('page') || 1);
        data = { cohortId, cohortName: 'Synthetic cohort', generatedAt: '2026-11-29T09:22:00Z', formationOpen: !options.closed,
          preview: options.stale ? { generatedAt: '2026-11-28Z', usable: false, message: 'The preview is out of date. Run a fresh preview before relying on its placements.' } : options.preview ? { generatedAt: '2026-11-29T09:13:00Z', usable: true, unassignedCount: 63, message: 'Current preview' } : null,
          summary: { totalParticipants: 1972, confirmedParticipants: 1435, withoutConfirmedTeam: 537, readyParticipants: 536, readyAwaitingApproval: 473, readyWithoutMembership: 63, scopeTotal: scopeRows.length, awaitingApproval: contextRows.filter(r => r.reason === 'pending_approval').length, withoutMembership: contextRows.filter(r => !r.team).length, affectedTeams: 170, pendingSevenDays: contextRows.filter(r => r.waitingDays != null && r.waitingDays >= 7).length, pendingFourteenDays: contextRows.filter(r => r.waitingDays != null && r.waitingDays >= 14).length, filteredTotal: selected.length },
          reasons: Object.keys(FORMATION_REPORT_REASONS).map(reason => ({ reason, count: contextRows.filter(r => r.reason === reason).length })), countries: ['Ghana', 'Nigeria'], groups: ['Batch A', 'Batch B'], data: selected.slice((current-1)*limit, current*limit), page: current, limit, totalPages: Math.ceil(selected.length/limit) };
      }
    } else if (path.endsWith('/formation/preview')) data = null;
    else if (path.endsWith('/formation/defaults')) data = { settings: { builderEligibility: 'recorded', minimumBuilders: 1, preferredBuilders: 1, shortageAction: 'draft', matchingScope: 'both', exceptionReason: '' }, updatedAt: '2026-11-29Z' };
    else if (path.endsWith('/teams')) data = { data: [], total: 0, totalPages: 1 };
    else if (path.endsWith('/statistics')) data = path.includes('participants') ? { total: 1972, ready: 536 } : { total: 0, byStatus: {} };
    else if (/\/participants\/[^/]+$/.test(path)) { const id = path.split('/').at(-1)!; data = { ...contact(id), firstName: 'Synthetic', lastName: id, cohortId, country: 'Ghana', skills: [], interests: [], status: 'ready', onboardingComplete: true, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-29T00:00:00Z', cohort: { id: cohortId, name: 'Synthetic cohort' } }; }
    else if (path.includes('/teams/my/')) data = null;
    else if (path.endsWith('/unread-count')) data = { count: 0 };
    await route.fulfill({ json: data });
  });
  await page.goto('/staff/teams');
  return { requests, writes, errors, releaseThresholds, recover: () => { fail = false; } };
}

test('staff preview a custom waiting threshold and confirm a cohort-wide release', async ({ page, context }) => {
  const state = await setup(page, context);
  await page.getByRole('button', { name: 'Participant breakdown', exact: true }).click();
  const report = page.getByRole('region', { name: 'Participant formation breakdown' });
  await report.getByRole('button', { name: 'Release pending requests', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Return participants to the matching pool' });
  const confirm = dialog.getByRole('button', { name: 'Confirm release' });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Minimum days waiting').fill('10');
  await expect(dialog).toContainText('237 requests qualify for release');
  expect(state.writes).toEqual([]);
  await confirm.click();
  await expect(dialog).toBeHidden();
  expect(state.releaseThresholds).toEqual([10]);
  await expect(report.getByRole('button', { name: 'Awaiting team approval (236)', exact: true })).toBeVisible();
});

test('wizard reconciles Ready counts and exposes navigable participants, teams and leads by reason', async ({ page, context }) => {
  const state = await setup(page, context);
  await page.getByRole('button', { name: 'Team formation', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /Team Formation/ }); await expect(dialog).toContainText('63 without membership · 473 awaiting approval'); await expect(dialog).not.toContainText('536 without team');
  await dialog.getByRole('tab', { name: 'Participant breakdown', exact: true }).click();
  const report = page.getByRole('region', { name: 'Participant formation breakdown' });
  await report.getByRole('button', { name: 'Awaiting team approval (473)', exact: true }).click();
  await expect(report.getByRole('link', { name: 'Synthetic participant-0', exact: true })).toHaveAttribute('href', '/staff/participants/participant-0');
  await expect(report.getByRole('link', { name: 'Synthetic lead-0', exact: true })).toHaveAttribute('href', '/staff/participants/lead-0');
  await expect(report.getByRole('link', { name: 'Synthetic team 0', exact: true })).toHaveAttribute('href', '/staff/teams/team-0');
  await report.getByText('Reason, matching and contacts', { exact: true }).first().click(); await expect(report.getByText('Lead WhatsApp: +233000000', { exact: true }).first()).toBeVisible();
  await report.getByRole('button', { name: 'Next', exact: true }).click(); await expect(report).toContainText('Page 2 of 19'); expect(state.requests.some(u => u.searchParams.get('page') === '2')).toBe(true);
  expect(state.writes).toEqual([]); expect(state.errors).toEqual([]); await page.screenshot({ path: test.info().outputPath('formation-breakdown-desktop.png') }); await report.getByRole('link', { name: 'Synthetic participant-25', exact: true }).click(); await expect(page).toHaveURL(/staff\/participants\/participant-25$/); await expect(page.getByRole('heading', { name: 'Synthetic participant-25', exact: true })).toBeVisible();
});
test('scenario exports include every filtered page and deduplicate lead contacts', async ({ page, context }) => {
  const state = await setup(page, context); await page.getByRole('button', { name: 'Participant breakdown', exact: true }).click(); const report = page.getByRole('region', { name: 'Participant formation breakdown' });
  await report.getByRole('button', { name: 'Awaiting team approval (473)', exact: true }).click();
  let wait = page.waitForEvent('download'); await report.getByRole('button', { name: 'Export filtered participants (473)', exact: true }).click(); let download = await wait;
  const csv = await fs.readFile((await download.path())!, 'utf8'); expect(csv.split('\r\n')).toHaveLength(474); expect(csv).toContain('participant-472@example.test'); expect(csv).not.toContain('participant-473@example.test');
  wait = page.waitForEvent('download'); await report.getByRole('button', { name: 'Export team-lead contacts', exact: true }).click(); download = await wait; expect((await fs.readFile((await download.path())!, 'utf8')).split('\r\n')).toHaveLength(171);
  await report.getByRole('button', { name: 'Declared a full team (63)', exact: true }).click(); await expect(report.getByRole('button', { name: 'Export team-lead contacts', exact: true })).toHaveCount(0);
  await expect(report.getByRole('button', { name: 'Export filtered participants (63)', exact: true })).toBeVisible(); expect(state.errors).toEqual([]);
});
test('country, import group and search filters stay attached to scenario exports', async ({ page, context }) => {
  const state = await setup(page, context); await page.getByRole('button', { name: 'Participant breakdown', exact: true }).click(); const report = page.getByRole('region', { name: 'Participant formation breakdown' });
  await report.getByRole('button', { name: 'Declared a full team (63)', exact: true }).click(); await report.getByLabel('Participant country', { exact: true }).selectOption('Nigeria'); await report.getByLabel('Participant import group', { exact: true }).selectOption('Batch B'); await report.getByLabel('Search people or teams', { exact: true }).fill('participant-473');
  await expect(report.getByRole('button', { name: 'Export filtered participants (1)', exact: true })).toBeVisible(); const wait = page.waitForEvent('download'); await report.getByRole('button', { name: 'Export filtered participants (1)', exact: true }).click(); await wait;
  const exported = state.requests.findLast(u => u.pathname.endsWith('/export'))!; expect(Object.fromEntries(exported.searchParams)).toMatchObject({ reason: 'full_team', country: 'Nigeria', group: 'Batch B', search: 'participant-473' });
  await report.getByLabel('Participant import group', { exact: true }).selectOption('Batch A'); await expect(report.getByText('No participants match these filters.', { exact: true })).toBeVisible(); await expect(report.getByRole('button', { name: 'Export filtered participants (0)', exact: true })).toBeDisabled();
});
test('all-participant scope exposes onboarding follow-up and remains useful with no usable preview or closed formation', async ({ page, context }) => {
  const state = await setup(page, context, { stale: true, closed: true }); await page.getByRole('button', { name: 'Participant breakdown', exact: true }).click(); const report = page.getByRole('region', { name: 'Participant formation breakdown' });
  await expect(report).toContainText('Team formation is currently closed'); await expect(report).toContainText('The preview is out of date');
  await report.getByLabel('Participants to review', { exact: true }).selectOption('all'); await report.getByRole('button', { name: 'Onboarding incomplete (1)', exact: true }).click(); await expect(report.getByRole('link', { name: 'Synthetic participant-9999', exact: true })).toBeVisible(); expect(state.writes).toEqual([]);
});
test('staff can export exactly the current preview exclusions or prioritise approvals older than fourteen days', async ({ page, context }) => {
  const state = await setup(page, context, { preview: true }); await page.getByRole('button', { name: 'Participant breakdown', exact: true }).click(); const report = page.getByRole('region', { name: 'Participant formation breakdown' });
  const only = report.getByRole('checkbox', { name: /Only participants unassigned by the current preview/ }); await only.check();
  await expect(report.getByRole('button', { name: 'Export filtered participants (63)', exact: true })).toBeVisible(); const wait = page.waitForEvent('download'); await report.getByRole('button', { name: 'Export filtered participants (63)', exact: true }).click(); const file = await wait;
  expect((await fs.readFile((await file.path())!, 'utf8')).split('\r\n')).toHaveLength(64); expect(state.requests.findLast(u => u.pathname.endsWith('/export'))!.searchParams.get('previewUnassigned')).toBe('true');
  await only.uncheck(); await report.getByLabel('Minimum waiting time', { exact: true }).selectOption('14'); await expect(report.getByRole('button', { name: 'Export filtered participants (237)', exact: true })).toBeVisible();
});
test('report errors are retryable and do not crash the teams page', async ({ page, context }) => {
  const state = await setup(page, context, { fail: true }); await page.getByRole('button', { name: 'Participant breakdown', exact: true }).click(); const report = page.getByRole('region', { name: 'Participant formation breakdown' }); await expect(report.getByRole('alert')).toContainText('Could not load the breakdown'); state.recover(); await report.getByRole('button', { name: 'Retry', exact: true }).click(); await expect(report.getByRole('button', { name: 'Awaiting team approval (473)', exact: true })).toBeVisible(); expect(state.errors).toEqual([]);
});
test('mobile report scrolls the table within the dialog and viewers do not get formation contact reports', async ({ page, context }) => {
  const state = await setup(page, context); await page.setViewportSize({ width: 390, height: 844 }); await page.getByRole('button', { name: 'Participant breakdown', exact: true }).click(); await expect(page.getByRole('region', { name: 'Participant formation breakdown' })).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(state.errors).toEqual([]); await expect.poll(() => page.getByRole('dialog').evaluate(el => { const r=el.getBoundingClientRect(); return r.left>=0 && r.right<=innerWidth; })).toBe(true); await page.getByRole('dialog').evaluate(async el => { await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{}))); }); await page.screenshot({ path: test.info().outputPath('formation-breakdown-mobile.png') });
});
test('read-only staff do not receive formation-management or contact-export controls', async ({ page, context }) => {
  const state = await setup(page, context, { role: 'viewer' }); await expect(page.getByRole('heading', { name: 'Teams', exact: true })).toBeVisible(); await expect(page.getByRole('button', { name: 'Participant breakdown', exact: true })).toHaveCount(0); expect(state.requests).toHaveLength(0);
});
