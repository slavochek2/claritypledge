/**
 * @file p1935-letter-follows-the-account.spec.ts
 * P1935: a private letter is open in one tab; someone signs in through their own link in another tab of the same browser,
 * which signs them in in both. The first tab must end up showing what that person may see. Set P1935_SHOTS for pictures.
 */
import { test, expect, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestStory, deleteTestStory } from './helpers/test-story';
import { createFullTestLetter, createTestDoc, deleteTestLetter, getTestStoryVersionId } from './helpers/test-letter';

const TEXT = 'A private story only the receiver may read.';
let sender: TestUser, receiver: TestUser, other: TestUser;
let storyId = '', docId = '', letterId = '', deliveryId = '', token = '';

test.describe('P1935: a letter is shown only to the account it was loaded for', () => {
  test.beforeEach(async () => {
    sender = await createTestUser({ name: 'P1935 Sender' });
    receiver = await createTestUser({ name: 'P1935 Receiver' });
    other = await createTestUser({ name: 'P1935 Other' });
    storyId = (await createTestStory(sender.user.id, { title: 'P1935', content: TEXT })).id;
    docId = (await createTestDoc(sender.user.id, 'P1935 Doc')).id;
    const made = await createFullTestLetter(
      sender.user.id, docId, [{ storyId, versionId: await getTestStoryVersionId(storyId), prediction: 5 }],
      { email: receiver.email, profileId: receiver.user.id },
    );
    letterId = made.letter.id;
    deliveryId = made.delivery.id;
    token = made.delivery.invitationToken;
  });
  test.afterEach(async () => {
    if (letterId) await deleteTestLetter(letterId);
    if (storyId) await deleteTestStory(storyId);
    if (docId) await supabaseAdmin.from('clarity_docs').delete().eq('id', docId);
    for (const u of [sender, receiver, other]) if (u?.user?.id) await deleteTestUser(u.user.id);
  });

  const shot = async (page: Page, name: string) => {
    if (process.env.P1935_SHOTS) await page.screenshot({ path: `${process.env.P1935_SHOTS}/${name}.png` });
  };
  /** A person's own sign-in link, opened in a second tab. */
  const signInElsewhere = async (page: Page, who: TestUser) => {
    const { data, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email: who.email });
    expect(error).toBeNull();
    const tab = await page.context().newPage();
    await tab.goto(`/auth/verify?${new URLSearchParams({ token_hash: data!.properties!.hashed_token, type: 'magiclink', source: 'login', redirect: '/events' })}`);
    await tab.waitForURL('**/events', { timeout: 30_000 });
    await tab.close();
  };

  for (const stage of ['cover', 'reading'] as const) {
    test(`${stage}: the letter leaves the first tab when someone else signs in`, async ({ page }) => {
      await setTestSession(page, receiver.email);
      await page.goto(`/letter/${deliveryId}`);
      const button = page.getByRole('button', { name: 'Open the Letter' });
      await expect(button).toBeVisible({ timeout: 30_000 });
      if (stage === 'reading') {
        await button.click();
        await expect(page.getByText(TEXT).first()).toBeVisible({ timeout: 20_000 });
      }
      await shot(page, `${stage}-receiver`);
      await signInElsewhere(page, other);
      await expect(page.getByText('Letter not found')).toBeVisible({ timeout: 20_000 });
      await expect(button).toHaveCount(0);
      await expect(page.getByText(TEXT)).toHaveCount(0);
      await shot(page, `${stage}-other`);
    });
  }

  test('opened signed out: someone else signing in sees that the link is not theirs', async ({ page }) => {
    await page.goto(`/letter/${deliveryId}?token=${token}`);
    const button = page.getByRole('button', { name: 'Open the Letter' });
    await expect(button).toBeVisible({ timeout: 30_000 });
    await signInElsewhere(page, other);
    await expect(page.getByText('This link is for a different account')).toBeVisible({ timeout: 20_000 });
    await expect(button).toHaveCount(0);
    await shot(page, 'signed-out-then-other');
  });

  test('opened signed out: the receiver signing in keeps the letter on screen, with no loading in between', async ({ page }) => {
    await page.goto(`/letter/${deliveryId}?token=${token}`);
    const button = page.getByRole('button', { name: 'Open the Letter' });
    await expect(button).toBeVisible({ timeout: 30_000 });
    await button.evaluate((el) => { (el as HTMLElement).dataset.seen = 'before'; });
    const checked = page.waitForResponse((r) => r.url().includes('/rpc/get_letter_for_reading') && r.request().method() === 'POST', { timeout: 30_000 });
    await signInElsewhere(page, receiver);
    expect((await (await checked).json()).delivery.is_intended_recipient).toBe(true);
    await page.waitForTimeout(500); // long enough for a wrong reaction to that answer to show
    await expect(button).toHaveAttribute('data-seen', 'before'); // the same button: never taken away
    await button.click();
    await expect(page.getByText(TEXT).first()).toBeVisible({ timeout: 20_000 });
  });
});
