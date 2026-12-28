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
import { test, expect, type Browser, type BrowserContext, type Page, type WebSocketRoute } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { RUN, ok, signIn, purgeChatFor } from './helpers/test-chat';
import { confirmStart } from './helpers/confirm-start';
import { closeChat, goBack, inRoom, joinRoom, left, oneLine, openRooms, place as placeOf } from './helpers/p1908-rooms';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  actionTimeout: 45_000,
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

/** The pages whose live connection is cut, and each page's connections. */
const cut = new Set<Page>();
const sockets = new Map<Page, WebSocketRoute[]>();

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
  // The page's live connection to the server, so a test can cut it: none gets through while its page is in `cut`.
  const page = await context.newPage();
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (ws) => {
    if (cut.has(page)) return void ws.close();
    const server = ws.connectToServer();
    ws.onMessage((m) => { if (!cut.has(page)) server.send(m); });
    server.onMessage((m) => { if (!cut.has(page)) ws.send(m); });
    sockets.set(page, [...(sockets.get(page) ?? []), ws]);
  });
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}
async function cutOff(p: Page) {
  cut.add(p);
  for (const ws of sockets.get(p) ?? []) await ws.close().catch(() => undefined);
  sockets.delete(p);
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
/** A room's line in the call's chat; the whole of it is the button that opens the room's thread. */
const roomLine = (p: Page, name: string) => p.getByTestId('call-chat-panel').getByTestId('transcript-open').filter({ hasText: name });
const threadBox = (p: Page) => p.getByRole('textbox', { name: 'Reply in thread' }).last();
const roomNotice = (p: Page) => p.getByTestId('call-room-message');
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
  await expect(placeOf(host)).toHaveText('Breakout rooms');
  await expect(left(host)).toHaveText(/20 min$/);
  for (const p of member) await expect(p.getByTestId('breakout-invite')).toBeVisible({ timeout: 15_000 });
  await expect(member[0].getByTestId('breakout-invite')).toContainText("join 'Red'");
  await shots(member[0], 'invite');
  await member[2].getByTestId('breakout-not-now').click();
  await expect(placeOf(member[2])).toHaveText('Breakout rooms');
  await expect.poll(async () => (await supabaseAdmin.from('chat_breakout_people').select('prompt').eq('user_id', M[2].id).single()).data?.prompt).toBe(false);
  for (const i of [0, 1]) {
    await member[i].getByTestId('breakout-invite-join').click();
    await inRoom(member[i], 'Red');
    await expect(left(member[i])).toHaveText(/\d+ min$/);
  }
  await expect(sees(member[0], M[1])).toBeVisible({ timeout: 20_000 });
  await expect(sees(member[0], M[2])).toHaveCount(0);
  await expect(sees(host, M[2])).toBeVisible();
  await shots(member[0], 'in-room');
  await shots(host, 'panel-open');
  // Anyone sees every room and who is in it; nothing of the host's is there.
  await openRooms(member[2]);
  await expect(member[2].getByTestId('breakout-room')).toHaveCount(3);
  const red = member[2].getByTestId('breakout-room').filter({ hasText: 'Red' });
  for (const p of [M[0], M[1]]) await expect(red).toContainText(p.first, { timeout: 15_000 });
  await expect(member[2].getByTestId('breakout-here').locator('xpath=ancestor::section')).toHaveAttribute('aria-label', 'Main room');
  for (const id of ['breakout-set-up', 'breakout-edit', 'breakout-close', 'breakout-choose', 'breakout-return']) await expect(member[2].getByTestId(id)).toHaveCount(0);
  await shots(member[2], 'list-participant');
  const copy = await copyOf();
  expect([M[0], M[1], M[2], H].map((p) => copy.rooms.find((r) => r.id === copy.people[p.id]?.current)?.name ?? 'main')).toEqual(['Red', 'Red', 'main', 'main']);
  // A refresh: the meeting's chat offers the call again, and that leads back to where the person was, never asking again.
  for (const [p, name] of [[member[2], 'Breakout rooms'], [member[1], 'Red']] as const) {
    await p.reload();
    await p.getByTestId('chat-call-control').click({ timeout: 45_000 });
    await expect(placeOf(p)).toHaveText(name, { timeout: 45_000 });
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
  await expect(thread).toBeHidden();
  await closeChat(p);
  await p.getByTestId('call-chat').click();
  await expect(thread).toBeVisible({ timeout: 15_000 });
  // After Back their own room's line, marked, leads there again with one press.
  await thread.getByRole('button', { name: 'Back to chat' }).click();
  await expect(roomLine(p, 'Red').getByTestId('thread-room-here')).toBeVisible();
  await expect(roomLine(p, 'Breakout 2').getByTestId('thread-room-here')).toHaveCount(0);
  await shots(p, 'room-lines');
  await roomLine(p, 'Red').click();
  await expect(p.getByTestId('call-chat-panel').getByText(`typed in red ${RUN}`).last()).toBeVisible({ timeout: 15_000 });
  await closeChat(p);
});

test('a room with nothing written opens its thread with one press, for someone who was never in it', async () => {
  const p = member[2];
  await closeChat(p);
  await p.getByTestId('call-chat').click();
  await expect(roomLine(p, 'Breakout 3')).toContainText(/opened \d{1,2}[:.]\d{2}/);
  await roomLine(p, 'Breakout 3').click();
  await expect(threadBox(p)).toBeVisible({ timeout: 15_000 });
  await shots(p, 'empty-thread');
  await closeChat(p);
});

test('five moves open the microphone once; control: the counter does count', async () => {
  const before = await micOpenings(host);
  expect(before).toBeGreaterThan(0);
  const go = async (room: number) => {
    await joinRoom(host, room);
    await inRoom(host, ['Red', 'Breakout 2', 'Breakout 3'][room]);
  };
  const back = () => goBack(host);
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

test('a message written in a room reaches the host anywhere and the people of that room, and nobody else', async () => {
  const write = async (words: string) => {
    if (!(await member[1].getByTestId('call-panel-breakout').isVisible())) await member[1].getByTestId('call-chat').click();
    const box = member[1].getByTestId('call-panel-breakout').getByTestId('composer').locator('textarea');
    await box.fill(words);
    await box.press('Enter');
  };
  for (const p of [host, member[0], member[2]]) await closeChat(p);
  await write('are we done?'); // the host is in the main room
  await expect(roomNotice(host)).toHaveText(`Red · ${M[1].first}: are we done?`, { timeout: 15_000 });
  await expect(roomNotice(member[0])).toHaveText(`Red · ${M[1].first}: are we done?`);
  await expect(roomNotice(member[1])).toHaveCount(0);
  await expect(roomNotice(member[2])).toHaveCount(0);
  await write('one more thing'); // only the newest of a room stands there
  await expect(roomNotice(host)).toHaveText(/one more thing$/, { timeout: 15_000 });
  await expect(roomNotice(host)).toHaveCount(1);
  await shots(host, 'message');
  await joinRoom(host, 1); // in another room
  await inRoom(host, 'Breakout 2');
  await write('are you there?');
  await expect(roomNotice(host)).toHaveText(/are you there\?$/, { timeout: 15_000 });
  // The chat's list says which room the dot is about, also when the notice is gone.
  await host.getByTestId('call-chat').click();
  await host.getByTestId('call-panel-breakout').getByRole('button', { name: 'Back to chat' }).click(); // from their own room's thread
  await expect(host.getByTestId('call-chat-panel').getByTestId('thread-room-new')).toHaveCount(1, { timeout: 15_000 });
  await shots(host, 'new-in-room');
  await host.getByTestId('call-chat-panel').getByTestId('transcript-open').filter({ hasText: 'Red' }).click();
  await expect(host.getByTestId('call-chat-panel').getByText('are you there?').last()).toBeVisible({ timeout: 15_000 });
  await expect(roomNotice(host)).toHaveCount(0);
  await closeChat(host);
  await write('and now?');
  await expect(roomNotice(host)).toHaveText(/and now\?$/, { timeout: 15_000 });
  await roomNotice(host).click();
  await expect(host.getByTestId('call-chat-panel').getByText('and now?').last()).toBeVisible({ timeout: 15_000 });
  await write('seen as it comes'); // that thread is on the host's screen
  await expect(host.getByTestId('call-chat-panel').getByText('seen as it comes').last()).toBeVisible({ timeout: 15_000 });
  await expect(roomNotice(host)).toHaveCount(0);
  await closeChat(host);
  await host.getByTestId('call-minimise').click();
  await expect(host.getByTestId('call-screen')).toBeHidden();
  await write('with the call minimised');
  await expect(roomNotice(host)).toHaveText(/with the call minimised$/, { timeout: 15_000 });
  await shots(host, 'message-minimised');
  await write('last one'); // its card has its full time
  await expect(roomNotice(host)).toHaveText(/last one$/, { timeout: 15_000 });
  await roomNotice(host).click();
  await expect(host.getByTestId('call-screen')).toBeVisible();
  await expect(host.getByTestId('call-chat-panel').getByText('last one').last()).toBeVisible({ timeout: 15_000 });
  await closeChat(host);
});

test('what was written while the host had no connection is said when it is back', async () => {
  await cutOff(host);
  if (!(await member[1].getByTestId('call-panel-breakout').isVisible())) await member[1].getByTestId('call-chat').click();
  const box = member[1].getByTestId('call-panel-breakout').getByTestId('composer').locator('textarea');
  await box.fill('written meanwhile');
  await box.press('Enter');
  await host.waitForTimeout(6_000);
  await expect(roomNotice(host)).toHaveCount(0); // control: nothing got through
  cut.delete(host);
  await expect(roomNotice(host)).toHaveText(`Red · ${M[1].first}: written meanwhile`, { timeout: 60_000 });
  await closeChat(member[1]);
  await joinRoom(host, 0);
  await inRoom(host, 'Red');
  await expect(sees(member[1], H)).toBeVisible({ timeout: 20_000 });
});

test('anyone may choose a room; with the switch off neither the page offers it nor the server takes it', async () => {
  const [p, other] = [member[0], member[2]]; // p is in Red; other was given Breakout 2, said Not now, and is in the main room
  const joins = (q: Page) => q.getByTestId('breakout-room-join');
  await joinRoom(p, 2); // nobody gave p this room
  await inRoom(p, 'Breakout 3');
  await openRooms(other);
  await expect(joins(other)).toHaveCount(3);
  const mics = await micOpenings(other);
  await cutOff(other); // it does not hear of the switch
  await openPanel();
  await host.getByTestId('breakout-choose').click();
  await expect(host.getByTestId('breakout-choose')).toHaveAttribute('aria-checked', 'false', { timeout: 15_000 });
  await shots(host, 'switch-off');
  await joins(other).first().click();
  await expect(other.getByTestId('breakout-join-failed')).toContainText('The host has turned off choosing a room.', { timeout: 30_000 });
  await shots(other, 'join-refused');
  await expect(placeOf(other)).toHaveText('Breakout rooms');
  await expect(other.getByRole('button', { name: 'Mute', exact: true }).first()).toBeVisible(); // as it was
  expect(await micOpenings(other)).toBe(mics);
  await expect(sees(other, M[0])).toHaveCount(0);
  await other.getByTestId('breakout-join-failed').getByRole('button', { name: 'Got it' }).click();
  cut.delete(other);
  await openRooms(other);
  await expect(joins(other)).toHaveCount(1, { timeout: 60_000 }); // the one they were given
  await expect(joins(other)).toHaveAttribute('aria-label', "Join 'Breakout 2'");
  await inRoom(p, 'Breakout 3'); // the switch moves nobody
  // Control: on again, the same press works.
  await openPanel();
  await host.getByTestId('breakout-choose').click();
  await expect(joins(other)).toHaveCount(3, { timeout: 15_000 });
  await joinRoom(other, 0);
  await inRoom(other, 'Red');
  await goBack(other);
});

test('transcription started in one room starts in the main room and in every room', async () => {
  await member[0].getByTestId('call-transcribe').click();
  await confirmStart(member[0]);
  for (const p of [host, member[1], member[2]]) await expect(p.getByTestId('call-transcribe-pill-status')).toContainText('Transcribing', { timeout: 60_000 });
});

test('someone who asks to join the call reaches the host inside a room, and lands in the main room', async () => {
  const p = await openAs(late.u, `/m/${code}`);
  await p.getByRole('button', { name: 'Ask to join' }).click();
  await inRoom(host, 'Red');
  await expect(host.getByTestId('call-top-row').getByTestId('meeting-waiting-chip')).toBeVisible({ timeout: 30_000 });
  // The most the bar can hold: a room, its people, a timer, transcription and someone waiting. One line at 320 px.
  await oneLine(host, 320);
  // A lost connection puts its icon there too: with everything else in the bar it still fits, beside the whole time.
  const size = host.viewportSize();
  await host.setViewportSize({ width: 320, height: 700 });
  const lost = await host.getByTestId('call-rooms').evaluate((pill) => {
    const [icon, time] = [pill.querySelector('svg')!, pill.querySelector('[data-testid="call-rooms-left"]')!];
    const was = icon.getAttribute('class') ?? '';
    icon.setAttribute('class', was.replace(/(^| )hidden( |$)/, ' '));
    const [p, i, t] = [pill, icon, time].map((el) => el.getBoundingClientRect());
    icon.setAttribute('class', was);
    return { icon: i.width, left: i.left - p.left, between: t.left - i.right, right: p.right - t.right };
  });
  expect(lost.icon, JSON.stringify(lost)).toBeGreaterThan(0);
  expect(Math.min(lost.left, lost.between, lost.right), JSON.stringify(lost)).toBeGreaterThanOrEqual(0);
  if (size) await host.setViewportSize(size);
  await shots(host, 'top-bar-full');
  // On a desktop the panel takes its part of the width.
  await openPanel();
  for (const width of [1024, 1280, 1440]) await oneLine(host, width);
  await host.getByTestId('call-people').click();
  await expect(host.getByTestId('call-waiting-row')).toContainText(late.first, { timeout: 30_000 });
  await host.getByTestId('call-waiting-section').getByRole('button', { name: /^Admit/ }).first().click();
  await expect(p.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await expect(placeOf(p)).toHaveText('Breakout rooms');
  await expect(sees(p, M[2])).toBeVisible({ timeout: 20_000 });
  await host.getByTestId('call-people-close').click();
  await p.context().close();
});

test('transcription stopped in the main room stops in every room; started there again, it starts in every room', async () => {
  const status = (p: Page) => p.getByTestId('call-transcribe-pill-status'); // inside the wave's list once the label shrank
  const everywhere = async (count: number) => { for (const p of [host, ...member]) await expect(status(p)).toHaveCount(count, { timeout: 60_000 }); };
  const inMain = member[2];
  const stop = async () => {
    if (!(await inMain.getByTestId('call-transcribe-stop').isVisible())) await inMain.getByTestId('call-activity-toggle').click();
    await inMain.getByTestId('call-transcribe-stop').click();
    await inMain.getByTestId('stop-confirm-stop').click({ timeout: 15_000 });
  };
  await expect(placeOf(inMain)).toHaveText('Breakout rooms');
  await everywhere(1);
  await stop();
  await everywhere(0);
  await inMain.getByTestId('call-transcribe').click();
  await confirmStart(inMain);
  await everywhere(1);
  await stop();
  await everywhere(0);
});

test('Return to main room is not undone: nobody is asked again until the host gives a room', async () => {
  await goBack(member[0]);
  await expect.poll(async () => (await copyOf()).people[M[0].id]).toMatchObject({ assigned: null, current: null });
  await member[0].waitForTimeout(1_500); // the copy has arrived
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
    await inRoom(member[i], room);
  }
});

test('closing gives 30 seconds, then brings everyone back muted; a person in the main room notices nothing', async () => {
  await openPanel();
  await host.getByTestId('breakout-close').click();
  await expect(host.getByTestId('breakout-close-question')).toContainText('in 30 seconds');
  await shots(host, 'close-question');
  const pressed = Date.now();
  await host.getByTestId('breakout-close-all').click();
  await expect(member[0].locator('[data-testid="call-rooms"][data-tone="red"]')).toBeVisible({ timeout: 10_000 });
  await expect(member[0].getByTestId('call-rooms-ending-notice')).toContainText('your mic and camera will be turned off');
  await expect(member[2].locator('[data-testid="call-rooms"][data-tone="plain"]')).toBeVisible(); // in the main room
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
  await expect(member[0].getByTestId('call-rooms')).toHaveCount(0);
});

test("after the rooms, a room's line in the chat itself still opens its thread", async () => {
  const p = await openAs(M[2].u, `/chats/c/${conv}`);
  await p.getByTestId('transcript-open').filter({ hasText: 'Red' }).click({ timeout: 45_000 });
  await expect(p).toHaveURL(/\/t\//);
  await expect(p.getByText(`typed in red ${RUN}`).last()).toBeVisible({ timeout: 15_000 });
  await p.context().close();
});

test('the next setup starts from the last one', async () => {
  await host.getByTestId('breakout-got-it').click();
  await openPanel();
  await host.getByTestId('breakout-set-up').click();
  await expect(planRoom(0).getByTestId('breakout-room-name')).toHaveValue('Red');
  await expect(planRoom(0).getByTestId('breakout-chip').filter({ hasText: M[0].first })).toBeVisible();
  await expect(host.getByTestId('breakout-add-timer')).toBeVisible();
});
