/**
 * P1923: the site acts for a person only when that person started it. Real accounts, a real session, the stored rows.
 * The letter half needs this branch's two letter functions on the TEST server in use.
 */
import { createHash } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { passwordAsGoogle } from './helpers/google-session';
import { createTestUser, deleteTestUsers, setTestSession, TEST_PASSWORD, type TestUser } from './helpers/test-user';
import { createTestEvent, deleteTestEvent, type TestEvent } from './helpers/test-event';
import { createTestPoint, deleteTestPoint, type TestPoint } from './helpers/test-point';
import { createTestStory, deleteTestStory } from './helpers/test-story';
import { createTestOrganization, deleteTestOrganization, type TestOrganization } from './helpers/test-organization';
import { createFullTestLetter, createTestDoc, deleteTestLetter, getTestStoryVersionId } from './helpers/test-letter';
import { generateMagicLinkUrl, inFreshBrowser } from './helpers/email-link';
import { CURRENT_TERMS_VERSION } from '../src/lib/constants';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'default', timeout: 90_000 });

const GOOGLE = 'https://accounts.google.com';
const people: string[] = [];
let host: TestUser;
let event: TestEvent;
let point: TestPoint;
let org: TestOrganization;
let storyId: string;
let docId: string;
let letterId: string;

async function member() {
  const u = await createTestUser({ name: 'P1923 Member' });
  people.push(u.user.id);
  const { error } = await supabaseAdmin.from('profiles').update({ has_pledged: false }).eq('id', u.user.id); // the helper makes pledgers
  expect(error).toBeNull();
  return { id: u.user.id, email: u.email };
}

const callbackFor = {
  pledge: () => '/auth/callback?source=pledge',
  rsvp: () => `/auth/callback?source=login&redirect=${encodeURIComponent(`/events/${event.slug}`)}&action=rsvp`,
  join: () => `/auth/callback?source=login&redirect=${encodeURIComponent(`/groups/${org.slug}/join`)}&action=join-org`,
  position: () => `/auth/callback?source=login&action=set-position&pointId=${point.id}&position=agree&redirect=${encodeURIComponent(`/point/${point.id}`)}`,
};

/** Everything the callback could have done for this person. */
async function doneFor(id: string) {
  const [profile, seats, groups, positions] = await Promise.all([
    supabaseAdmin.from('profiles').select('has_pledged').eq('id', id).single(),
    supabaseAdmin.from('event_rsvps').select('event_id').eq('event_id', event.id).eq('profile_id', id),
    supabaseAdmin.from('membership').select('org_id').eq('org_id', org.id).eq('user_id', id),
    supabaseAdmin.from('point_positions').select('position').eq('point_id', point.id).eq('user_id', id),
  ]);
  for (const r of [profile, seats, groups, positions]) expect(r.error).toBeNull();
  return { pledged: profile.data!.has_pledged as boolean, seats: seats.data!.length, groups: groups.data!.length, positions: positions.data!.map((p) => p.position) };
}
const nothing = { pledged: false, seats: 0, groups: 0, positions: [] };

const leavesSignIn = (page: Page) => page.waitForURL((u) => !u.pathname.startsWith('/auth/'), { timeout: 30_000 });

test.beforeAll(async () => {
  host = await createTestUser({ name: 'P1923 Host' });
  people.push(host.user.id);
  org = await createTestOrganization({ slug: `p1923-org-${Date.now()}`, name: 'P1923 Group' });
  event = await createTestEvent(host.user.id, new Date(Date.now() + 7 * 864e5));
  point = await createTestPoint(host.user.id, { statement: `P1923 point ${Date.now()}` });
  storyId = (await createTestStory(host.user.id, { title: 'P1923', content: 'A story for the letter test.' })).id;
  docId = (await createTestDoc(host.user.id, 'P1923 Doc')).id;
  const versionId = await getTestStoryVersionId(storyId);
  letterId = (await createFullTestLetter(host.user.id, docId, [{ storyId, versionId, prediction: 5 }], {}, { mode: 'one-to-many' })).letter.id;
});

test.afterAll(async () => {
  if (letterId) await deleteTestLetter(letterId);
  if (storyId) await deleteTestStory(storyId);
  if (docId) await supabaseAdmin.from('clarity_docs').delete().eq('id', docId);
  if (point) await deleteTestPoint(point.id);
  if (event) await deleteTestEvent(event.id);
  if (org) await deleteTestOrganization(org.id);
  if (people.length > 0) expect(await deleteTestUsers(people)).toMatchObject({ failed: 0 });
});

test('a signed-in member who opens a crafted sign-in address: nothing is done in their name', async ({ page }) => {
  const u = await member();
  await setTestSession(page, u.email);
  for (const address of Object.values(callbackFor)) {
    await page.goto(address());
    await leavesSignIn(page);
    await page.waitForTimeout(1500); // a write started by the page would have landed
    expect(await doneFor(u.id), address()).toEqual(nothing);
  }
});

for (const [name, expected] of [
  ['pledge', { ...nothing, pledged: true }],
  ['rsvp', { ...nothing, seats: 1 }],
  ['position', { ...nothing, positions: ['agree'] }],
] as const) {
  test(`the emailed link, opened in a browser that never saw this person, still does it: ${name}`, async ({ browser, baseURL }) => {
    const u = await member();
    const link = await generateMagicLinkUrl(u.email, `${baseURL}${callbackFor[name]()}`);
    await inFreshBrowser(browser, baseURL!, async (page) => {
      await page.goto(link);
      await leavesSignIn(page);
      await expect.poll(() => doneFor(u.id), { timeout: 20_000 }).toEqual(expected);
    });
  });
}

for (const [name, expected] of [
  ['rsvp', { ...nothing, seats: 1 }],
  ['join', { ...nothing, groups: 1 }],
  ['position', { ...nothing, positions: ['agree'] }],
] as const) test(`Continue with Google still does it: ${name}`, async ({ page }) => {
  const u = await member();
  let returnTo = '';
  const asGoogle = await passwordAsGoogle(page);
  // Google cannot be driven from a test, so its page is a stand-in on its own origin (as in p1913-back-after-google).
  await page.route('**/auth/v1/authorize?**', (route) => {
    returnTo = new URL(route.request().url()).searchParams.get('redirect_to')!;
    return route.fulfill({ contentType: 'text/html', body: `<script>location.replace('${GOOGLE}/confirm')</script>` });
  });
  await page.route(`${GOOGLE}/confirm`, (route) => {
    const back = new URL(returnTo);
    return route.fulfill({ contentType: 'text/html', body: `<a href="${back.href}${back.search ? '&' : '?'}code=abc">Continue</a>` });
  });
  await page.route('**/auth/v1/token?grant_type=pkce', async (route) => {
    const res = await fetch(route.request().url().replace('grant_type=pkce', 'grant_type=password'), {
      method: 'POST',
      headers: { apikey: route.request().headers().apikey!, 'content-type': 'application/json' },
      body: JSON.stringify({ email: u.email, password: TEST_PASSWORD }),
    });
    return route.fulfill({ status: res.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(asGoogle(await res.json())) });
  });
  await page.goto(callbackFor[name]().replace('/auth/callback', '/login'));
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await page.getByText('Continue', { exact: true }).click();
  await expect.poll(() => doneFor(u.id), { timeout: 30_000 }).toEqual(expected);
});

test.describe('a stored letter reply', () => {
  const ratings = async (id: string) =>
    (await supabaseAdmin.from('story_verifications').select('listener_rating').eq('story_id', storyId).eq('listener_id', id)).data!.map((r) => r.listener_rating);

  /** What request-letter-response-signin stores; anyone can make it do so for any address. */
  async function storeReply(id: string, token: string | null) {
    const { error } = await supabaseAdmin.from('letter_response_pending').insert({
      user_id: id, letter_id: letterId, name: 'P1923 Member', ratings_json: [{ storyId, rating: 7 }], positions_json: [],
      terms_version: CURRENT_TERMS_VERSION, emailed_token_digest: token && createHash('sha256').update(token).digest('hex'),
    });
    expect(error).toBeNull();
  }
  async function tokenFor(email: string) {
    const { data, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email });
    expect(error).toBeNull();
    return data.properties!.hashed_token;
  }
  /** Opens the page and waits for the server's last answer to the save. */
  async function openConfirm(page: Page, query = '') {
    const answers: number[] = [];
    page.on('response', (r) => { if (r.url().includes('/functions/v1/confirm-letter-response') && r.request().method() === 'POST') answers.push(r.status()); });
    await page.goto(`/letter/${letterId}/confirm${query}`);
    return answers;
  }

  test('planted by a stranger: a signed-in visit saves nothing, and the reply waits for its email', async ({ page }) => {
    const u = await member();
    await storeReply(u.id, 'sent-to-the-mailbox');
    await setTestSession(page, u.email);
    const answers = await openConfirm(page);
    await expect.poll(() => answers, { timeout: 30_000 }).toEqual([410]);
    expect(await ratings(u.id)).toEqual([]);
    // Without answers the page opens the letter, which notes that this reader opened it. Nothing is answered for them.
    const { data } = await supabaseAdmin.from('letter_deliveries').select('status').eq('letter_id', letterId).eq('receiver_profile_id', u.id);
    expect(data!.map((d) => d.status)).not.toContain('completed');
    expect((await supabaseAdmin.from('letter_response_pending').select('user_id').eq('user_id', u.id)).data).toHaveLength(1);
  });

  test('stored before the change: a password or older session saves nothing, the mailed link does', async ({ page }) => {
    const u = await member();
    await storeReply(u.id, null);
    await setTestSession(page, u.email);
    const answers = await openConfirm(page);
    await expect.poll(() => answers, { timeout: 30_000 }).toEqual([410]);
    expect(await ratings(u.id)).toEqual([]);
    await openConfirm(page, `?token_hash=${await tokenFor(u.email)}`);
    await expect.poll(() => ratings(u.id), { timeout: 30_000 }).toEqual([7]);
  });

  test('its own email saves it, signed out in another browser, and a second click opens the results', async ({ browser, baseURL }) => {
    const u = await member();
    const token = await tokenFor(u.email);
    await storeReply(u.id, token);
    await inFreshBrowser(browser, baseURL!, async (page) => {
      await openConfirm(page, `?token_hash=${token}`);
      await expect.poll(() => ratings(u.id), { timeout: 30_000 }).toEqual([7]);
      await openConfirm(page, `?token_hash=${token}`);
      await page.waitForURL(new RegExp(`/letter/${letterId}$`), { timeout: 30_000 });
      expect(await page.evaluate(() => history.state?.usr)).toEqual({ skipToComplete: true });
    });
  });

  test('its own email saves it for a signed-in reader', async ({ page }) => {
    const u = await member();
    const token = await tokenFor(u.email);
    await storeReply(u.id, token);
    await setTestSession(page, u.email);
    await openConfirm(page, `?token_hash=${token}`);
    await expect.poll(() => ratings(u.id), { timeout: 30_000 }).toEqual([7]);
  });
});
