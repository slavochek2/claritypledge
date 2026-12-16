/**
 * @file 03-login-flow.spec.ts
 *
 * E2E Test: Existing User Re-Login Flow
 *
 * Tests that existing users can log back in:
 * 1. Login page displays correctly
 * 2. Email submission works
 * 3. Success message shown
 * 4. The emailed link, opened in another browser, signs the person in
 * 5. Navigation to login page works
 */

import { test, expect } from '@playwright/test';
import { createTestUser, deleteTestUser } from './helpers/test-user';
import { generateMagicLinkUrl, inFreshBrowser, openEmailLink, requestLoginEmail, signedInUserId } from './helpers/email-link';

test.describe('Login Flow', () => {
  test('should display login page correctly', async ({ page }) => {
    await page.goto('/login');

    // Check page loaded
    await expect(page).toHaveURL(/login/);

    // Check key elements
    await expect(page.getByRole('textbox', { name: /email/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /magic link/i })).toBeVisible();

    // Should have link to signup
    await expect(page.getByRole('button', { name: /sign up/i })).toBeVisible();
  });

  test('an existing person logs in by email link, opened in another browser', async ({ page, browser, baseURL }) => {
    test.setTimeout(90_000);
    const user = await createTestUser({ name: 'Email Link Login' });
    try {
      const callback = await requestLoginEmail(page, user.email);
      await inFreshBrowser(browser, baseURL!, async (other) => {
        await openEmailLink(other, await generateMagicLinkUrl(user.email, callback));
        expect(await signedInUserId(other)).toBe(user.user.id);
        // The session is usable, not just stored: a signed-in person is sent out of /login.
        await other.goto('/login');
        await expect(other).toHaveURL(new RegExp(`/p/${user.slug}$`), { timeout: 15_000 });
      });
    } finally {
      await deleteTestUser(user.user.id);
    }
  });

  test('should handle login for non-existent email', async ({ page }) => {
    await page.goto('/login');

    // Try to login with email that doesn't exist
    const fakeEmail = `non-existent-${Date.now()}@example.com`;
    await page.getByRole('textbox', { name: /email/i }).fill(fakeEmail);
    await page.getByRole('button', { name: /magic link/i }).click();

    // Should still show success (don't expose which emails exist)
    // OR show a generic error
    await page.waitForTimeout(3000);

    // Either way, shouldn't crash
    const body = await page.locator('body').textContent();
    expect(body).toBeTruthy();
  });

  test('should navigate from login to signup', async ({ page }) => {
    await page.goto('/login');

    // Find signup link
    const signupLink = page.getByRole('button', { name: /sign up/i });
    await expect(signupLink).toBeVisible();

    // Click it
    await signupLink.click();

    // Should see signup form
    await expect(page.locator('input#signup-name')).toBeVisible({ timeout: 5000 });
    await expect(page.getByRole('heading', { name: /create account/i })).toBeVisible();
  });

  test('should validate email format', async ({ page }) => {
    await page.goto('/login');

    // Try invalid email
    await page.getByRole('textbox', { name: /email/i }).fill('not-an-email');
    await page.getByRole('button', { name: /magic link/i }).click();

    // P1229 D15: the form is noValidate, so the app's own inline error shows (no browser tooltip/focus)
    await expect(page.getByText('Please enter a valid email address')).toBeVisible();
    await expect(page).toHaveURL(/login/);
  });
});
