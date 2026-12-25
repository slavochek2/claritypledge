/**
 * P1768: readers who come through a letter or agreement link are asked for the terms once, and an
 * email reply is kept. Email replies need this branch's confirm-letter-response: set P1768_CONFIRM_URL to
 * a running copy of it (the deployed one may be older), otherwise those two tests are skipped.
 */
import { test, expect, type Page } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, deleteTestUsers, generateTestEmail, type TestUser } from './helpers/test-user';
import { createTestStory, deleteTestStory } from './helpers/test-story';
import { createFullTestLetter, createTestDoc, deleteTestLetter, getTestStoryVersionId } from './helpers/test-letter';
import { CURRENT_TERMS_VERSION } from '../src/lib/constants';

test.use({ video: 'off', storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'default', timeout: 90_000 });

const CONFIRM_URL = process.env.P1768_CONFIRM_URL;
const made: string[] = [];
const letters: string[] = [];
let sender: TestUser;
let storyId: string;
let docId: string;
let publicLetter: string;

async function newAccount(meta: Record<string, unknown> = {}, app: Record<string, unknown> = {}) {
  const email = generateTestEmail();
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, email_confirm: false, user_metadata: { name: 'Terms Tester', ...meta }, app_metadata: app });
  expect(error).toBeNull();
  made.push(data.user!.id);
  return { id: data.user!.id, email };
}

async function tokenFor(email: string) {
  const { data, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email });
  expect(error).toBeNull();
  return data!.properties!.hashed_token;
}

async function saved(id: string) {
  const { data: p } = await supabaseAdmin.from('profiles').select('accepted_terms_version').eq('id', id).maybeSingle();
  const { data: rows } = await supabaseAdmin.from('terms_acceptances').select('terms_version').eq('user_id', id);
  return { version: p?.accepted_terms_version ?? null, records: rows?.length };
}

const repliesOf = async (id: string) =>
  (await supabaseAdmin.from('letter_deliveries').select('status').eq('letter_id', publicLetter).eq('receiver_profile_id', id)).data?.map((d) => d.status);

const ratingsOf = async (id: string) =>
  (await supabaseAdmin.from('story_verifications').select('listener_rating').eq('story_id', storyId).eq('listener_id', id)).data?.map((r) => r.listener_rating);

const dialogs = (page: Page) => page.getByRole('dialog');
const sitePopup = (page: Page) => dialogs(page).filter({ hasText: 'To continue, you need to agree to them' });
const accepted = { version: CURRENT_TERMS_VERSION, records: 1 };
const nothing = { version: null, records: 0 };

async function accept(page: Page) {
  await sitePopup(page).getByRole('button', { name: 'Agree and continue' }).click();
  await expect(dialogs(page)).toHaveCount(0, { timeout: 20_000 });
}

/** No popup for a while, also after a reload, and nothing more is saved. */
async function staysQuiet(page: Page, id: string) {
  await page.reload();
  await page.waitForTimeout(4000);
  await expect(dialogs(page)).toHaveCount(0);
  expect(await saved(id)).toEqual(accepted);
}

test.beforeAll(async () => {
  sender = await createTestUser({ name: 'P1768 Sender' });
  storyId = (await createTestStory(sender.user.id, { title: 'P1768', content: 'A story for the terms test.' })).id;
  docId = (await createTestDoc(sender.user.id, 'P1768 Doc')).id;
  const versionId = await getTestStoryVersionId(storyId);
  const { letter } = await createFullTestLetter(sender.user.id, docId, [{ storyId, versionId, prediction: 5 }], {}, { mode: 'one-to-many' });
  publicLetter = letter.id;
  letters.push(letter.id);
});

test.afterAll(async () => {
  if (made.length > 0) await supabaseAdmin.from('terms_acceptances').delete().in('user_id', made);
  for (const id of letters) await deleteTestLetter(id);
  if (made.length > 0) expect(await deleteTestUsers(made)).toMatchObject({ failed: 0 });
  if (storyId) await deleteTestStory(storyId);
  if (docId) await supabaseAdmin.from('clarity_docs').delete().eq('id', docId);
  if (sender) await deleteTestUser(sender.user.id);
});

test('private letter or agreement link: the answer given before the link counts once, no popup', async ({ page }) => {
  const nonce = randomBytes(24).toString('hex');
  const u = await newAccount({}, { pending_terms: { version: CURRENT_TERMS_VERSION, issued_at: new Date().toISOString(), nonce } });
  await page.goto(`/auth/verify?${new URLSearchParams({ token_hash: await tokenFor(u.email), type: 'magiclink', source: 'signup', redirect: '/events', terms_nonce: nonce })}`);
  await page.waitForURL('**/events', { timeout: 30_000 });
  await expect.poll(() => saved(u.id), { timeout: 20_000 }).toEqual(accepted);
  await staysQuiet(page, u.id);
});

test("the same link with somebody else's code: the popup asks, nothing is saved", async ({ page }) => {
  const u = await newAccount({}, { pending_terms: { version: CURRENT_TERMS_VERSION, issued_at: new Date().toISOString(), nonce: randomBytes(24).toString('hex') } });
  await page.goto(`/auth/verify?${new URLSearchParams({ token_hash: await tokenFor(u.email), type: 'magiclink', source: 'signup', redirect: '/events', terms_nonce: randomBytes(24).toString('hex') })}`);
  await expect(sitePopup(page)).toBeVisible({ timeout: 30_000 });
  expect(await saved(u.id)).toEqual(nothing);
});

test('private letter: two popups, one answer closes both', async ({ page }) => {
  const u = await newAccount();
  await page.goto(`/auth/verify?${new URLSearchParams({ token_hash: await tokenFor(u.email), type: 'magiclink', source: 'signup', redirect: '/events' })}`);
  await expect(sitePopup(page)).toBeVisible({ timeout: 30_000 });
  const versionId = await getTestStoryVersionId(storyId);
  const { letter, delivery } = await createFullTestLetter(sender.user.id, docId, [{ storyId, versionId, prediction: 5 }], { email: u.email, profileId: u.id }, { mode: 'one-to-one' });
  letters.push(letter.id);
  await page.goto(`/letter/${letter.id}?token=${delivery.invitationToken}`);
  // By selector: the popup behind is hidden from a role search, and either one can be in front.
  const all = page.locator('[role=dialog]');
  await expect(all.filter({ hasText: 'To continue, you need to agree to them' })).toHaveCount(1, { timeout: 30_000 });
  await expect(all.filter({ hasText: 'To open this letter, you need to agree to them' })).toHaveCount(1, { timeout: 30_000 });
  expect(await saved(u.id)).toEqual(nothing);
  // Whichever is on top takes the click.
  const top = dialogs(page); // a role search finds only the one in front
  const box = top.locator('#stale-terms-accept');
  if (await box.count()) await box.click();
  await top.getByRole('button', { name: 'Agree and continue' }).click();
  await expect(dialogs(page)).toHaveCount(0, { timeout: 20_000 });
  expect(await saved(u.id)).toEqual(accepted);
  await page.waitForTimeout(3000);
  await expect(dialogs(page)).toHaveCount(0);
});

// P1842: the reply is saved too, and only then leaves the browser.
test('Google reader of a public letter: asked once, saved once', async ({ page, baseURL }) => {
  const u = await newAccount({ full_name: 'Terms Tester', picture: 'https://example.com/p.png', iss: 'https://accounts.google.com' });
  await page.goto('/about');
  await page.evaluate(([id, story]) => sessionStorage.setItem(`letter-response-draft-${id}`, JSON.stringify({ letterId: id, ratings: [{ storyId: story, rating: 7 }], positions: [] })), [publicLetter, storyId] as const);
  const cb = `${baseURL}/auth/callback?${new URLSearchParams({ source: 'signup', redirect: `/letter/${publicLetter}/confirm` })}`;
  await page.goto(`/auth/verify?token_hash=${await tokenFor(u.email)}&type=magiclink&redirect_to=${encodeURIComponent(cb)}`);
  await expect(sitePopup(page)).toBeVisible({ timeout: 40_000 });
  expect(await saved(u.id)).toEqual(nothing);
  await accept(page);
  await expect.poll(() => saved(u.id), { timeout: 20_000 }).toEqual(accepted);
  await expect.poll(async () => (await supabaseAdmin.from('story_verifications').select('listener_rating').eq('story_id', storyId).eq('listener_id', u.id)).data, { timeout: 20_000 }).toEqual([{ listener_rating: 7 }]);
  await expect.poll(() => page.evaluate((id) => sessionStorage.getItem(`letter-response-draft-${id}`), publicLetter), { timeout: 20_000 }).toBeNull();
  await page.goto('/events');
  await staysQuiet(page, u.id);
});

/** The real reply form. The mail request is stopped; its effect (a stored reply) is made here. */
async function replyByEmail(page: Page) {
  const u = await newAccount();
  await page.route('**/functions/v1/request-letter-response-signin', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  await page.goto('/about');
  await page.evaluate(([id, story]) => sessionStorage.setItem(`letter-response-draft-${id}`, JSON.stringify({ letterId: id, ratings: [{ storyId: story, rating: 7 }], positions: [] })), [publicLetter, storyId] as const);
  await page.goto(`/signup?${new URLSearchParams({ source: 'letter-response', letterId: publicLetter, senderName: 'Sender', redirect: `/letter/${publicLetter}/confirm` })}`);
  await page.locator('#signup-name').fill('Terms Tester');
  await page.locator('#signup-email').fill(u.email);
  await page.locator('button[type=submit]').click();
  await expect(page.getByText(/check your email/i).first()).toBeVisible({ timeout: 20_000 });
  // What the server does when that request arrives (its own tests cover it): a profile with no version, and the stored reply.
  const slug = `p1768-${randomBytes(5).toString('hex')}`;
  const { error: pErr } = await supabaseAdmin.from('profiles').insert({ id: u.id, email: u.email, name: 'Terms Tester', slug, avatar_color: '#0044CC', is_verified: true, has_pledged: false, accepted_terms_version: null, pledge_version: 2 });
  expect(pErr).toBeNull();
  const token = await tokenFor(u.email);
  const { error } = await supabaseAdmin.from('letter_response_pending').insert({ emailed_token_digest: createHash('sha256').update(token).digest('hex'), user_id: u.id, letter_id: publicLetter, name: 'Terms Tester', ratings_json: [{ storyId, rating: 7 }], positions_json: [], terms_version: CURRENT_TERMS_VERSION });
  expect(error).toBeNull();
  return { ...u, token };
}

/** Sends the page's confirm call to the copy named by P1768_CONFIRM_URL. */
async function useOwnConfirmServer(page: Page) {
  const calls: number[] = [];
  await page.route('**/functions/v1/confirm-letter-response', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    const res = await fetch(CONFIRM_URL!, { method: 'POST', headers: { 'content-type': 'application/json', authorization: req.headers()['authorization'] ?? '' }, body: req.postData() ?? '' });
    calls.push(res.status);
    await route.fulfill({ status: res.status, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: await res.text() });
  });
  return calls;
}

test.describe('email reply to a public letter', () => {
  test.skip(!CONFIRM_URL, 'needs P1768_CONFIRM_URL');

  test('same browser: the tick is saved once, no popup, the reply is kept', async ({ page }) => {
    const calls = await useOwnConfirmServer(page);
    const u = await replyByEmail(page);
    expect(await saved(u.id)).toEqual(nothing);
    await page.goto(`/letter/${publicLetter}/confirm?token_hash=${u.token}`);
    await expect.poll(() => saved(u.id), { timeout: 30_000 }).toEqual(accepted);
    await expect.poll(() => repliesOf(u.id), { timeout: 30_000 }).toEqual(['completed']);
    await expect.poll(() => ratingsOf(u.id), { timeout: 20_000 }).toEqual([7]);
    await expect.poll(() => calls, { timeout: 20_000 }).toContain(200);
    await staysQuiet(page, u.id);
  });

  test('another browser: the reply is kept, nothing is marked until the popup is answered', async ({ page, browser, baseURL }) => {
    const u = await replyByEmail(page);
    const other = await (await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })).newPage();
    const calls = await useOwnConfirmServer(other);
    await other.goto(`/letter/${publicLetter}/confirm?token_hash=${u.token}`);
    await expect(sitePopup(other)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => repliesOf(u.id), { timeout: 30_000 }).toEqual(['completed']);
    await expect.poll(() => ratingsOf(u.id), { timeout: 20_000 }).toEqual([7]);
    await expect.poll(() => calls, { timeout: 20_000 }).toContain(200);
    expect(await saved(u.id)).toEqual(nothing);
    await accept(other);
    await expect.poll(() => saved(u.id), { timeout: 20_000 }).toEqual(accepted);
    await other.context().close();
  });
});
