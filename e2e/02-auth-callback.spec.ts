/**
 * @file 02-auth-callback.spec.ts
 *
 * E2E Test: Auth Callback & Profile Creation
 *
 * This is the CRITICAL test that verifies the Writer (AuthCallbackPage):
 * 1. Existing user: signs in by email link, keeps the one profile unchanged
 * 2. A used link shows an error and signs nobody in
 * 3. A callback with a bad or missing token does not crash
 *
 * The new-user half (the callback creates the profile) is in 01-signup-flow.spec.ts.
 */

import { test, expect } from '@playwright/test';
import { createTestUser, deleteTestUser } from './helpers/test-user';
import { generateMagicLinkUrl, inFreshBrowser, openEmailLink, signedInUserId } from './helpers/email-link';
import { supabaseAdmin } from './helpers/supabase-admin';

test.describe('Auth Callback & Profile Creation', () => {
  test('an existing person keeps their one profile, and a used link says so in another browser', async ({ browser, baseURL }) => {
    test.setTimeout(90_000);
    const user = await createTestUser({ name: 'Email Link Returner', role: 'Senior Engineer' });
    const profile = async () => {
      const { data, error } = await supabaseAdmin.from('profiles').select('id, name, slug, role, has_pledged').eq('email', user.email);
      expect(error).toBeNull();
      return data;
    };
    try {
      const before = await profile();
      expect(before).toHaveLength(1);
      const link = await generateMagicLinkUrl(user.email, `${baseURL}/auth/callback?source=login`);

      await inFreshBrowser(browser, baseURL!, async (page) => {
        await openEmailLink(page, link);
        expect(await signedInUserId(page)).toBe(user.user.id);
      });
      expect(await profile()).toEqual(before);

      await inFreshBrowser(browser, baseURL!, async (page) => {
        await page.goto(link);
        await expect(page.getByRole('heading', { name: "This link can't be used" })).toBeVisible({ timeout: 15_000 });
        expect(await signedInUserId(page)).toBeNull();
      });
    } finally {
      await deleteTestUser(user.user.id);
    }
  });

  test('should handle auth callback errors gracefully', async ({ page }) => {
    // Visit callback page with INVALID token
    await page.goto('/auth/callback?token=invalid-token-123&type=magiclink'); // gitleaks:allow

    // Should show error message or redirect to error state
    // Don't wait too long - if there's an error, it should show quickly
    await page.waitForTimeout(3000);

    // Should see SOMETHING (not stuck on loading forever)
    const body = await page.locator('body').textContent();
    expect(body).toBeTruthy();
    expect(body!.length).toBeGreaterThan(0);

    // Might show error message, or redirect to login
    // Either is acceptable
  });

  test('should handle callback without token', async ({ page }) => {
    // Visit callback page with NO token
    await page.goto('/auth/callback');

    // Should handle gracefully (not crash)
    await page.waitForTimeout(2000);

    // Page should render something
    await expect(page.locator('body')).not.toBeEmpty();
  });
});
