/**
 * P1893: one answer to a terms notice counts on every device the person uses.
 * Two browser contexts are two devices signed in to one account, against the test DB.
 */
import { test, expect, type Browser } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';

const BEHIND = 'v1.3';
const NEWER_THAN_THIS_BUILD = 'v99.0';
const NOTICE = '[role="dialog"], section[aria-label="Terms update"]';

let person: TestUser;
test.beforeAll(async () => { person = await createTestUser({ name: 'P1893 Two Devices' }); });
test.afterAll(async () => { if (person) await deleteTestUser(person.user.id); });

async function setVersion(version: string) {
  const { error } = await supabaseAdmin.from('profiles').update({ accepted_terms_version: version }).eq('id', person.user.id);
  if (error) throw error;
}
async function savedVersion(): Promise<string | null> {
  const { data, error } = await supabaseAdmin.from('profiles').select('accepted_terms_version').eq('id', person.user.id).single();
  if (error) throw error;
  return data.accepted_terms_version;
}
async function device(browser: Browser, width: number) {
  const context = await browser.newContext({ viewport: { width, height: 740 } });
  const page = await context.newPage();
  await setTestSession(page, person.email);
  return { context, page };
}

test('smoke: answered on the computer, the notice already open on the phone goes away', async ({ browser }, testInfo) => {
  await setVersion(BEHIND);
  const computer = await device(browser, 1280);
  const phone = await device(browser, 375);
  await computer.page.goto('/groups');
  await phone.page.goto('/groups');
  await expect(computer.page.locator(NOTICE)).toBeVisible();
  await expect(phone.page.locator(NOTICE)).toBeVisible();
  await phone.page.screenshot({ path: testInfo.outputPath('phone-before.png') });

  await computer.page.getByRole('button', { name: /agree and continue|^continue$/i }).click();
  await expect(computer.page.locator(NOTICE)).toBeHidden();
  const answered = await savedVersion();
  expect(answered).not.toBe(BEHIND);

  await phone.page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); }); // back to the app
  await expect(phone.page.locator(NOTICE)).toBeHidden();
  await phone.page.screenshot({ path: testInfo.outputPath('phone-after.png') });
  expect(await savedVersion()).toBe(answered);
  await computer.context.close();
  await phone.context.close();
});

test('an app older than the accepted terms does not ask', async ({ browser }, testInfo) => {
  await setVersion(NEWER_THAN_THIS_BUILD);
  const phone = await device(browser, 375);
  const checked = phone.page.waitForResponse((r) => r.url().includes('select=accepted_terms_version') && r.ok());
  await phone.page.goto('/groups');
  await checked;
  await expect(phone.page.getByRole('heading', { name: 'Clarity Groups' })).toBeVisible();
  await phone.page.waitForTimeout(2000); // the notice loads its text after the check; absence needs a moment
  await expect(phone.page.locator(NOTICE)).toHaveCount(0);
  await phone.page.screenshot({ path: testInfo.outputPath('phone-older-build.png') });
  expect(await savedVersion()).toBe(NEWER_THAN_THIS_BUILD);
  await phone.context.close();
});
