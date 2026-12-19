import { test, expect, type Page, type BrowserContext } from '@playwright/test';

const cohorts = ['cohort-one', 'cohort-two'].map((id, index) => ({ id, name: `Cohort ${index + 1}`, status: 'active', groups: [], countries: ['GH'], teamSizeMin: 3, teamSizeMax: 5, briefCap: 10, maxTeamsPerBrief: 3, deadlines: {}, createdAt: '2026-01-01T00:00:00Z' }));
const stage = { id: 'stage-one', name: 'Prototype', number: 1, cohortId: cohorts[0].id, requiresAiEvaluation: true, isActive: true };
const evaluation = { id: 'evaluation-one', team: { id: 'team-one', name: 'Test Team' }, stage, aiScores: [{ criterionId: 'quality', criterionName: 'Quality', score: 6, maxScore: 10, weight: 100 }], humanScores: [], aiOverallScore: 60, aiWeight: 0.5, finalScore: 60, isPublished: false, createdAt: '2026-01-01T00:00:00Z' };

async function staffSession(page: Page, context: BrowserContext, role: string, persistedRole = role) {
  const user = { id: 'test-staff', email: 'staff@example.test', firstName: 'Test', lastName: 'Staff', role };
  await context.addCookies([{ name: 'auth_token', value: 'present', url: 'http://localhost:63781' }, { name: 'auth_portal', value: 'staff', url: 'http://localhost:63781' }]);
  await page.addInitScript(({ user, persistedRole }) => {
    localStorage.setItem('auth_token', 'test-access');
    localStorage.setItem('acmp-auth-store', JSON.stringify({ state: { user: { ...user, role: persistedRole }, token: 'test-access', portal: 'staff', isAuthenticated: true }, version: 0 }));
  }, { user, persistedRole });
  const requests: string[] = [];
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
    requests.push(path);
    let data: unknown = {};
    if (path === '/auth/me') data = user;
    else if (path === '/cohorts') data = { data: cohorts, total: 2, totalPages: 1, meta: { total: 2, page: 1, limit: 100, totalPages: 1 } };
    else if (path === '/stages') data = [stage];
    else if (path === '/admin/evaluations') data = { data: [evaluation], total: 1 };
    else if (path === '/admin/evaluations/jobs') data = { data: [], total: 0 };
    else if (path === '/admin/evaluations/evaluation-one') data = evaluation;
    else if (path === '/participants') data = { data: [], total: 0, totalPages: 1 };
    else if (path === '/admin/staff') data = [{ ...user, role: 'evaluator', isActive: true, createdAt: '2026-01-01T00:00:00Z' }];
    else if (path === '/chat/channels/my') data = [];
    else if (path.startsWith('/notifications/')) data = { count: 0, data: [] };
    await route.fulfill({ json: data });
  });
  return requests;
}

for (const role of ['super_admin', 'program_manager', 'evaluator', 'viewer']) {
  test(`${role} sees the correct actions and retains access to both cohorts`, async ({ page, context }) => {
    await staffSession(page, context, role);
    await page.goto('/staff/participants');
    await expect(page.getByRole('heading', { name: 'Participants', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Bulk Import', exact: true })).toHaveCount(['super_admin', 'program_manager'].includes(role) ? 2 : 0);
    await expect(page.getByRole('link', { name: 'Audit Logs', exact: true })).toHaveCount(['super_admin', 'program_manager'].includes(role) ? 1 : 0);
    await page.locator('aside').getByRole('combobox').click();
    await expect(page.getByRole('option', { name: 'Cohort 1' })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Cohort 2' })).toBeVisible();
    await page.getByRole('option', { name: 'Cohort 2' }).click();
    await expect(page.locator('aside').getByRole('combobox')).toContainText('Cohort 2');
  });
}

test('viewer cannot open import, audit or scoring pages directly and a stale admin role is replaced', async ({ page, context }) => {
  const requests = await staffSession(page, context, 'viewer', 'super_admin');
  for (const path of ['/staff/participants/import', '/staff/mentors/new', '/staff/mentors/any/edit', '/staff/audit-logs', '/staff/evaluations/evaluation-one/score']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Access restricted' })).toBeVisible();
  }
  expect(requests).not.toContain('/admin/evaluations/evaluation-one');
  expect(requests).not.toContain('/admin/audit-logs');
  await page.goto('/staff/staff');
  await expect(page.getByRole('heading', { name: 'Staff Management' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add Staff', exact: true })).toHaveCount(0);
  expect(requests).not.toContain('/admin/staff/statistics');
});

test('evaluator can open human scoring but cannot access program-management pages', async ({ page, context }) => {
  const requests = await staffSession(page, context, 'evaluator');
  await page.goto('/staff/evaluations/evaluation-one/score');
  await expect(page.getByRole('heading', { name: 'Test Team - Human Scoring' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Submit Human Scores' })).toBeVisible();
  await page.getByPlaceholder('Your overall assessment and recommendations...').fill('A clear prototype with useful implementation details.');
  await page.getByRole('button', { name: 'Submit Human Scores' }).click();
  await expect.poll(() => requests.includes('/admin/evaluations/evaluation-one/human-score')).toBe(true);
  await page.goto('/staff/matching');
  await expect(page.getByRole('heading', { name: 'Access restricted' })).toBeVisible();
});

test('viewer reads evaluations without scoring, publishing or queue controls', async ({ page, context }) => {
  const requests = await staffSession(page, context, 'viewer');
  await page.goto('/staff/evaluations');
  await expect(page.getByRole('cell', { name: 'Test Team', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Trigger Evaluation', exact: true })).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  expect(requests).not.toContain('/admin/evaluations/queue/status');
  await page.getByRole('cell').last().getByRole('button').click();
  await expect(page.getByRole('menuitem', { name: 'View Details' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Human Score' })).toHaveCount(0);
});

test('criterion bars label AI and human scores, use green and expose the original scoring scale', async ({ page, context }) => {
  await staffSession(page, context, 'evaluator');
  await page.route('**/api/admin/evaluations/evaluation-one', route => route.fulfill({ json: {
    ...evaluation,
    aiScores: [{ ...evaluation.aiScores[0], score: 10 }],
    humanScores: [{ ...evaluation.aiScores[0], score: 4 }],
  } }));
  await page.goto('/staff/evaluations/evaluation-one');

  const aiScore = page.getByRole('progressbar', { name: 'AI score for Quality' });
  await expect(aiScore).toHaveAttribute('aria-valuenow', '100');
  await expect(aiScore).toHaveAttribute('aria-valuetext', '10 out of 10');
  await expect(aiScore.locator('[data-state]')).toHaveClass(/bg-emerald-600/);

  const humanScore = page.getByRole('progressbar', { name: 'Human score for Quality' });
  await expect(humanScore).toHaveAttribute('aria-valuenow', '40');
  await expect(humanScore).toHaveAttribute('aria-valuetext', '4 out of 10');
  await expect(humanScore.locator('[data-state]')).toHaveClass(/bg-emerald-600/);
});

test('evaluation jobs only show running for an active attempt', async ({ page, context }) => {
  await staffSession(page, context, 'super_admin');
  const time = '2026-01-01T00:00:00Z';
  const jobs = [
    { name: 'Queued Team', status: 'pending', attempts: 0, progress: 0 },
    { name: 'Retrying Team', status: 'pending', attempts: 1, progress: 60, startedAt: time },
    { name: 'Processing Team', status: 'processing', attempts: 0, progress: 60, startedAt: time },
    { name: 'Failed Team', status: 'failed', attempts: 3, progress: 60, startedAt: time },
    { name: 'Completed Team', status: 'completed', attempts: 0, progress: 100, startedAt: time, processingTimeMs: 12500 },
  ].map(({ name, ...job }, index) => ({
    ...job, id: `job-${index}`, team: { id: `team-${index}`, name },
    stage: { ...stage, name: 'Submit a proposal', number: 3 }, createdAt: time, maxAttempts: 3,
  }));
  await page.route('**/api/admin/evaluations/jobs?**', route => route.fulfill({ json: { data: jobs, total: jobs.length } }));
  await page.goto('/staff/evaluations');
  await page.getByRole('tab', { name: 'Jobs (5)' }).click();

  const row = (name: string) => page.getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) });
  await expect(row('Queued Team')).toContainText('Queued');
  await expect(row('Retrying Team')).toContainText('Waiting to retry');
  await expect(row('Retrying Team')).not.toContainText('60%');
  await expect(row('Processing Team')).toContainText('Running...');
  await expect(row('Processing Team')).toContainText('60%');
  await expect(row('Failed Team')).toContainText('Stopped at 60%');
  await expect(row('Completed Team')).toContainText('12.5s');
  await expect(page.getByRole('cell', { name: 'Running...', exact: true })).toHaveCount(1);
});

test('an empty proposal queue explains how to start the evaluation and shows the queued job', async ({ page, context }) => {
  await staffSession(page, context, 'super_admin');
  const proposalStage = { ...stage, name: 'Submit a proposal', number: 3, workflowKey: 'proposal' };
  const job = { id: 'proposal-job', status: 'pending', progress: 0, attempts: 0, stage: proposalStage,
    team: { name: 'Ready Team' }, createdAt: '2026-01-01T00:00:00Z' };
  let queued = false;
  await page.route('**/api/stages?**', route => route.fulfill({ json: [proposalStage] }));
  await page.route('**/api/admin/evaluations/jobs?**', route => route.fulfill({ json: { data: queued ? [job] : [], total: Number(queued) } }));
  await page.route('**/api/admin/evaluations/trigger', async route => {
    expect(route.request().postDataJSON()).toMatchObject({ cohortId: cohorts[0].id, stageId: proposalStage.id });
    queued = true;
    await route.fulfill({ json: { queued: 1, skipped: 0 } });
  });
  await page.goto('/staff/evaluations');
  await page.getByRole('combobox').filter({ hasText: 'All Stages' }).click();
  await page.getByRole('option', { name: 'Stage 3: Submit a proposal' }).click();
  await page.getByRole('tab', { name: 'Jobs (0)' }).click();
  await expect(page.getByText('Try another stage, job status or team search. New jobs appear after eligible submissions are queued.')).toBeVisible();
  await page.getByRole('button', { name: 'Queue eligible submissions' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Evaluate outstanding proposals' }).click();
  await expect(page.getByRole('tab', { name: 'Jobs (1)' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('cell', { name: 'Ready Team', exact: true })).toBeVisible();
});

test('warmup results show the new quality score and preserve earlier pass decisions', async ({ page, context }) => {
  await staffSession(page, context, 'super_admin');
  const warmup = { ...stage, number: 4, name: 'Team warmup', workflowKey: 'warmup' };
  const warmupEvaluation = { ...evaluation, stage: warmup, humanOverallScore: null };
  const results = [
    { ...warmupEvaluation, id: 'legacy-pass', team: { id: 'old-pass', name: 'Earlier passing team' }, aiOverallScore: 100, finalScore: 100, aiScores: [{ criterionId: 'warmup_web_app', score: 1 }] },
    { ...warmupEvaluation, id: 'legacy-reject', team: { id: 'old-reject', name: 'Earlier rejected team' }, aiOverallScore: 0, finalScore: 0, aiScores: [{ criterionId: 'warmup_web_app', score: 0 }] },
    { ...warmupEvaluation, id: 'graded-warmup', team: { id: 'graded-team', name: 'Newly graded team' }, aiOverallScore: 68, finalScore: 68 },
  ];
  await page.route('**/api/admin/evaluations?**', route => route.fulfill({ json: { data: results, total: results.length } }));
  await page.route('**/api/admin/evaluations/legacy-pass', route => route.fulfill({ json: results[0] }));
  await page.goto('/staff/evaluations');
  const row = (name: string) => page.getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) });
  await expect(row('Earlier passing team')).toContainText('Passed');
  await expect(row('Earlier rejected team')).toContainText('Needs changes');
  await expect(row('Newly graded team')).toContainText('68%');
  await expect(page.getByRole('cell', { name: /^(100|0)%$/ })).toHaveCount(0);
  await page.goto('/staff/evaluations/legacy-pass');
  await expect(page.getByText('Warmup result', { exact: true })).toBeVisible();
  await expect(page.getByText('Passed', { exact: true })).toBeVisible();
  await expect(page.getByText('100%', { exact: true })).toHaveCount(0);
});
