/**
 * @file p1908-android.spec.ts
 * @description P1908 breakout rooms on a real Android phone in Chrome. OPT-IN and manual: the phone is a person's own.
 *
 *   P1908_PHONE=real     E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1908-android.spec.ts
 *   P1908_PHONE=emulated ... the same steps in a phone-sized window, to test this file without the phone
 *
 * The phone needs USB debugging, the screen on and unlocked, and Chrome or the launcher in front: with another app in front
 * the person is using it, and the run stops. It opens one new tab, uses the phone's microphone, and puts the test address's
 * stored data back as it was. It spends about 10 real participant-minutes.
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { test, expect, chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { RUN, ok, signIn, purgeChatFor } from './helpers/test-chat';

const MODE = process.env.P1908_PHONE ?? '';
const REAL = MODE === 'real';
const SHOTS = process.env.P1908_SHOTS_DIR ?? '';
const CDP_PORT = 9334;
const CHROME = 'com.android.chrome';
test.skip(MODE !== 'real' && MODE !== 'emulated', "opt-in: needs a person's phone on USB (P1908_PHONE=real)");
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });
test.use({ trace: 'off', video: 'off', actionTimeout: 20_000, launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } });

interface Person { u: TestUser; id: string; first: string }
interface Meeting { conv: string; code: string }
const people: Person[] = [];
const contexts: BrowserContext[] = [];
const meetings: Meeting[] = [];
let cdp: Browser | null = null;
let phone: Page;
let origin = '';
let before: Record<string, string> | null = null;
let H: Person;
let P: Person;
let L: Person;

const adb = (...a: string[]) => execFileSync('adb', a, { encoding: 'utf8' });
const inFront = () => adb('shell', 'dumpsys', 'window').split('\n').find((l) => l.includes('mCurrentFocus')) ?? '';
function phoneIsFree() {
  const front = inFront();
  if (!front.includes(CHROME) && !/ [\w.]*launcher[\w.]*\//i.test(front)) throw new Error("another app is in front on the phone: a person is using it; not taking it over");
}

/** Keeps the page's connections, to read how much sound arrives. */
function keepConnections() {
  const pcs: RTCPeerConnection[] = [];
  const Native = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Native { constructor(c?: RTCConfiguration) { super(c); pcs.push(this); } };
  Object.assign(window, { soundIn: async () => {
    let bytes = 0;
    for (const pc of pcs) {
      if (pc.connectionState === 'closed') continue;
      (await pc.getStats()).forEach((v: { type: string; kind?: string; bytesReceived?: number }) => { if (v.type === 'inbound-rtp' && v.kind === 'audio') bytes += v.bytesReceived ?? 0; });
    }
    return bytes;
  } });
}
/** Sound arrives at `p` now. */
async function hears(p: Page) {
  const read = () => p.evaluate(() => (window as unknown as { soundIn: () => Promise<number> }).soundIn());
  await expect.poll(async () => {
    const a = await read();
    await p.waitForTimeout(3_000);
    return (await read()) - a;
  }, { timeout: 40_000 }).toBeGreaterThan(500);
}

async function mk(label: string): Promise<Person> {
  const first = `${label}${RUN}`;
  const u = await createTestUser({ name: `${first} Tester` });
  const p = { u, id: u.user.id, first };
  people.push(p);
  return p;
}
async function meetingOf(p: Person): Promise<Meeting> {
  const s = await signIn(p.u);
  const r = await ok<{ conversation_id: string; code: string }>(s.client.rpc('circle_create', {}), 'circle_create');
  await ok(supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', r.conversation_id).select('id'), 'switch on');
  const m = { conv: r.conversation_id, code: r.code };
  meetings.push(m);
  return m;
}
async function openLocal(browser: Browser, p: Person, url: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone', 'camera'] });
  contexts.push(context);
  await context.addInitScript(keepConnections);
  const page = await context.newPage();
  await setTestSession(page, p.u.email);
  await page.goto(url);
  return page;
}

/** One new tab on the phone; a link opened as another app opens one comes to the front, a tab made over CDP does not. */
async function openPhoneTab(): Promise<Page> {
  phoneIsFree();
  const port = new URL(origin).port;
  adb('reverse', `tcp:${port}`, `tcp:${port}`);
  adb('forward', `tcp:${CDP_PORT}`, 'localabstract:chrome_devtools_remote');
  const id = `p1908=${Date.now()}`;
  adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-p', CHROME, '-d', `'${origin}/robots.txt?${id}'`);
  await new Promise((r) => setTimeout(r, 2_000));
  cdp = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
  const ctx = cdp.contexts()[0];
  await expect.poll(() => ctx.pages().some((x) => x.url().includes(id)), { timeout: 20_000 }).toBe(true);
  const page = ctx.pages().find((x) => x.url().includes(id)) as Page;
  await ctx.grantPermissions(['microphone', 'camera'], { origin });
  return page;
}
/** Signs the phone's tab in as `p` and opens a page. setTestSession scripts every page of its context, which on the phone would
 *  be the person's own tabs, so it runs in a window here and only the stored session goes into the phone's one tab. */
async function phoneAs(browser: Browser, p: Person, url: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await setTestSession(page, p.u.email);
  const stored = await page.evaluate(() => Object.entries({ ...localStorage }).filter(([k]) => /^sb-.*-auth-token$/.test(k)));
  await context.close();
  expect(stored).toHaveLength(1);
  await phone.goto(`${origin}/robots.txt`);
  await phone.evaluate((pairs) => { localStorage.clear(); for (const [k, v] of pairs) localStorage.setItem(k, v); }, stored);
  await phone.goto(`${origin}${url}`, { timeout: 90_000 });
}

/** The element is wholly inside what the phone shows, above the browser's toolbar. */
async function onScreen(testId: string) {
  const at = await phone.getByTestId(testId).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    const v = window.visualViewport as VisualViewport;
    return { top: r.top - v.offsetTop, below: v.offsetTop + v.height - r.bottom, left: r.left - v.offsetLeft, right: v.offsetLeft + v.width - r.right, height: r.height };
  });
  for (const edge of [at.top, at.below, at.left, at.right]) expect(edge, `${testId} ${JSON.stringify(at)}`).toBeGreaterThanOrEqual(-1);
  expect(at.height).toBeGreaterThan(0);
}
async function shot(name: string) {
  if (REAL && !inFront().includes(CHROME)) throw new Error('Chrome is no longer in front on the phone: the result would be from a hidden page');
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const file = path.join(SHOTS, `phone-${name}.png`);
  if (REAL) fs.writeFileSync(file, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 }));
  else await phone.screenshot({ path: file });
}
const banner = (p: Page) => p.getByTestId('breakout-banner');
const sees = (p: Page, who: Person) => p.getByTestId('call-screen').getByTestId('call-tile').filter({ hasText: who.first }).first();
async function openPanel(p: Page) {
  await p.getByTestId('call-more').click();
  await p.getByTestId('more-breakouts').click();
  await expect(p.getByTestId('call-sheet-breakouts')).toBeVisible();
}
async function admit(p: Page) {
  await p.getByTestId('call-people').click();
  await expect(p.getByTestId('call-waiting-row')).toHaveCount(1, { timeout: 30_000 });
  await p.getByTestId('call-waiting-section').getByRole('button', { name: /^Admit/ }).first().click();
  await expect(p.getByTestId('call-waiting-row')).toHaveCount(0, { timeout: 15_000 });
  await p.getByTestId('call-people-close').click();
}

test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const url = process.env.VITE_SUPABASE_URL ?? '';
  if (!url || !isTestProjectUrl(url)) throw new Error('p1908: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  if (REAL) phoneIsFree(); // before anything is created
  origin = new URL(baseURL as string).origin;
  [H, P, L] = [await mk('Hosty'), await mk('Phone'), await mk('Laptop')];
  await ok(supabaseAdmin.from('chat_call_allow').insert(people.map((p) => ({ user_id: p.id }))).select('user_id'), 'allow');
  await ok(supabaseAdmin.from('plan_exempt').insert([H, P].map((p) => ({ user_id: p.id }))).select('user_id'), 'premium');
  if (REAL) phone = await openPhoneTab();
  else {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 643 }, isMobile: true, hasTouch: true, permissions: ['microphone', 'camera'] });
    contexts.push(ctx);
    phone = await ctx.newPage();
    await phone.goto(`${origin}/robots.txt`);
  }
  before = await phone.evaluate(() => ({ ...localStorage }));
  await phone.addInitScript(keepConnections);
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  if (before && phone && !phone.isClosed()) {
    // Off the app first, so nothing of it writes after this; robots.txt has the same storage.
    await phone.goto(`${origin}/robots.txt`).catch(() => undefined);
    await phone.evaluate((kept) => { localStorage.clear(); for (const [k, v] of Object.entries(kept)) localStorage.setItem(k, v); }, before).catch((e: unknown) => console.error(`p1908: the phone's stored data was not put back: ${String(e).split('\n')[0]}`));
    if (REAL) await phone.close().catch(() => undefined);
  }
  await cdp?.close().catch(() => undefined); // lets go of Chrome; does not close it
  if (REAL) try { adb('forward', '--remove', `tcp:${CDP_PORT}`); } catch { /* never made */ }
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = people.map((p) => p.id);
  for (const m of meetings) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', m.conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', m.conv);
  }
  if (meetings.length) await purgeChatFor([], meetings.map((m) => m.conv));
  if (!ids.length) return;
  await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
  await supabaseAdmin.from('plan_exempt').delete().in('user_id', ids);
  await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids);
  await purgeChatFor(ids);
  await deleteTestUsers(ids).catch(() => undefined);
});

test('a participant on the phone: into a room, heard there, back, heard in the main call', async ({ browser }) => {
  const m = await meetingOf(H);
  const host = await openLocal(browser, H, `/chats/c/${m.conv}`);
  await host.getByTestId('chat-call-control').click({ timeout: 30_000 });
  await expect(host.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await phoneAs(browser, P, `/m/${m.code}`);
  await phone.getByRole('button', { name: 'Ask to join' }).click();
  await admit(host);
  await expect(phone.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await expect(sees(host, P)).toBeVisible({ timeout: 30_000 }); // the setup spreads who is connected
  await openPanel(host);
  await host.getByTestId('breakout-set-up').click();
  await host.getByTestId('breakout-save').click();
  await expect(phone.getByTestId('breakout-invite')).toBeVisible({ timeout: 20_000 });
  await onScreen('breakout-invite');
  await shot('invite');
  await phone.getByTestId('breakout-invite-join').click();
  await expect(banner(phone)).toContainText("In 'Breakout 1'", { timeout: 30_000 });
  await onScreen('breakout-banner');
  await shot('in-room');
  await host.getByTestId('breakout-room').first().getByTestId('breakout-room-join').click();
  await expect(sees(host, P)).toBeVisible({ timeout: 30_000 });
  await Promise.all([hears(host), hears(phone)]);
  await phone.getByTestId('breakout-return').click();
  await expect(banner(phone)).not.toContainText("In 'Breakout 1'", { timeout: 30_000 });
  await host.getByTestId('breakout-return').click();
  await expect(sees(host, P)).toBeVisible({ timeout: 30_000 });
  await Promise.all([hears(host), hears(phone)]);
  await phone.getByRole('button', { name: 'Leave', exact: true }).first().click();
});

test('the host on the phone: sets up, opens, edits and closes rooms, with the footer above the toolbar', async ({ browser }) => {
  const m = await meetingOf(P);
  await phoneAs(browser, P, `/chats/c/${m.conv}`);
  await phone.getByTestId('chat-call-control').click({ timeout: 30_000 });
  await expect(phone.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  const laptop = await openLocal(browser, L, `/m/${m.code}`);
  await laptop.getByRole('button', { name: 'Ask to join' }).click();
  await admit(phone);
  await expect(laptop.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await expect(sees(phone, L)).toBeVisible({ timeout: 30_000 });
  await openPanel(phone);
  await phone.getByTestId('breakout-set-up').click();
  await onScreen('breakout-save');
  await shot('host-setup');
  await phone.getByTestId('breakout-save').click();
  await expect(phone.getByTestId('breakout-open')).toBeVisible({ timeout: 20_000 });
  await onScreen('breakout-close');
  await shot('host-open');
  await laptop.getByTestId('breakout-invite-join').click();
  await expect(banner(laptop)).toContainText("In 'Breakout 1'", { timeout: 30_000 });
  await phone.getByTestId('breakout-edit').click();
  await phone.getByTestId('breakout-more').click(); // one more room
  await phone.getByTestId('breakout-save').click();
  await expect(phone.getByTestId('breakout-room')).toHaveCount(3, { timeout: 20_000 });
  await phone.getByTestId('breakout-close').click();
  await expect(phone.getByTestId('breakout-close-question')).toBeVisible();
  await onScreen('breakout-close-question');
  await shot('host-close-question');
  await phone.getByTestId('breakout-close-all').click(); // thirty seconds
  await phone.getByTestId('breakout-close').click(); // Close rooms now
  await expect(laptop.getByTestId('breakout-back')).toBeVisible({ timeout: 30_000 });
  await expect(sees(laptop, P)).toBeVisible({ timeout: 30_000 });
});
