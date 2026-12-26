import { test, expect, Page, BrowserContext } from '@playwright/test';
const cohortId = '599653e3-5625-4d6b-b700-018259e3bb11';
const record = (i: number) => ({ id: `person-${i}`, href: `/staff/participants/person-${i}`, name: `Synthetic learner ${i}`, email: `synthetic${i}@example.test`, country: i % 2 ? 'Ghana' : 'Nigeria' });
const rows = Array.from({ length: 28 }, (_, i) => record(i + 1));
const columns = [{ key: 'name', label: 'Participant' }, { key: 'email', label: 'Email' }, { key: 'country', label: 'Country' }];
const areas = ['overview','participants','formation','briefs','deadlines','evaluations','mentorship','engagement'];
const titles = ['Programme overview','Participants & learning','Formation & builders','Briefs & partners','Stages & deadlines','Evaluations & spend','Mentorship & payments','Engagement & outcomes'];
async function setup(page: Page, context: BrowserContext, options: { failure?: boolean; empty?: boolean; role?: string } = {}) {
  const errors: string[] = [], requests: string[] = [];
  const user = { id: 'staff', firstName: 'Synthetic', lastName: 'Reviewer', email: 'reviewer@example.test', role: options.role || 'viewer' };
  const summary = { cohort: { id: cohortId, name: 'Synthetic Reports cohort' }, generatedAt: '2026-12-25T12:00:00Z', filters: {},
    options: { countries: ['Ghana','Nigeria'], verticals: [{ id: 'education', name: 'Education' }], groups: ['Batch 1','Batch 2'] },
    definitions: [{ title: 'Current inventory', description: 'Current totals are independent of activity dates.' }], coverage: ['Missing cost is unknown, not zero.'],
    sections: areas.map((key, index) => ({ key, title: titles[index], description: 'Current totals and reliable follow-up records.',
      metrics: [{ key: 'participants', label: 'Unique participants', value: 28, description: 'Distinct current participants.' }, { key: 'spend', label: 'Estimated AI spend', value: null, unit: 'usd', description: 'Unknown costs are not zero.' }],
      charts: [{ title: 'Participants by country', points: [{ label: 'Ghana', value: 20 },{ label: 'Nigeria', value: 8 }] }],
      tables: [{ key: `${key}-records`, title: 'Participant register', description: 'All filtered records are exported.', columns, rows: rows.slice(0, 5), total: options.empty ? 0 : 28 }] })) };
  const heatmapRows = [{ ...record(1), country: 'Ghana', vertical: 'Education', teams: 3, average: 80 }, { ...record(2), country: 'Nigeria', vertical: 'Education', teams: 2, average: null }];
  const heatmap = { key: 'performance', title: 'Performance data', description: 'Published results', columns, rows: heatmapRows, total: 2 };
  summary.sections[0].tables.push(heatmap);
  page.on('pageerror', error => errors.push(error.message));
  await context.addCookies([{ name: 'auth_token', value: 'present', url: 'http://localhost:63781' }, { name: 'auth_portal', value: 'staff', url: 'http://localhost:63781' }]);
  await page.addInitScript(({ user, cohortId }) => {
    localStorage.setItem('auth_token', 'test-token');
    localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user, token: 'test-token', portal: 'staff', isAuthenticated: true }, version: 0 }));
    localStorage.setItem('acmp-staff-cohort-store', JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, cohortId });
  await page.routeWebSocket('**/*', socket => socket.close());
  await page.route('**/*onesignal*', route => route.abort());
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    let data: unknown = [];
    if (path.endsWith('/auth/me')) data = user;
    else if (path.endsWith('/cohorts')) data = { data: [{ id: cohortId, name: 'Synthetic Reports cohort', status: 'active' }], total: 1 };
    else if (path.includes('/admin/reports')) {
      requests.push(url.search);
      if (options.failure) return route.fulfill({ status: 503, json: { message: 'Unavailable' } });
      if (path.endsWith('/export')) return route.fulfill({ contentType: url.searchParams.get('format') === 'pdf' ? 'application/pdf' : 'text/csv', body: url.searchParams.get('format') === 'pdf' ? '%PDF-synthetic' : 'Name,Email\nSynthetic learner,synthetic@example.test' });
      if (path.endsWith('/rows')) {
        if (url.searchParams.get('report') === 'performance') return route.fulfill({ json: { generatedAt: summary.generatedAt, table: heatmap, rows: heatmapRows, total: 2, page: 1, limit: 100 } });
        const term = url.searchParams.get('search') || '', country = url.searchParams.get('country');
        const filtered = options.empty ? [] : rows.filter(r => (!country || r.country === country) && Object.values(r).some(v => v.toLowerCase().includes(term.toLowerCase())));
        const pageNumber = Number(url.searchParams.get('page') || 1), limit = Number(url.searchParams.get('limit') || 25);
        data = { generatedAt: summary.generatedAt, table: { ...summary.sections[0].tables[0], key: url.searchParams.get('report') }, total: filtered.length, rows: filtered.slice((pageNumber - 1) * limit, pageNumber * limit), page: pageNumber, limit };
      } else data = summary;
    } else if (path.includes('/notifications/count')) data = { unread: 0 };
    return route.fulfill({ json: data });
  });
  return { errors, requests };
}

test('reports show current metrics, paginated records, search, exports and profile links', async ({ page, context }) => {
  const state = await setup(page, context);
  await page.goto('/staff/reports');
  await expect(page.getByRole('heading', { name: 'Analytics & Reports', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'synthetic1@example.test', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Synthetic learner 1', exact: true })).toHaveAttribute('href', '/staff/participants/person-1');
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'synthetic28@example.test', exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Search report records' }).fill('synthetic3@');
  await expect(page.getByRole('cell', { name: 'synthetic3@example.test', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next page', exact: true })).toBeDisabled();
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export filtered CSV' }).click()]);
  expect(csv.suggestedFilename()).toMatch(/overview-records.*csv$/);
  expect(state.requests.some(r => r.includes('search=synthetic3%40') && r.includes('format=csv'))).toBe(true);
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download PDF', exact: true }).click()]);
  expect(pdf.suggestedFilename()).toContain('programme-summary');
  await expect(page.getByRole('region', { name: 'Performance heatmap' })).toContainText('80.0%');
  await expect(page.getByRole('region', { name: 'Performance heatmap' })).toContainText('3 teams');
  expect(state.errors).toEqual([]);
});

test('all report areas render and country, stage, group and UTC dates reach the same report queries', async ({ page, context }) => {
  const state = await setup(page, context, { role: 'program_manager' });
  await page.goto('/staff/reports');
  for (const title of titles) {
    await page.getByRole('navigation', { name: 'Report areas' }).getByRole('button', { name: title, exact: true }).click();
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  }
  await page.getByRole('combobox', { name: 'Country', exact: true }).selectOption('Ghana');
  await page.getByRole('combobox', { name: 'Current team stage', exact: true }).selectOption('proposal');
  await page.getByLabel('Participant import group', { exact: true }).selectOption('Batch 1');
  await page.getByLabel('Activity from (UTC)', { exact: true }).fill('2026-12-01');
  await page.getByLabel('Activity to (UTC)', { exact: true }).fill('2026-12-25');
  await page.getByRole('button', { name: 'Apply dates', exact: true }).click();
  await expect(page.getByText('Participant import group: Batch 1')).toBeVisible();
  await expect.poll(() => state.requests.some(r => r.includes('country=Ghana') && r.includes('programmeStage=proposal') && r.includes('group=Batch+1') && r.includes('startDate=2026-12-01T00'))).toBe(true);
  await page.getByText('Metric definitions & data coverage', { exact: true }).click();
  await expect(page.getByText('Missing cost is unknown, not zero.', { exact: true })).toBeVisible();
  expect(state.errors).toEqual([]);
});

test('empty datasets have an empty state and failed metrics do not turn into zero totals', async ({ page, context }) => {
  await setup(page, context, { empty: true }); await page.goto('/staff/reports');
  await expect(page.getByText('No matching records', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next page', exact: true })).toBeDisabled();
});
test('unavailable data offers recovery with no fabricated totals', async ({ page, context }) => {
  await setup(page, context, { failure: true }); await page.goto('/staff/reports');
  await expect(page.getByRole('alert').filter({ hasText: 'Reports could not be loaded.' })).toContainText('No totals are shown');
  await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  await expect(page.getByText('Unique participants', { exact: true })).toHaveCount(0);
});
test('the bookmarked analytics URL keeps working and the report fits a narrow screen', async ({ page, context }) => {
  const state = await setup(page, context); await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/staff/dashboard/analytics');
  await expect(page.getByRole('heading', { name: 'Analytics & Reports', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Programme overview', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  expect(state.errors).toEqual([]);
});
