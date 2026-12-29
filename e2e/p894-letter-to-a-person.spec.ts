/**
 * P894: a finished private letter can have no recipient profile: the recipient deleted their account (the letter then keeps a
 * stand-in name), or was only ever known by email. The author's results page called such a letter a "Public link letter".
 */
import { test, expect, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, setTestSession, deleteTestUser, type TestUser } from './helpers/test-user';
import { createTestStory, deleteTestStory } from './helpers/test-story';
import { createFullTestLetter, createTestDelivery, deleteTestLetter, createTestDoc, getTestStoryVersionId } from './helpers/test-letter';

const PUBLIC = 'Public link letter';
const EMAIL = 'p894-a-rather-long-address-of-somebody@example.com';

test.describe('P894: whose results are these', () => {
  test.describe.configure({ timeout: 90_000 });
  let author: TestUser;
  let docId: string;
  let storyId: string;
  const letters: string[] = [];
  const url = { named: '', emailOnly: '', publicLink: '', noPerson: '' };

  test.beforeAll(async () => {
    author = await createTestUser({ name: 'Ada Author' });
    docId = (await createTestDoc(author.user.id, 'P894 doc')).id;
    storyId = (await createTestStory(author.user.id, { title: 'P894 story', content: 'We agreed on Friday, not Thursday.' })).id;
    const stories = [{ storyId, versionId: await getTestStoryVersionId(storyId), prediction: 6, position: 0 }];

    const priv = await createFullTestLetter(author.user.id, docId, stories, { email: 'p894-anna@example.com' });
    letters.push(priv.letter.id);
    const { error } = await supabaseAdmin.from('letter_deliveries').update({ receiver_name: 'Deleted user', receiver_email: null }).eq('id', priv.delivery.id);
    if (error) throw error;
    const second = await createTestDelivery(priv.letter.id, { receiverEmail: EMAIL });
    for (const id of [priv.delivery.id, second.id]) {
      const done = await supabaseAdmin.from('letter_deliveries').update({ status: 'completed', completed_at: new Date().toISOString() }).eq('id', id);
      if (done.error) throw done.error;
    }
    url.named = `/letter/${priv.letter.id}/results?delivery=${priv.delivery.id}`;
    url.emailOnly = `/letter/${priv.letter.id}/results?delivery=${second.id}`;
    url.noPerson = `/letter/${priv.letter.id}/results`;

    const pub = await createFullTestLetter(author.user.id, docId, stories, {}, { mode: 'one-to-many' });
    letters.push(pub.letter.id);
    url.publicLink = `/letter/${pub.letter.id}/results?delivery=${pub.delivery.id}`;
  });

  test.afterAll(async () => {
    for (const id of letters) await deleteTestLetter(id).catch(() => {});
    await deleteTestStory(storyId).catch(() => {});
    await deleteTestUser(author.user.id);
  });

  let errors: string[] = [];
  test.afterEach(() => { expect(errors).toEqual([]); });
  const open = async (page: Page, path: string) => {
    errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|net::ERR|Failed to load resource/i.test(m.text())) errors.push(m.text()); });
    await setTestSession(page, author.email);
    await page.goto(path);
    await expect(page.getByText('We agreed on Friday, not Thursday.')).toBeVisible({ timeout: 30_000 });
  };

  test('a recipient who deleted their account', async ({ page }) => {
    await open(page, url.named);
    await expect(page.getByLabel('Letter to Deleted user')).toBeVisible();
    await expect(page.getByText(PUBLIC)).toHaveCount(0);
  });

  test('a recipient known only by email, at 320 px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page, url.emailOnly);
    await expect(page.getByLabel(`Letter to ${EMAIL}`)).toBeVisible();
    const label = page.getByText('Letter to', { exact: true });
    expect((await label.boundingBox())!.height).toBeLessThan(26); // one line: a long name gives way, not the label
    await expect(page.getByText(PUBLIC)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('a private letter opened without a person in the address does not call itself public', async ({ page }) => {
    await open(page, url.noPerson);
    await expect(page.getByLabel(/^Letter to/)).toHaveCount(0);
    await expect(page.getByText(PUBLIC)).toHaveCount(0);
  });

  test('control: a public link letter still says so', async ({ page }) => {
    await open(page, url.publicLink);
    await expect(page.getByText(PUBLIC)).toBeVisible();
  });
});
