import { test, expect } from '@playwright/test';

for (const [path, portal] of [['/mentor/login', 'mentor'], ['/partners/login', 'organization']]) {
  test(`${portal} keeps the request form after delivery failure and can retry`, async ({ page }) => {
    let calls = 0;
    const requests: unknown[] = [];
    await page.route('**/api/auth/magic-link', async route => {
      requests.push(route.request().postDataJSON());
      if (++calls === 1) await route.fulfill({ status: 503, json: { statusCode: 503, message: 'Verification email delivery is temporarily unavailable. Please try again later.' } });
      else await route.fulfill({ json: { message: 'Verification code sent to your email' } });
    });
    await page.goto(path);
    await page.getByLabel('Email address', { exact: true }).fill('MENTOR@EXAMPLE.TEST');
    await page.getByRole('button', { name: 'Continue with Email', exact: true }).click();
    await expect(page.getByText('Verification email delivery is temporarily unavailable. Please try again later.', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Email address', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Verification Code', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Continue with Email', exact: true }).click();
    await expect(page.getByLabel('Verification Code', { exact: true })).toBeVisible();
    await expect(page.getByText("If this email is registered for this portal, you'll receive a 6-digit code at", { exact: true })).toBeVisible();
    await expect(page.getByText('mentor@example.test', { exact: true })).toBeVisible();
    expect(requests).toEqual([{ email: 'mentor@example.test', portal }, { email: 'mentor@example.test', portal }]);
  });

  test(`${portal} shows a resend failure without claiming that a new code was sent`, async ({ page }) => {
    let calls = 0;
    await page.route('**/api/auth/magic-link', async route => {
      if (++calls === 1) await route.fulfill({ json: { message: 'Verification code sent to your email' } });
      else await route.fulfill({ status: 503, json: { statusCode: 503, message: 'Verification email delivery is temporarily unavailable. Please try again later.' } });
    });
    await page.goto(path);
    await page.getByLabel('Email address', { exact: true }).fill('mentor@example.test');
    await page.getByRole('button', { name: 'Continue with Email', exact: true }).click();
    await page.getByRole('button', { name: 'Resend', exact: true }).click();
    await expect(page.getByText('Verification email delivery is temporarily unavailable. Please try again later.', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Verification Code', { exact: true })).toBeVisible();
    await expect(page.getByText("If this email is registered, you'll receive a new verification code", { exact: true })).toHaveCount(0);
  });
}
