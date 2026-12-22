/**
 * @file p1857-round-topics.spec.ts
 * @description P1857: rounds about something, in real calls on TEST: a point and a story from the chat, your own public story
 * that is not in the chat, and a canvas point, each started from the call's chat (D5). The point round can earn a badge, and
 * does. Then an event call: someone who has not opted in is asked, goes back, declines by Opt out, and accepts by Opt in (D6).
 * Screenshots go to test-results/p1857-topic-shots (git-ignored).
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin as admin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { ok, purgeChatFor, signIn, RUN } from './helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const SHOTS = 'test-results/p1857-topic-shots';
const PHONE = { width: 375, height: 667 };
const DESKTOP = { width: 1280, height: 720 };
const STEP = 20_000;

test.use({
  trace: 'off', video: 'off', screenshot: 'off', actionTimeout: STEP,
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });

let A: TestUser;
let B: TestUser;
let org: TestOrganization | undefined;
let browserRef: Browser;
let pageA: Page; // the phone, the Speaker
let pageB: Page; // the desktop, the Listener
let dm = '';
let eventChat = '';
let eventId = '';
let canvasId = '';
const points: string[] = [];
const stories: string[] = [];
const contexts: BrowserContext[] = [];

const screen = (p: Page) => p.getByTestId('call-screen');
const ask = (p: Page) => p.getByTestId('call-request-to-listen');

async function openAs(user: TestUser, path: string, viewport: { width: number; height: number }): Promise<Page> {
  const context = await browserRef.newContext({ viewport, ...(viewport.width < 1000 ? { hasTouch: true, isMobile: true } : {}) });
  contexts.push(context);
  const page = await context.newPage();
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

async function mkPoint(statement: string, visibility: string, tags: string[]): Promise<string> {
  const row = await ok<{ id: string }>(admin.from('points').insert({ statement, first_validator_id: A.user.id, visibility, tags: [], system_tags: tags }).select('id').single(), 'point');
  points.push(row.id);
  await ok(admin.from('point_positions').upsert([A, B].map((u) => ({ point_id: row.id, user_id: u.user.id, position: 'agree' })), { onConflict: 'point_id,user_id' }), 'positions');
  return row.id;
}

async function mkStory(author: TestUser, content: string): Promise<string> {
  const row = await ok<{ id: string }>(admin.from('stories').insert({ author_id: author.user.id, content, visibility: 'public' }).select('id').single(), 'story');
  stories.push(row.id);
  return row.id;
}

const share = (kind: 'point' | 'story', id: string) =>
  ok(admin.from('chat_messages').insert({ conversation_id: dm, author_id: A.user.id, body: `Shared ${kind}`, kind: 'message', attachment_kind: kind, attachment_id: id }), `share ${kind}`);

async function latestRound(conversation: string) {
  const { data } = await admin.from('call_listening_rounds').select('id, status, point_id, story_id').eq('conversation_id', conversation)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  return data as { id: string; status: string; point_id: string | null; story_id: string | null } | null;
}

/** D82: on a phone too the ask opens the choice; Send works with nothing picked. */
async function askNothingPicked() {
  await ask(pageA).click();
  await pageA.getByTestId('listening-draft-ask').click({ timeout: STEP });
}

/** Request to listen, the point or story from the list (P1857 D55: it stands open), Send; then the Listener accepts. Round 7,
 *  D91: the choice no longer opens from the chat's menu. */
async function askAbout(topicTestId: string, search: string, pointCardWhole = false) {
  await ask(pageA).click();
  await pageA.getByTestId('listening-topic-search').fill(search);
  await pageA.getByTestId(topicTestId).click();
  await pageA.getByTestId('listening-draft-ask').click();
  await expect(pageA.getByTestId('listening-pending-waiting')).toBeVisible({ timeout: STEP });
  if (pointCardWhole) {
    // Round 3: the desktop's request floats at the top right (D39), outside the chat panel; its point card must still be
    // whole. A point with an owner row (D44) had its position buttons cut at the right: they took the window's desktop
    // sizes until the card became a narrow column, as the panel is (P1711).
    // D72 (round 5): the request is the notice; the point opens inside it from "request-topic".
    await pageB.getByTestId('listening-request-notice').getByTestId('request-topic').click({ timeout: STEP });
    const card = pageB.getByTestId('request-topic-body').getByTestId('listening-round-point-card');
    await expect(card).toBeVisible({ timeout: STEP });
    // Polled: the card is visible before its owner row and positions finish loading, and a part can read cut for a moment.
    const cutParts = () => card.evaluate((pc) => [...pc.querySelectorAll('*')]
      .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1)
      .map((e) => `${e.tagName.toLowerCase()}[${e.getAttribute('data-testid') ?? e.className.toString().slice(0, 40)}] ${e.scrollWidth}>${e.clientWidth} "${(e.textContent ?? '').slice(0, 30)}"`));
    await expect.poll(cutParts, { message: 'parts of the point card cut at the right', timeout: STEP }).toEqual([]);
  }
  await pageB.getByTestId('listening-accept').click();
}

/** Both say 10 at once. Submit is offered once the slider has moved. */
async function bothTen() {
  for (const [p, who] of [[pageA, 'speaker'], [pageB, 'listener']] as const) {
    const card = p.getByTestId(`listening-${who}-rating-card`);
    await expect(card).toBeVisible({ timeout: STEP });
    await card.getByRole('slider').focus();
    await p.keyboard.press('End');
    await card.getByRole('button', { name: 'Submit' }).click();
  }
  for (const p of [pageA, pageB]) await expect(p.getByTestId('listening-good-news')).toBeVisible({ timeout: STEP });
}

async function finish() {
  await pageA.getByTestId('listening-end-round-main').click();
  for (const p of [pageA, pageB]) await expect(ask(p)).toBeVisible({ timeout: STEP });
}

test.beforeAll(async ({ browser }) => {
  if (!isTestProjectUrl(SUPABASE_URL)) throw new Error('p1857-round-topics: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  browserRef = browser;
  fs.mkdirSync(SHOTS, { recursive: true });
  A = await createTestUser({ name: `Ada Example ${RUN}` });
  B = await createTestUser({ name: `Ben Example ${RUN}` });
  org = await createTestOrganization({ name: `P1857 topics ${RUN}` });
  for (const u of [A, B]) await createTestMembership(org.id, u.user.id);
  await ok(admin.from('profiles').update({ is_certifier: true }).eq('id', A.user.id), 'badge giver');
  const sa = await signIn(A);
  const row = await ok<string | { id?: string; conversation_id?: string }>(sa.client.rpc('start_dm', { p_other: B.user.id }), 'start_dm');
  dm = (typeof row === 'string' ? row : row.id ?? row.conversation_id) as string;

  const at = new Date(Date.now() + 5 * 60_000).toISOString();
  const ev = await ok<{ id: string }>(admin.from('events').insert({
    slug: `p1857-e2e-${RUN}`, title: `P1857 event ${RUN}`, description: 'P1857 rounds in an event call', datetime: at,
    duration_minutes: 90, location: 'Online on Clarity Pledge', meeting_mode: 'online_cp', host_id: A.user.id, preparation_enabled: true,
  }).select('id').single(), 'event');
  eventId = ev.id;
  await ok(admin.from('event_rsvps').insert([A, B].map((p) => ({ event_id: eventId, profile_id: p.user.id }))), 'rsvp');
  await ok(admin.from('event_room_members').insert([A, B].map((p) => ({ event_id: eventId, profile_id: p.user.id, display_name: p.name, opted_in: p === A ? true : null }))), 'room');
  const chats = await ok<{ conversation_id: string; event_id: string | null }[]>(sa.client.rpc('get_my_chats'), 'chats');
  eventChat = chats.find((c) => c.event_id === eventId)?.conversation_id ?? '';
  if (!dm || !eventChat) throw new Error('chats not created');
  await ok(admin.from('chat_conversations').update({ calls_enabled: true }).in('id', [dm, eventChat]), 'calls on');
  await ok(admin.from('chat_call_allow').insert([A, B].map((u) => ({ user_id: u.user.id }))), 'allow');
  for (const u of [A, B]) await ok((await signIn(u)).client.rpc('lg_set_chat_optin', { p_conversation_id: dm, p_opted_in: true }), 'opt in');

  await share('point', await mkPoint(`P1857 chat point ${RUN}`, 'public', ['understanding', 'v1']));
  await share('story', await mkStory(B, `P1857 chat story ${RUN}`));
  await mkStory(A, `P1857 own story ${RUN}`);
  const name = `p1857t${RUN}`.replace(/[^a-z0-9]/gi, '').toLowerCase();
  canvasId = (await ok<{ id: string }>(admin.from('canvases').insert({ owner_id: A.user.id, name, title: `P1857 canvas ${RUN}` }).select('id').single(), 'canvas')).id;
  await ok(admin.from('canvas_versions').upsert({ canvas_id: canvasId, owner_id: A.user.id, name }, { onConflict: 'canvas_id,name', ignoreDuplicates: true }), 'canvas version');
  await mkPoint(`P1857 canvas point ${RUN}`, 'private', ['canvas:problem', `canvas_${name}`]);
  // D76: a public point the Speaker took a position on, in no chat and on no canvas.
  await mkPoint(`P1857 st1 own point ${RUN}`, 'public', ['st1']);
  await ok(admin.from('canvas_audience').insert({ canvas_id: canvasId, kind: 'person', profile_id: B.user.id }), 'canvas share');
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = [A, B].filter(Boolean).map((u) => u.user.id);
  const convs = [dm, eventChat].filter(Boolean);
  if (ids.length) await admin.from('badge_points').delete().in('user_id', ids);
  if (convs.length) {
    await admin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).in('conversation_id', convs).is('ended_at', null);
    await admin.from('chat_calls').delete().in('conversation_id', convs);
  }
  if (ids.length) {
    await admin.from('chat_call_allow').delete().in('user_id', ids);
    await purgeChatFor(ids, convs);
  }
  if (canvasId) await admin.from('canvases').delete().eq('id', canvasId);
  if (stories.length) await admin.from('stories').delete().in('id', stories);
  if (points.length) await admin.from('points').delete().in('id', points);
  if (eventId) await admin.from('events').delete().eq('id', eventId);
  if (org) {
    await admin.from('chat_conversations').delete().eq('org_id', org.id);
    await admin.from('organization').delete().eq('id', org.id);
  }
  await deleteTestUsers(ids);
});

// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus) return;
  for (const [i, c] of contexts.entries()) for (const p of c.pages()) await p.screenshot({ path: `${SHOTS}/failed-page-${i}.png` }).catch(() => undefined);
});

test('smoke: the call opens for two people who have both opted in, and the choice sends with nothing picked (D82)', async () => {
  pageA = await openAs(A, `/chats/c/${dm}`, PHONE);
  pageB = await openAs(B, '/chats', DESKTOP);
  await expect(pageB.getByTestId('chat-list')).toBeVisible({ timeout: 60_000 });
  await pageA.getByTestId('chat-call-control').click({ timeout: 60_000 });
  await pageB.getByTestId('incoming-accept').click({ timeout: 45_000 });
  for (const p of [pageA, pageB]) await expect(p.getByTestId('call-tile')).toHaveCount(2, { timeout: 60_000 });
  await askNothingPicked();
  await expect(pageA.getByTestId('listening-pending-waiting')).toBeVisible({ timeout: STEP });
  await expect(pageA.getByTestId('in-call-principle-overlay')).toHaveCount(0);
  await expect(pageB.getByTestId('listening-accept')).toBeVisible({ timeout: STEP });
  await pageA.getByTestId('listening-waiting-cancel').click();
  await expect(ask(pageA)).toBeVisible({ timeout: STEP });
  // The cancelled request leaves the other screen too. Accept pressed before that is for the old request, and is refused.
  await expect(pageB.getByTestId('listening-accept')).toHaveCount(0, { timeout: STEP });
});

test('a point from the chat: 10 and 10 earns the Listener the badge', async () => {
  await askAbout(`listening-topic-point-${points[0]}`, 'chat point', true);
  await expect.poll(async () => (await latestRound(dm))?.point_id).toBe(points[0]);
  // D44: the round's point card names the other person and their position above the point, as the chat's card does.
  const ownerRow = pageB.getByTestId('listening-round-point-card').getByTestId('point-owner-row');
  await expect(ownerRow).toBeVisible({ timeout: STEP });
  await expect(ownerRow).toContainText(A.name);
  await expect(ownerRow.getByTestId('point-owner-no-position')).toHaveCount(0);
  await pageB.screenshot({ path: `${SHOTS}/desktop-d44-point-owner.png` });
  await bothTen();
  await expect(pageB.getByTestId('listening-round-thread')).toContainText('Badge point earned!', { timeout: STEP });
  await pageA.screenshot({ path: `${SHOTS}/phone-point-badge.png` });
  await pageB.screenshot({ path: `${SHOTS}/desktop-point-badge.png` });
  const { data } = await admin.from('badge_points').select('user_id, point_id').eq('user_id', B.user.id);
  expect(data).toEqual([{ user_id: B.user.id, point_id: points[0] }]);
  await finish();
});

for (const [what, search, id] of [
  ['a story from the chat', 'chat story', () => ({ test: `listening-topic-story-${stories[0]}`, story: stories[0], point: null })],
  ['your own public story that is not in the chat', 'own story', () => ({ test: `listening-topic-story-${stories[1]}`, story: stories[1], point: null })],
  ['a canvas point', 'canvas point', () => ({ test: `listening-topic-point-${points[1]}`, story: null, point: points[1] })],
  ['a public point you took a position on, shared nowhere (D76), found by its station', 'st1', () => ({ test: `listening-topic-point-${points[2]}`, story: null, point: points[2] })],
] as const) {
  test(`${what}: the round starts about it and plays to the end`, async () => {
    const want = id();
    await askAbout(want.test, search);
    expect(await latestRound(dm)).toMatchObject({ point_id: want.point, story_id: want.story });
    const thread = pageA.getByTestId('listening-round-thread');
    if (want.story) { // Round 11, D123: a story shows none of its text until its one line is pressed
      const line = thread.getByTestId('listening-topic-line');
      await expect(line).toHaveText('See the story', { timeout: STEP });
      await expect(thread).not.toContainText(`P1857 ${search}`);
      await line.click();
      await expect(line).toHaveText('Show less');
    }
    await expect(thread).toContainText(`P1857 ${search}`, { timeout: STEP });
    await pageA.screenshot({ path: `${SHOTS}/phone-${search.replace(' ', '-')}.png` });
    await pageB.screenshot({ path: `${SHOTS}/desktop-${search.replace(' ', '-')}.png` });
    await bothTen();
    await finish();
  });
}

test('an event call: going back leaves the request waiting, Opt out declines it, Opt in starts the round', async () => {
  for (const c of contexts.splice(0)) await c.close();
  pageA = await openAs(A, `/chats/c/${eventChat}`, PHONE);
  pageB = await openAs(B, `/chats/c/${eventChat}`, DESKTOP);
  for (const p of [pageA, pageB]) {
    await p.getByTestId('chat-call-control').click({ timeout: 60_000 });
    await expect(screen(p)).toBeVisible({ timeout: 60_000 });
  }
  for (const p of [pageA, pageB]) await expect(p.getByTestId('call-tile')).toHaveCount(2, { timeout: 60_000 });
  await pageA.screenshot({ path: `${SHOTS}/phone-event.png` });
  const principle = pageB.getByTestId('in-call-principle-overlay');

  await askNothingPicked();
  await pageB.getByTestId('listening-accept').click();
  // P1863: the call bar's way back says "Return to call" ("Tap to return" is gone).
  await principle.getByRole('button', { name: /Return to call/ }).click();
  await expect(pageB.getByTestId('listening-accept')).toBeVisible();
  expect((await latestRound(eventChat))?.status).toBe('pending');

  await pageB.getByTestId('listening-accept').click();
  await pageB.getByTestId('principle-opt-in-no').click();
  await expect.poll(async () => (await latestRound(eventChat))?.status, { timeout: STEP }).toBe('declined');
  // D81: the phone that asked closes its sheet by itself, and a notice at the top says it.
  await expect(pageA.getByTestId('listening-not-now-notice')).toBeVisible({ timeout: STEP });
  await expect(pageA.getByTestId('listening-declined-notice')).toHaveCount(0);
  await expect(ask(pageA)).toBeVisible({ timeout: STEP });

  await askNothingPicked();
  await pageB.getByTestId('listening-accept').click();
  await pageB.getByTestId('principle-opt-in-yes').click();
  await bothTen();
  await pageB.screenshot({ path: `${SHOTS}/desktop-event-ten.png` });
  await finish();
});
