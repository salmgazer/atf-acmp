import { test, expect, type BrowserContext, type Page } from '@playwright/test';

const cohortId = '599653e3-5625-4d6b-b700-018259e3bb11';
const firstId = 'd8483703-bdde-4ee7-8544-d71774f1d8da';
const secondId = 'e8483703-bdde-4ee7-8544-d71774f1d8da';
const defaults = { firstChoiceWeight: 1, secondChoiceWeight: 0.8, thirdChoiceWeight: 0.6, fourthChoiceWeight: 0.4, fifthChoiceWeight: 0.2, verticalWeight: 0.5, skillOverlapWeight: 0.3, interestOverlapWeight: 0.15, balanceDistribution: true, allowUnrankedAssignments: true, requireSectorMatch: false, minimumMatchScore: 0, teamSelection: 'all' };
const matches = ['Alpha', 'Beta'].map((name, index) => ({ teamId: name.toLowerCase(), teamName: name, briefId: 'brief', briefTitle: 'Health brief', organizationName: 'Example partner', score: 80 - index * 20, rankPosition: index ? null : 1, verticalMatch: true, skillOverlap: 0, interestOverlap: 1, scoreBreakdown: { rankingScore: index ? 0 : 40, verticalScore: 20, skillScore: 0, interestScore: index ? 40 : 20 } }));
function preview(id: string, config = defaults) {
  return { previewId: id, policyVersion: 'partner-only-brief-assignment-v3', cohortId, cohortName: 'Cohort', generatedAt: '2026-12-01T12:00:00Z', configUsed: config, warnings: [], unmatchedTeamIds: [], matches,
    statistics: { totalTeams: 2, matchedTeams: 2, unmatchedTeams: 0, totalBriefs: 1, briefsWithTeams: 1, briefsAtCapacity: 0, averageScore: 70, firstChoicePercentage: 50, topThreePercentage: 50, matchedToRankedBrief: 1, matchedToUnrankedBrief: 1 } };
}
async function setup(page: Page, context: BrowserContext, options: { partialFailure?: boolean; replaceOnFinalize?: boolean } = {}) {
  const user = { id: 'staff', email: 'staff@example.test', role: 'program_manager', firstName: 'Test' };
  await context.addCookies([{ name: 'auth_token', value: 'present', url: 'http://localhost:63781' }, { name: 'auth_portal', value: 'staff', url: 'http://localhost:63781' }]);
  await page.addInitScript(({ user, cohortId }) => {
    localStorage.setItem('auth_token', 'test-token');
    localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user, token: 'test-token', portal: 'staff', isAuthenticated: true }, version: 0 }));
    localStorage.setItem('acmp-staff-cohort-store', JSON.stringify({ state: { globalCohortId: cohortId }, version: 0 }));
  }, { user, cohortId });
  let current: ReturnType<typeof preview> | null = null;
  const runs: any[] = [], finalizations: any[] = [], errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname, method = route.request().method();
    let data: unknown = [];
    if (path.endsWith('/auth/me')) data = user;
    else if (path.endsWith('/cohorts')) data = { data: [{ id: cohortId, name: 'Cohort', status: 'active' }], total: 1 };
    else if (path.endsWith('/matching/preview')) data = current;
    else if (path.endsWith('/matching/team-status')) data = matches.map(match => ({ teamId: match.teamId, teamName: match.teamName, memberCount: 3, eligibleForAssignment: true, briefPreference: 'partner', hasPreferences: true, currentBriefId: null }));
    else if (path.endsWith('/matching/brief-capacities')) data = [{ briefId: 'brief', briefTitle: 'Health brief', organizationName: 'Partner', maxTeams: 3, currentTeams: 0, availableSlots: 3, previewTeams: current ? 2 : 0 }];
    else if (path.endsWith('/matching/run') && method === 'POST') {
      const body = route.request().postDataJSON(); runs.push(body);
      current = preview(runs.length === 1 ? firstId : secondId, { ...defaults, ...body.config }); data = current;
    } else if (path.endsWith('/matching/finalize') && method === 'POST') {
      const body = route.request().postDataJSON(); finalizations.push(body);
      if (options.replaceOnFinalize && finalizations.length === 1) {
        current = preview(secondId);
        return route.fulfill({ status: 400, json: { message: 'This preview has changed. Reload and review the latest preview before finalizing.' } });
      }
      data = options.partialFailure ? { assignedCount: 1, errors: ['Failed to assign team beta: Team membership changed after preview; run a fresh preview'] } : { assignedCount: matches.filter(match => !body.excludeTeamIds?.includes(match.teamId)).length, errors: [] };
      current = null;
    }
    return route.fulfill({ json: data });
  });
  await page.goto('/staff/matching?cohortId=' + cohortId);
  await expect(page.getByRole('button', { name: 'Run Matching', exact: true })).toBeEnabled();
  return { runs, finalizations, errors };
}
const configure = (page: Page) => page.getByRole('button', { name: 'Configure', exact: true }).click();
const run = async (page: Page) => {
  await page.getByRole('button', { name: 'Run Matching', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Include Alpha', exact: true })).toBeVisible();
};

test('staff can choose sector/interests settings, quality gates, scope and a smaller capacity before preview', async ({ page, context }) => {
  const state = await setup(page, context);
  await configure(page);
  await page.getByLabel('Assignment approach', { exact: true }).selectOption('interests');
  await page.getByLabel('Teams to consider', { exact: true }).selectOption('unranked');
  await page.getByRole('switch', { name: 'Allow unranked briefs', exact: true }).click();
  await page.getByRole('switch', { name: 'Require sector alignment', exact: true }).click();
  await page.getByLabel('Minimum fit score (0–100)', { exact: true }).fill('35');
  await page.getByLabel('Optional teams-per-brief ceiling', { exact: true }).fill('2');
  await page.getByRole('button', { name: 'Use these settings', exact: true }).click();
  await run(page);
  expect(state.runs[0].config).toMatchObject({ interestOverlapWeight: 1, verticalWeight: 1, firstChoiceWeight: 0.5, teamSelection: 'unranked', allowUnrankedAssignments: false, requireSectorMatch: true, minimumMatchScore: 35, maxTeamsPerBrief: 2 });
  expect(state.finalizations).toEqual([]); expect(state.errors).toEqual([]);
});

test('cancel discards draft settings and saved changes require a new preview', async ({ page, context }) => {
  const state = await setup(page, context); await run(page);
  await configure(page); await page.getByLabel('Assignment approach', { exact: true }).selectOption('rankings');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Finalize Assignments', exact: true })).toBeEnabled();
  await configure(page); await page.getByLabel('Assignment approach', { exact: true }).selectOption('rankings');
  await page.getByRole('button', { name: 'Use these settings', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Finalize Assignments', exact: true })).toBeDisabled();
  await expect(page.getByText('Assignment settings changed. Run a new preview before finalizing.')).toBeVisible();
  await run(page); await expect(page.getByRole('button', { name: 'Finalize Assignments', exact: true })).toBeEnabled();
  expect(state.runs[1].config.allowUnrankedAssignments).toBe(false);
});

test('selected matches send the exact reviewed preview ID and explicit exclusions', async ({ page, context }) => {
  const state = await setup(page, context); await run(page);
  await page.getByRole('checkbox', { name: 'Include Beta', exact: true }).uncheck();
  await page.getByRole('button', { name: 'Finalize Assignments', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Finalize Matching', exact: true });
  await expect(dialog).toContainText('assign briefs to 1');
  await dialog.getByRole('button', { name: 'Confirm & Assign', exact: true }).click();
  await expect.poll(() => state.finalizations.length).toBe(1);
  expect(state.finalizations[0]).toEqual({ previewId: firstId, excludeTeamIds: ['beta'] });
  await expect(page.getByText('Assigned 1 team successfully.', { exact: true })).toBeVisible();
});

test('excluding all matches disables finalization and preview names link to the review pages', async ({ page, context }) => {
  await setup(page, context); await run(page);
  await expect(page.getByRole('link', { name: 'Alpha', exact: true })).toHaveAttribute('href', '/staff/teams/alpha');
  await expect(page.getByRole('link', { name: 'Health brief', exact: true }).first()).toHaveAttribute('href', '/staff/briefs/brief');
  await page.getByRole('checkbox', { name: 'Include all proposed assignments', exact: true }).uncheck();
  await expect(page.getByRole('button', { name: 'Finalize Assignments', exact: true })).toBeDisabled();
});

test('partial finalization shows the specific team issue rather than just a toast count', async ({ page, context }) => {
  await setup(page, context, { partialFailure: true }); await run(page);
  await page.getByRole('button', { name: 'Finalize Assignments', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm & Assign', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'assignment(s) need attention' })).toContainText('Team membership changed after preview');
});

test('a replaced server preview is reloaded for explicit review and is never automatically finalized', async ({ page, context }) => {
  const state = await setup(page, context, { replaceOnFinalize: true }); await run(page);
  await page.getByRole('button', { name: 'Finalize Assignments', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm & Assign', exact: true }).click();
  await expect(page.getByText('This preview has changed. Reload and review the latest preview before finalizing.', { exact: true })).toBeVisible();
  expect(state.finalizations).toHaveLength(1);
  await expect(page.getByRole('dialog', { name: 'Finalize Matching', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Finalize Assignments', exact: true })).toBeEnabled();
  expect(state.finalizations).toHaveLength(1); expect(state.errors).toEqual([]);
});
