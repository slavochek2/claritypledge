/**
 * @file p1908-breakout-sound-and-host.spec.ts
 * @description P1908, the half of the live check that p1908-breakout-rooms.spec.ts does not cover: rooms opened by a host who
 * is alone, a late arrival, sound that stays in its room, a visit to six rooms, mute and remove inside a room, a page frozen
 * in the background while the rooms close, and rooms that close because the host left. Same setup, same cost, same opt-in:
 *   P1908_LIVE=1 E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1908-breakout-sound-and-host.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { RUN, ok, signIn, purgeChatFor } from './helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });
test.skip(process.env.P1908_LIVE !== '1', 'opt-in: spends real call-engine participant-minutes (P1908_LIVE=1)');

interface Person { u: TestUser; id: string; first: string }
const people: Person[] = [];
const contexts: BrowserContext[] = [];
let H: Person;
let M: Person[] = [];
let conv = '';
let code = '';
let browserRef: Browser;
let host: Page;
const member: Page[] = [];

async function mk(label: string): Promise<Person> {
  const first = `${label}${RUN}`;
  const u = await createTestUser({ name: `${first} Tester` });
  const p = { u, id: u.user.id, first };
  people.push(p);
  return p;
}

async function openAs(user: TestUser, path: string): Promise<Page> {
  const context = await browserRef.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone', 'camera'] });
  contexts.push(context);
  // Keeps the page's connections, to read which sound tracks bring data (the P1892 harness's way).
  await context.addInitScript(() => {
    const pcs: RTCPeerConnection[] = [];
    const Native = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Native { constructor(c?: RTCConfiguration) { super(c); pcs.push(this); } };
    Object.assign(window, { soundIn: async () => {
      const out: Record<string, number> = {};
      for (const pc of pcs) {
        if (pc.connectionState === 'closed') continue;
        (await pc.getStats()).forEach((v: { type: string; kind?: string; trackIdentifier?: string; bytesReceived?: number }) => {
          if (v.type === 'inbound-rtp' && v.kind === 'audio' && v.trackIdentifier) out[v.trackIdentifier] = v.bytesReceived ?? 0;
        });
      }
      return out;
    } });
  });
  const page = await context.newPage();
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}
/** How many people's sound arrived during `ms`. */
async function heard(p: Page, ms = 6_000): Promise<number> {
  const read = () => p.evaluate(() => (window as unknown as { soundIn: () => Promise<Record<string, number>> }).soundIn());
  const before = await read();
  await p.waitForTimeout(ms);
  const after = await read();
  return Object.entries(after).filter(([id, n]) => n - (before[id] ?? 0) > 1_000).length;
}

const banner = (p: Page) => p.getByTestId('breakout-banner');
const planRoom = (i: number) => host.getByTestId('breakout-plan-room').nth(i);
async function openPanel() {
  if (await host.getByTestId('call-sheet-breakouts').isVisible()) return;
  await host.getByTestId('call-more').click();
  await host.getByTestId('more-breakouts').click({ timeout: 15_000 });
  await expect(host.getByTestId('call-sheet-breakouts')).toBeVisible();
}
async function place(name: string, room: number) {
  await planRoom(room).getByTestId('breakout-add').fill(name);
  await planRoom(room).getByTestId('breakout-add').press('Enter');
  await expect(planRoom(room).getByTestId('breakout-chip').filter({ hasText: name })).toBeVisible();
}
/** Who a page is connected with, by the names on its tiles. */
const sees = (p: Page, who: Person) => p.getByTestId('call-screen').getByTestId('call-tile').filter({ hasText: who.first }).first();

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) throw new Error('p1908: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  browserRef = browser;
  H = await mk('Hosty');
  M = [await mk('Mone'), await mk('Mtwo'), await mk('Mthree')];
  const s = await signIn(H.u);
  const r = await ok<{ conversation_id: string; code: string }>(s.client.rpc('circle_create', {}), 'circle_create');
  [conv, code] = [r.conversation_id, r.code];
  await ok(supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv).select('id'), 'switch on');
  await ok(supabaseAdmin.from('chat_call_allow').insert(people.map((p) => ({ user_id: p.id }))).select('user_id'), 'allow');
  await ok(supabaseAdmin.from('plan_exempt').insert({ user_id: H.id }).select('user_id'), 'premium'); // the host has Premium
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = people.map((p) => p.id);
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
    await purgeChatFor([], [conv]);
  }
  if (!ids.length) return;
  await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
  await supabaseAdmin.from('plan_exempt').delete().in('user_id', ids);
  await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids);
  await purgeChatFor(ids);
  await deleteTestUsers(ids).catch(() => undefined);
});

const removed = (p: Page) => p.getByText('You were removed from the call').first();
async function admit(...who: number[]) {
  for (const i of who) {
    member[i] = await openAs(M[i].u, `/m/${code}`);
    await member[i].getByRole('button', { name: 'Ask to join' }).click();
  }
  await host.getByTestId('call-people').click();
  await expect(host.getByTestId('call-waiting-row')).toHaveCount(who.length, { timeout: 30_000 });
  await host.getByTestId('call-waiting-section').getByRole('button', { name: who.length > 1 ? 'Admit all' : /^Admit/ }).first().click();
  for (const i of who) await expect(member[i].getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await host.getByTestId('call-people-close').click();
}
const hostGoesTo = async (room: number) => {
  await openPanel();
  await host.getByTestId('breakout-room').nth(room).getByTestId('breakout-room-join').click();
  await expect(banner(host)).toContainText(`In 'Breakout ${room + 1}'`, { timeout: 30_000 });
};
const hostGoesBack = async () => {
  await host.getByTestId('breakout-return').click();
  await expect(banner(host)).toContainText('Breakout rooms are in session', { timeout: 30_000 });
};
/** The host presses Mute or Remove beside someone in the People list, and confirms. */
async function hostDoes(what: 'Mute' | 'Remove', who: Person) {
  await host.getByTestId('call-people').click();
  const row = host.getByTestId('call-people-row').filter({ hasText: who.first });
  await expect(row).toBeVisible({ timeout: 15_000 });
  if (what === 'Mute') await row.getByTestId('host-mute-one').click();
  else {
    await row.getByTestId('host-more').click();
    await host.getByRole('menuitem').first().click();
  }
  await host.getByTestId('host-confirm').getByRole('button', { name: what, exact: true }).click();
  await host.getByTestId('call-people-close').click();
}

test('smoke: a host who is alone opens six rooms; someone who arrives later is in the main call', async () => {
  host = await openAs(H.u, `/chats/c/${conv}`);
  await host.getByTestId('chat-call-control').click({ timeout: 30_000 });
  await expect(host.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await openPanel();
  await host.getByTestId('breakout-set-up').click();
  await expect(host.getByTestId('breakout-shuffle')).toHaveCount(0);
  await host.getByTestId('breakout-count').fill('6');
  await expect(host.getByTestId('breakout-plan-room')).toHaveCount(6);
  await host.getByTestId('breakout-save').click();
  await expect(banner(host)).toHaveText('Breakout rooms are in session', { timeout: 15_000 }); // no timer, no time
  await admit(0);
  await expect(banner(member[0])).toContainText('Breakout rooms are in session');
  await expect(member[0].getByTestId('breakout-invite')).toHaveCount(0);
  await openPanel();
  await expect(host.getByTestId('breakout-main').getByTestId('breakout-person').filter({ hasText: M[0].first })).toBeVisible({ timeout: 15_000 });
});

test('Shuffle needs two others; it spreads them; on a phone a tap moves one person', async () => {
  await openPanel();
  await host.getByTestId('breakout-edit').click();
  await expect(host.getByTestId('breakout-setup')).toBeVisible();
  await expect(host.getByTestId('breakout-shuffle')).toHaveCount(0);
  await host.getByTestId('breakout-cancel').click();
  await admit(1, 2);
  await openPanel();
  await host.getByTestId('breakout-edit').click();
  await expect(host.getByTestId('breakout-setup').getByTestId('breakout-chip')).toHaveCount(4, { timeout: 20_000 }); // both have arrived
  await host.getByTestId('breakout-shuffle').click();
  await expect(host.getByTestId('breakout-plan-main').getByTestId('breakout-chip')).toHaveCount(1); // the host
  await host.setViewportSize({ width: 375, height: 812 });
  const chip = host.getByTestId('breakout-setup').getByTestId('breakout-chip').filter({ hasText: M[2].first });
  // By way of the main call: the menu never offers the room they are in, and the shuffle may have picked room 2.
  for (const to of ['Main call', 'Breakout 2']) {
    await chip.getByRole('button').first().click();
    await host.getByTestId('breakout-move-to').filter({ hasText: to }).click();
  }
  await expect(planRoom(1).getByTestId('breakout-chip').filter({ hasText: M[2].first })).toBeVisible();
  await host.setViewportSize({ width: 1280, height: 800 });
  await place(M[0].first, 0);
  await place(M[1].first, 0);
  await host.getByTestId('breakout-save').click();
  for (const [i, room] of [[0, 1], [1, 1], [2, 2]]) {
    await member[i].getByTestId('breakout-invite-join').click({ timeout: 15_000 });
    await expect(banner(member[i])).toContainText(`In 'Breakout ${room}'`, { timeout: 30_000 });
  }
});

test('sound stays in its room; control: the same people hear each other when they share one', async () => {
  await expect(sees(member[0], M[1])).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => heard(member[0], 3_000), { timeout: 30_000 }).toBe(1);
  expect(await Promise.all([member[0], member[1], member[2], host].map((p) => heard(p)))).toEqual([1, 1, 0, 0]);
});

test('the host visits all six rooms and comes back each time; nothing is refused', async () => {
  const start = Date.now();
  for (let room = 0; room < 6; room += 1) {
    await hostGoesTo(room);
    if (room < 2) await expect(sees(host, M[room === 0 ? 0 : 2])).toBeVisible({ timeout: 20_000 });
    await hostGoesBack();
  }
  await expect(host.getByTestId('breakout-join-failed')).toHaveCount(0);
  expect(Date.now() - start).toBeLessThan(5 * 60_000);
});

test('the host mutes someone in a room from the main call, and removes them from another room', async () => {
  await hostDoes('Mute', M[0]);
  await expect(member[0].getByRole('button', { name: 'Unmute', exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await expect(member[1].getByRole('button', { name: 'Mute', exact: true }).first()).toBeVisible(); // control
  await expect.poll(() => heard(member[1], 3_000), { timeout: 20_000 }).toBe(0);
  await hostGoesTo(1);
  await hostDoes('Remove', M[0]);
  await expect(removed(member[0])).toBeVisible({ timeout: 20_000 });
  await expect(banner(member[1])).toContainText("In 'Breakout 1'");
});

/** The third member's page goes off the screen, or comes back to it. */
const show = (state: string) => member[2].evaluate((v) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => v === 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);

test('the host deletes a room: a hidden page comes back muted and is told; control: a page on screen keeps its microphone', async () => {
  await expect(member[2].getByRole('button', { name: 'Mute', exact: true }).first()).toBeVisible();
  await show('hidden');
  await openPanel();
  await host.getByTestId('breakout-edit').click();
  await host.getByTestId('breakout-delete-room').nth(1).click();
  await host.getByTestId('breakout-save').click();
  await expect(member[2].getByTestId('breakout-back')).toBeVisible({ timeout: 30_000 });
  await member[2].getByTestId('breakout-got-it').click();
  await expect(member[2].getByRole('button', { name: 'Unmute', exact: true }).first()).toBeVisible();
  await expect(banner(host)).toContainText('Breakout rooms are in session', { timeout: 30_000 }); // the host was in that room too
  await expect(host.getByRole('button', { name: 'Mute', exact: true }).first()).toBeVisible();
  await expect(host.getByTestId('breakout-back')).toHaveCount(0);
  await show('visible');
  await openPanel(); // for the next step: a room again
  await host.getByTestId('breakout-edit').click();
  await place(M[2].first, 0);
  await host.getByTestId('breakout-save').click();
  await member[2].getByTestId('breakout-invite-join').click({ timeout: 15_000 });
  await expect(banner(member[2])).toContainText("In 'Breakout 1'", { timeout: 30_000 });
});

test('the host leaves: the rooms close 30 seconds later, also for a hidden page and for one frozen in the background', async () => {
  const cdp = await member[1].context().newCDPSession(member[1]);
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  await host.getByRole('button', { name: 'Leave', exact: true }).first().click();
  await expect(member[2].locator('[data-testid="breakout-banner"][data-tone="red"]')).toBeVisible({ timeout: 15_000 });
  // Not on screen while the rooms close: it comes back by itself, still hidden (founder decision 2026-12-27).
  await show('hidden');
  await expect(member[2].getByTestId('breakout-back')).toBeVisible({ timeout: 45_000 });
  expect(await member[2].evaluate(() => document.visibilityState)).toBe('hidden');
  await show('visible');
  await member[2].getByTestId('breakout-got-it').click();
  await member[2].waitForTimeout(8_000); // the frozen page is now well past the deadline
  await cdp.send('Page.setWebLifecycleState', { state: 'active' });
  await expect(member[1].getByTestId('breakout-back')).toBeVisible({ timeout: 30_000 });
  await expect(removed(member[1])).toHaveCount(0);
  await expect(sees(member[1], M[2])).toBeVisible({ timeout: 20_000 });
});
