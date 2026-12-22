/**
 * P1896: a person accepts a terms notice and is not asked again. The answer used to be recorded but never reach their
 * profile, and the notice closed as if it had. Runs against the test DB with a throwaway user.
 */
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';

const NOTICE = '[role="dialog"], section[aria-label="Terms update"]';
let person: TestUser;
test.beforeAll(async () => { person = await createTestUser({ name: 'P1896 Terms' }); });
test.afterAll(async () => { if (person) await deleteTestUser(person.user.id); });

// v1.3 is behind a version that needed consent (popup); v2.2 is only behind a notice (banner).
for (const [kind, version] of [['popup', 'v1.3'], ['banner', 'v2.2']] as const) {
  test(`smoke: an answered terms ${kind} does not come back`, async ({ page }, testInfo) => {
    const { error } = await supabaseAdmin.from('profiles').update({ accepted_terms_version: version }).eq('id', person.user.id);
    if (error) throw error;
    await setTestSession(page, person.email);
    await page.goto('/groups');
    await expect(page.locator(NOTICE)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`${kind}-asked.png`) });
    const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().includes('/rest/v1/profiles'));
    await page.getByRole('button', { name: /agree and continue|^continue$/i }).click();
    expect((await saved).status()).toBeLessThan(300);
    await expect(page.locator(NOTICE)).toBeHidden();

    const checked = page.waitForResponse((r) => r.url().includes('select=accepted_terms_version') && r.ok());
    await page.reload();
    await checked;
    await expect(page.getByRole('heading', { name: 'Clarity Groups' })).toBeVisible();
    await page.waitForTimeout(2000); // the notice loads its text after the check; absence needs a moment
    await expect(page.locator(NOTICE)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`${kind}-after-reload.png`) });
  });
}
