/**
 * @file 01-signup-flow.spec.ts
 *
 * E2E Test: New User Signup Flow
 *
 * Tests the complete signup journey:
 * 1. User fills out pledge form
 * 2. Form submission (magic link sent)
 * 3. Success page displayed
 * 4. The emailed link, opened in another browser, signs the person in and creates their profile
 * 5. Form validation works
 */

import { test, expect } from '@playwright/test';
import { deleteTestUsers, generateTestEmail } from './helpers/test-user';
import { appEmailLink, inFreshBrowser, openEmailLink, requestPledgeEmail, requestSignupEmail, signedInUserId } from './helpers/email-link';
import { recordCreatedUser } from './helpers/run-ledger';
import { supabaseAdmin } from './helpers/supabase-admin';

test.describe('Signup Flow', () => {

  test('should display signup form correctly', async ({ page }) => {
    await page.goto('/sign-pledge');

    // Check page loaded
    await expect(page).toHaveURL(/sign-pledge/);

    // Check key form elements
    await expect(page.getByRole('heading', { name: /clarity pledge/i })).toBeVisible();
    await expect(page.locator('input#name')).toBeVisible();
    await expect(page.locator('input#email')).toBeVisible();
    await expect(page.locator('input#role')).toBeVisible();
    await expect(page.locator('input#linkedin')).toBeVisible();
    await expect(page.locator('textarea#reason')).toBeVisible();
  });

  test('should show validation for empty form', async ({ page }) => {
    await page.goto('/sign-pledge');

    // Try to submit empty form
    await page.getByRole('button', { name: /sign the pledge/i }).click();

    // Browser should prevent submission (HTML5 validation)
    // We should still be on the same page
    await expect(page).toHaveURL(/sign-pledge/);

    // Name input should be focused (browser validation)
    const nameInput = page.locator('input#name');
    await expect(nameInput).toBeFocused();
  });

  for (const { what, request, pledged } of [
    { what: 'creates an account', request: requestSignupEmail, pledged: false },
    { what: 'signs the pledge', request: requestPledgeEmail, pledged: true },
  ]) {
    test(`a new person ${what} by email link, opened in another browser`, async ({ page, browser, baseURL }) => {
      test.setTimeout(90_000);
      const name = 'Email Link Newcomer';
      const email = generateTestEmail();
      let userId: string | undefined;
      try {
        const callback = await request(page, name, email);
        const { data: link, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email, options: { redirectTo: callback } });
        expect(error).toBeNull();
        userId = link.user!.id;
        recordCreatedUser(userId);
        const before = await supabaseAdmin.from('profiles').select('id').eq('email', email);
        expect(before.error).toBeNull();
        expect(before.data, 'no profile until the link is opened').toEqual([]);

        await inFreshBrowser(browser, baseURL!, async (other) => {
          await openEmailLink(other, appEmailLink(link.properties!.hashed_token, callback));
          expect(await signedInUserId(other)).toBe(userId);
        });

        const after = await supabaseAdmin.from('profiles').select('id, name, slug, is_verified, has_pledged').eq('email', email);
        expect(after.error).toBeNull();
        expect(after.data).toHaveLength(1);
        expect(after.data![0]).toMatchObject({ id: userId, name, is_verified: true, has_pledged: pledged });
        expect(after.data![0]!.slug).toMatch(/^email-link-newcomer/);
      } finally {
        if (userId) await deleteTestUsers([userId]);
      }
    });
  }

  test('should validate form fields', async ({ page }) => {
    await page.goto('/sign-pledge');

    // Test invalid email
    await page.locator('input#name').fill('Test User');
    await page.locator('input#email').fill('invalid-email');

    // Try to submit
    await page.getByRole('button', { name: /sign the pledge/i }).click();

    // Should still be on the page (HTML5 validation prevents submission)
    await expect(page).toHaveURL(/sign-pledge/);
  });

  test('should show character count for reason field', async ({ page }) => {
    await page.goto('/sign-pledge');

    const reasonField = page.locator('textarea#reason');
    await reasonField.fill('Test reason');

    // Should show character count
    await expect(page.getByText(/\/280/i)).toBeVisible();
  });

  test('should have "Already Pledged? Log In" link', async ({ page }) => {
    await page.goto('/sign-pledge');

    // Find the login link
    const loginLink = page.getByRole('button', { name: /already pledged.*log in/i });
    await expect(loginLink).toBeVisible();

    // Click it
    await loginLink.click();

    // Should show login form (might be same page or different page)
    // Check for email input with login context
    await expect(page.getByRole('textbox', { name: /email/i })).toBeVisible();
  });
});
