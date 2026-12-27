/**
 * @file p1908-breakout-rooms.spec.ts
 * @description P1908: a Premium host splits a meeting into breakout rooms, end to end with real signed-in browser contexts on
 * TEST, the deployed call-pass and real engine rooms. Three members join through the meeting link (the P1825 path). Screenshots
 * of each state at three widths go to P1908_SHOTS_DIR. Chromium's fake devices stand in for cameras and microphones.
 *
 * Opt-in (it spends real call-engine participant-minutes from the shared allowance, about 25 a run):
 *   P1908_LIVE=1 E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1908-breakout-rooms.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { mkdirSync } from 'node:fs';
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
let late: Person;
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
  // Counts microphone openings for the whole life of the page (the P1688 harness's wrapper, counting only).
  await context.addInitScript(() => {
    const w = window as unknown as { micOpenings: number };
    w.micOpenings = 0;
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => { if (c?.audio) w.micOpenings += 1; return gum(c); };
  });
  const page = await context.newPage();
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}
const micOpenings = (p: Page) => p.evaluate(() => (window as unknown as { micOpenings: number }).micOpenings);

const SIZES: Array<[number, number]> = [[1280, 800], [375, 812], [320, 700]];
async function shots(p: Page, name: string) {
  const dir = process.env.P1908_SHOTS_DIR ?? test.info().outputPath('p1908-shots');
  mkdirSync(dir, { recursive: true });
  for (const [width, height] of SIZES) {
    await p.setViewportSize({ width, height });
    await expect.poll(() => p.evaluate(() => window.innerWidth)).toBe(width);
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${dir}/${name}-${width}x${height}.png` });
    expect(await p.evaluate(() => document.documentElement.scrollWidth), `${name} at ${width}px: no sideways scroll`).toBeLessThanOrEqual(width);
  }
  await p.setViewportSize({ width: 1280, height: 800 });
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
async function copyOf(): Promise<{ rooms: { id: string; name: string; root: string }[]; people: Record<string, { current: string | null; seat: number }>; open: boolean }> {
  const { data, error } = await supabaseAdmin.from('chat_calls').select('breakout').eq('conversation_id', conv).is('ended_at', null).single();
  if (error) throw new Error(`read the copy: ${error.message}`);
  return data.breakout as never;
}
/** Who a page is connected with, by the names on its tiles. */
const sees = (p: Page, who: Person) => p.getByTestId('call-screen').getByTestId('call-tile').filter({ hasText: who.first }).first();

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) throw new Error('p1908: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  browserRef = browser;
  H = await mk('Hosty');
  M = [await mk('Mone'), await mk('Mtwo'), await mk('Mthree')];
  late = await mk('Mlate');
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

test('smoke: the host starts a meeting and three members are admitted', async () => {
  host = await openAs(H.u, `/chats/c/${conv}`);
  await host.getByTestId('chat-call-control').click({ timeout: 30_000 });
  await expect(host.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  for (const i of [0, 1, 2]) {
    member[i] = await openAs(M[i].u, `/m/${code}`);
    await member[i].getByRole('button', { name: 'Ask to join' }).click();
  }
  await host.getByTestId('call-people').click();
  await expect(host.getByTestId('call-waiting-row')).toHaveCount(3, { timeout: 30_000 });
  await host.getByTestId('call-waiting-section').getByRole('button', { name: 'Admit all' }).click();
  for (const p of member) await expect(p.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await expect(host.getByTestId('call-people-row')).toHaveCount(4, { timeout: 30_000 });
  await host.getByTestId('call-people-close').click();
});

test('only the host is offered Breakout rooms; the first plan spreads everyone else', async () => {
  await member[0].getByTestId('call-more').click();
  await expect(member[0].getByTestId('call-more-menu')).toBeVisible();
  await member[0].waitForTimeout(3_000); // the server's answer
  await expect(member[0].getByTestId('more-breakouts')).toHaveCount(0);
  await member[0].keyboard.press('Escape');
  await openPanel();
  await shots(host, 'panel-before');
  await openPanel();
  await host.getByTestId('breakout-set-up').click();
  await expect(host.getByTestId('breakout-plan-main').getByTestId('breakout-chip')).toHaveCount(1);
  await expect(host.getByTestId('breakout-plan-room')).toHaveCount(2);
  await host.getByTestId('breakout-more').click();
  await expect(host.getByTestId('breakout-plan-room')).toHaveCount(3);
  await host.getByTestId('breakout-clear').click();
  await expect(host.getByTestId('breakout-plan-main').getByTestId('breakout-chip')).toHaveCount(4);
  await planRoom(0).getByTestId('breakout-room-name').fill('Red');
  await place(M[0].first, 0);
  await place(M[1].first, 0);
  await place(M[2].first, 1);
  await host.getByTestId('breakout-add-timer').click();
  await host.getByTestId('breakout-minutes').fill('20');
  await shots(host, 'panel-setup');
});

test('opening asks everyone given a room; Join goes there, Not now stays and survives a refresh', async () => {
  await host.getByTestId('breakout-save').click();
  await expect(host.getByTestId('breakout-open')).toBeVisible({ timeout: 15_000 });
  await expect(banner(host)).toContainText('Breakout rooms are in session · Ending in 20 minutes');
  for (const p of member) await expect(p.getByTestId('breakout-invite')).toBeVisible({ timeout: 15_000 });
  await expect(member[0].getByTestId('breakout-invite')).toContainText("join 'Red'");
  await shots(member[0], 'invite');
  await member[2].getByTestId('breakout-not-now').click();
  await expect(banner(member[2])).toContainText("You're invited to 'Breakout 2'");
  await expect.poll(async () => (await supabaseAdmin.from('chat_breakout_people').select('prompt').eq('user_id', M[2].id).single()).data?.prompt).toBe(false);
  for (const i of [0, 1]) {
    await member[i].getByTestId('breakout-invite-join').click();
    await expect(banner(member[i])).toContainText("In 'Red' · Ending in", { timeout: 30_000 });
  }
  await expect(sees(member[0], M[1])).toBeVisible({ timeout: 20_000 });
  await expect(sees(member[0], M[2])).toHaveCount(0);
  await expect(sees(host, M[2])).toBeVisible();
  await shots(member[0], 'in-room');
  await shots(host, 'panel-open');
  const copy = await copyOf();
  expect([M[0], M[1], M[2], H].map((p) => copy.rooms.find((r) => r.id === copy.people[p.id]?.current)?.name ?? 'main')).toEqual(['Red', 'Red', 'main', 'main']);
  // A refresh: the meeting's chat offers the call again, and that leads back to where the person was, never asking again.
  for (const [p, text] of [[member[2], "You're invited to 'Breakout 2'"], [member[1], "In 'Red'"]] as const) {
    await p.reload();
    await p.getByTestId('chat-call-control').click({ timeout: 45_000 });
    await expect(banner(p)).toContainText(text, { timeout: 45_000 });
    await expect(p.getByTestId('breakout-invite')).toHaveCount(0);
  }
});

test("what is typed in a room goes to that room's thread, and stays readable in the chat", async () => {
  const p = member[0];
  if (!(await p.getByTestId('call-panel-breakout').isVisible())) await p.getByTestId('call-chat').click();
  const box = p.getByTestId('call-panel-breakout').getByTestId('composer').locator('textarea');
  await box.fill(`typed in red ${RUN}`);
  await box.press('Enter');
  const red = (await copyOf()).rooms.find((r) => r.name === 'Red');
  await expect.poll(async () => (await supabaseAdmin.from('chat_messages').select('thread_root_id').eq('conversation_id', conv).eq('body', `typed in red ${RUN}`).maybeSingle()).data?.thread_root_id, { timeout: 15_000 }).toBe(red?.root);
  await shots(p, 'room-thread');
  // Back shows the call's chat, also after a look at the people; the chat closed and opened again is the room's thread.
  const thread = p.getByTestId('call-panel-breakout');
  await thread.getByRole('button', { name: 'Back to chat' }).click();
  await expect(thread).toHaveCount(0);
  await p.getByTestId('call-people').click();
  await p.getByTestId('call-people-close').click();
  if (await p.getByTestId('call-chat-close').isVisible()) {
    await expect(thread).toHaveCount(0);
    await p.getByTestId('call-chat-close').click();
  }
  await p.getByTestId('call-chat').click();
  await expect(thread).toBeVisible({ timeout: 15_000 });
});

test('five moves open the microphone once; control: the counter does count', async () => {
  const before = await micOpenings(host);
  expect(before).toBeGreaterThan(0);
  const go = async (room: number) => {
    await openPanel();
    await host.getByTestId('breakout-room').nth(room).getByTestId('breakout-room-join').click();
    await expect(banner(host)).toContainText(`In '${['Red', 'Breakout 2', 'Breakout 3'][room]}'`, { timeout: 30_000 });
  };
  const back = async () => {
    await host.getByTestId('breakout-return').click();
    await expect(banner(host)).toContainText('Breakout rooms are in session', { timeout: 30_000 });
  };
  await go(0);
  await expect(sees(host, M[0])).toBeVisible({ timeout: 20_000 });
  await go(1); // from room to room
  await expect(sees(host, M[0])).toHaveCount(0);
  await back();
  await go(2);
  await back();
  await expect(sees(host, M[2])).toBeVisible({ timeout: 20_000 });
  expect(await micOpenings(host)).toBe(before);
  await expect(host.getByRole('button', { name: 'Mute', exact: true }).first()).toBeVisible(); // still unmuted
  await host.evaluate(async () => { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((s) => s.stop()); });
  expect(await micOpenings(host)).toBe(before + 1);
});

test('a room asks for help; the host sees it and goes there', async () => {
  await member[1].getByTestId('breakout-ask-help').click();
  await expect(member[1].getByTestId('breakout-cancel-help')).toBeVisible({ timeout: 15_000 });
  const card = host.getByTestId('breakout-help-toast');
  await expect(card).toContainText("'Red' asked for help", { timeout: 15_000 });
  await expect(card).toContainText(M[1].first);
  await shots(host, 'help');
  await card.getByRole('button', { name: 'Join' }).click();
  await expect(member[1].getByTestId('breakout-host-here')).toBeVisible({ timeout: 30_000 });
  await expect(sees(member[1], H)).toBeVisible({ timeout: 20_000 });
});

test('someone who asks to join the call reaches the host inside a room, and lands in the main call', async () => {
  const p = await openAs(late.u, `/m/${code}`);
  await p.getByRole('button', { name: 'Ask to join' }).click();
  await expect(banner(host)).toContainText("In 'Red'");
  await host.getByTestId('call-people').click();
  await expect(host.getByTestId('call-waiting-row')).toContainText(late.first, { timeout: 30_000 });
  await host.getByTestId('call-waiting-section').getByRole('button', { name: /^Admit/ }).first().click();
  await expect(p.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await expect(banner(p)).toContainText('Breakout rooms are in session');
  await expect(sees(p, M[2])).toBeVisible({ timeout: 20_000 });
  await host.getByTestId('call-people-close').click();
  await p.context().close();
});

test('Return to main call is not undone: no Join is offered until the host gives a room again', async () => {
  await member[0].getByTestId('breakout-return').click();
  await expect(banner(member[0])).toContainText('Breakout rooms are in session', { timeout: 30_000 });
  await expect(member[0].getByTestId('breakout-banner-join')).toHaveCount(0);
  await expect.poll(async () => (await copyOf()).people[M[0].id]).toMatchObject({ assigned: null, current: null });
  await member[0].waitForTimeout(1_500); // the copy has arrived
  await expect(member[0].getByTestId('breakout-banner-join')).toHaveCount(0);
  await expect(member[0].getByTestId('breakout-invite')).toHaveCount(0);
});

test('the host moves people from inside a room: they are asked, and go', async () => {
  await openPanel();
  await host.getByTestId('breakout-edit').click();
  await place(M[1].first, 2);
  await place(M[0].first, 0);
  await host.getByTestId('breakout-save').click();
  // The first Join of one of them does not get in: a card says so, alone on the screen, and after it they are asked again.
  const [p, card] = [member[1], member[1].getByTestId('breakout-join-failed')];
  const third = (await copyOf()).rooms.find((r) => r.name === 'Breakout 3')?.id;
  await p.route('**/functions/v1/call-pass*', (route) => ((route.request().postData() ?? '').includes(String(third))
    ? route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{"error":"engine"}' }) : route.continue()));
  await p.getByTestId('breakout-invite-join').click({ timeout: 15_000 });
  await expect(card).toContainText("'Breakout 3'", { timeout: 40_000 });
  await expect(p.getByTestId('breakout-invite')).toHaveCount(0);
  await shots(p, 'join-failed');
  await p.unroute('**/functions/v1/call-pass*');
  await card.getByRole('button', { name: 'Got it' }).click();
  await expect(card).toHaveCount(0);
  for (const [i, room] of [[1, 'Breakout 3'], [0, 'Red']] as const) {
    await expect(member[i].getByTestId('breakout-invite')).toContainText(`'${room}'`, { timeout: 15_000 });
    await member[i].getByTestId('breakout-invite-join').click();
    await expect(banner(member[i])).toContainText(`In '${room}'`, { timeout: 30_000 });
  }
});

test('closing gives 30 seconds, then brings everyone back muted; a person in the main call notices nothing', async () => {
  await openPanel();
  await host.getByTestId('breakout-close').click();
  await expect(host.getByTestId('breakout-close-question')).toContainText('in 30 seconds');
  await shots(host, 'close-question');
  const pressed = Date.now();
  await host.getByTestId('breakout-close-all').click();
  await expect(member[0].locator('[data-testid="breakout-banner"][data-tone="red"]')).toBeVisible({ timeout: 10_000 });
  await shots(member[0], 'last-seconds');
  for (const p of [host, member[0], member[1]]) await expect(p.getByTestId('breakout-back')).toBeVisible({ timeout: 45_000 });
  expect(Date.now() - pressed, 'within 10 seconds of the deadline').toBeLessThan(42_000);
  await shots(member[0], 'back');
  await member[0].getByTestId('breakout-got-it').click();
  await expect(member[0].getByRole('button', { name: 'Unmute', exact: true }).first()).toBeVisible();
  await expect(member[0].getByText('You were removed from the call')).toHaveCount(0);
  await expect(member[2].getByTestId('breakout-back')).toHaveCount(0);
  await expect(sees(member[0], M[1])).toBeVisible({ timeout: 20_000 });
  expect((await copyOf()).open).toBe(false);
});

test('the next setup starts from the last one', async () => {
  await host.getByTestId('breakout-got-it').click();
  await openPanel();
  await host.getByTestId('breakout-set-up').click();
  await expect(planRoom(0).getByTestId('breakout-room-name')).toHaveValue('Red');
  await expect(planRoom(0).getByTestId('breakout-chip').filter({ hasText: M[0].first })).toBeVisible();
  await expect(host.getByTestId('breakout-add-timer')).toBeVisible();
});
