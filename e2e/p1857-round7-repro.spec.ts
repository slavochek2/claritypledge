/**
 * @file p1857-round7-repro.spec.ts
 * @description P1857 round 7: the three reproductions asked for before the build. D101: why one desktop window of a
 * group of three showed a different grid with no round. D95: whether a finger scrolls the choice's list on a phone.
 * D103: whether "Live text stalled" means the live text really stopped, with three people transcribing in one call
 * and one of them on the transcript page. Everything is measured and printed; pictures go to P1857_REPRO_DIR.
 * The live text part sends real speech to TEST's transcription (a few minutes of three people).
 *
 * Run: P1857_REPRO=1 npx playwright test --project=chromium e2e/p1857-round7-repro.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin as admin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { ok, purgeChatFor, signIn, RUN } from './helpers/test-chat';
import { writeSpeechWav } from './helpers/p1688-proof';
import { confirmStart } from './helpers/confirm-start';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const SHOTS = process.env.P1857_REPRO_DIR ?? 'test-results/p1857-round7-repro';
const STEP = 20_000;

test.skip(process.env.P1857_REPRO !== '1', 'a reproduction, run by hand (P1857_REPRO=1)');
test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: STEP });
test.describe.configure({ mode: 'serial', retries: 0, timeout: 420_000 });

let A: TestUser; // host, with many stories
let B: TestUser;
let C: TestUser; // camera off
let conv = '';
let code = '';
let speech: Browser;
const stories: string[] = [];
const contexts: BrowserContext[] = [];
const logs: Record<string, string[]> = {};
const report: Record<string, unknown> = {};
const note = (k: string, v: unknown) => { report[k] = v; console.log(`REPRO ${k}: ${JSON.stringify(v)}`); };

async function open(user: TestUser, name: string, path: string, viewport: { width: number; height: number }, touch = false): Promise<Page> {
  const context = await speech.newContext({ viewport, permissions: ['microphone', 'camera'], ...(touch ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
  contexts.push(context);
  const page = await context.newPage();
  logs[name] = [];
  page.on('console', (m) => { const t = m.text(); if (/room-capture|slice|transcrib/i.test(t)) logs[name].push(`${new Date().toISOString().slice(11, 19)} ${m.type()} ${t.slice(0, 300)}`); });
  page.on('pageerror', (e) => logs[name].push(`pageerror ${e.message.slice(0, 200)}`));
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}
const inCall = (p: Page) => expect(p.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
async function admit(host: Page) {
  const popup = host.getByTestId('meeting-waiting-popup');
  await expect(popup).toBeVisible({ timeout: 60_000 });
  await popup.getByRole('button', { name: /Admit/ }).first().click();
  await expect(popup).toHaveCount(0, { timeout: STEP });
}
async function join(user: TestUser, name: string, host: Page, viewport: { width: number; height: number }, touch = false): Promise<Page> {
  const p = await open(user, name, `/m/${code}`, viewport, touch);
  await p.getByRole('button', { name: 'Ask to join' }).click({ timeout: 60_000 });
  await admit(host);
  await inCall(p);
  return p;
}
const tiles = (p: Page) => p.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-testid="call-tile"]')].filter((e) => e.offsetParent !== null)
  .map((e) => { const r = e.getBoundingClientRect(); return { name: e.querySelector('[data-testid="call-tile-name"]')?.textContent, video: Boolean(e.querySelector('video')), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; }));

let pA: Page;
let pB: Page;
let pC: Page;

test.beforeAll(async ({ playwright }) => {
  if (!isTestProjectUrl(SUPABASE_URL)) throw new Error('not the TEST server; refusing to run');
  test.setTimeout(240_000);
  const wav = writeSpeechWav();
  speech = await playwright.chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`] });
  fs.rmSync(SHOTS, { recursive: true, force: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  [A, B, C] = await Promise.all(['Ada', 'Ben', 'Cy'].map((n) => createTestUser({ name: `${n} Example ${RUN}` })));
  const r = await ok<{ conversation_id: string; code: string }>((await signIn(A)).client.rpc('circle_create', {}), 'circle_create');
  conv = r.conversation_id;
  code = r.code;
  await ok(admin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv), 'switch on');
  await ok(admin.from('chat_call_allow').insert([A, B, C].map((u) => ({ user_id: u.user.id }))), 'allow');
  await ok(admin.from('plan_exempt').insert({ user_id: A.user.id }).select('user_id'), 'no plan limits');
  for (let i = 0; i < 16; i += 1) {
    stories.push((await ok<{ id: string }>(admin.from('stories').insert({ author_id: A.user.id, content: `Story number ${i + 1} about a walk, a plan and a lesson that took weeks to see.`, visibility: 'public' }).select('id').single(), 'story')).id);
  }
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  fs.writeFileSync(`${SHOTS}/report.json`, JSON.stringify({ report, logs }, null, 2));
  for (const c of contexts) await c.close().catch(() => undefined);
  await speech?.close().catch(() => undefined);
  const ids = [A, B, C].filter(Boolean).map((u) => u.user.id);
  if (conv) {
    await admin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await admin.from('chat_calls').delete().eq('conversation_id', conv);
    await admin.from('transcribe_rooms').delete().eq('conversation_id', conv);
  }
  if (ids.length) {
    await admin.from('chat_call_allow').delete().in('user_id', ids);
    await admin.from('clarity_sessions').delete().in('creator_profile_id', ids);
    if (stories.length) await admin.from('stories').delete().in('id', stories);
    await purgeChatFor(ids, conv ? [conv] : []);
    await deleteTestUsers(ids);
  }
});

test('D101: three people on desktops, no round: what each window draws', async () => {
  const WIDE = { width: 1511, height: 790 }; // the founder's window (3022 x 1866 screenshot at 2x)
  pA = await open(A, 'A', `/chats/c/${conv}`, WIDE);
  await pA.getByTestId('chat-call-control').click({ timeout: 60_000 });
  await inCall(pA);
  const ready = pA.getByTestId('meeting-ready-card').getByRole('button', { name: 'Close' });
  if (await ready.isVisible()) await ready.click();
  pB = await join(B, 'B', pA, { width: 1280, height: 800 });
  pC = await join(C, 'C', pA, { width: 1280, height: 800 });
  // C's camera off, as the founder's third window had it.
  if ((await pC.locator('[data-testid="call-tile"][data-local="true"] video').count()) > 0) await pC.getByTestId('chat-call-camera').click();
  await expect(pA.getByTestId('call-tile')).toHaveCount(3, { timeout: 60_000 });
  await pA.waitForTimeout(3_000);
  for (const [name, page] of [['A', pA], ['B', pB], ['C', pC]] as const) {
    const panel = await page.getByTestId('call-chat-panel').isVisible().catch(() => false);
    note(`D101.${name}.${page.viewportSize()!.width}x${page.viewportSize()!.height}.panel=${panel}`, await tiles(page));
    await page.screenshot({ path: `${SHOTS}/d101-${name}-panel-${panel}.png` });
  }
  for (const s of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }, { width: 1511, height: 790 }]) {
    await pA.setViewportSize(s);
    await pA.waitForTimeout(1_000);
    note(`D101.A.${s.width}x${s.height}.panelClosed`, await tiles(pA));
    await pA.screenshot({ path: `${SHOTS}/d101-A-${s.width}-closed.png` });
    await pA.getByTestId('call-chat').click();
    await expect(pA.getByTestId('call-chat-panel')).toBeVisible();
    await pA.waitForTimeout(1_000);
    note(`D101.A.${s.width}x${s.height}.panelOpen`, await tiles(pA));
    await pA.screenshot({ path: `${SHOTS}/d101-A-${s.width}-open.png` });
    await pA.getByTestId('call-chat').click();
    await expect(pA.getByTestId('call-chat-panel')).toBeHidden();
  }
});

test('D95: a finger scrolls the choice\'s list on a phone, keyboard closed and open', async () => {
  // A goes to a phone with touch: a new page in the same call.
  await pA.close();
  pA = await open(A, 'A-phone', `/chats/c/${conv}`, { width: 370, height: 674 }, true);
  await pA.getByTestId('chat-call-control').click({ timeout: 60_000 }).catch(() => undefined);
  await inCall(pA);
  await pA.getByTestId('call-request-to-listen').click({ timeout: 60_000 });
  const principle = pA.getByTestId('in-call-principle-overlay');
  if (await principle.isVisible().catch(() => false)) { await pA.getByTestId('principle-opt-in-yes').click(); await pA.getByTestId('call-request-to-listen').click(); }
  const sheet = pA.getByTestId('call-mobile-drawer');
  await expect(sheet).toBeVisible({ timeout: STEP });
  const who = sheet.getByRole('button', { name: new RegExp(B.name.split(' ')[0]) }).first();
  if (await who.isVisible().catch(() => false)) await who.click();
  const row = sheet.locator('[data-testid^="listening-topic-story-"]').first();
  await expect(row).toBeVisible({ timeout: STEP });
  const cdp = await pA.context().newCDPSession(pA);
  const keyboard = (px: number) => pA.evaluate((inset) => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, get: () => window.innerHeight - inset });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  }, px);
  const scroller = () => row.evaluate((el) => {
    let n: HTMLElement | null = el.parentElement;
    while (n && !(n.scrollHeight > n.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(n).overflowY))) n = n.parentElement;
    if (!n) return null;
    n.setAttribute('data-repro-scroller', '1');
    const r = n.getBoundingClientRect();
    return { id: n.dataset.testid ?? n.className.slice(0, 80), top: n.scrollTop, max: n.scrollHeight - n.clientHeight, x: r.x + r.width / 2, y: r.y + Math.min(r.height / 2, 80), h: Math.round(r.height) };
  });
  const top = () => pA.evaluate(() => document.querySelector<HTMLElement>('[data-repro-scroller]')?.scrollTop ?? -1);
  for (const s of [{ width: 320, height: 640 }, { width: 370, height: 674 }, { width: 375, height: 667 }]) {
    for (const keys of [0, s.width === 320 ? 260 : 280]) {
      await pA.setViewportSize(s);
      if (keys) { await sheet.getByTestId('listening-topic-search').tap(); await keyboard(keys); } else { await keyboard(0); await sheet.getByTestId('listening-topic-search').blur(); }
      await pA.waitForTimeout(600);
      const before = await scroller();
      if (!before) { note(`D95.${s.width}.keys${keys}`, 'no scrolling box around the list (all of it fits)'); continue; }
      await pA.evaluate(() => { const n = document.querySelector<HTMLElement>('[data-repro-scroller]'); if (n) n.scrollTop = 0; });
      await cdp.send('Input.synthesizeScrollGesture', { x: Math.round(before.x), y: Math.round(before.y), yDistance: -250, gestureSourceType: 'touch', speed: 800 });
      await pA.waitForTimeout(800);
      const after = await top();
      note(`D95.${s.width}.keys${keys}`, { box: before.id, height: before.h, canScroll: before.max, scrolledBy: after });
      await pA.screenshot({ path: `${SHOTS}/d95-${s.width}-keys${keys}.png` });
      await pA.evaluate(() => document.querySelector('[data-repro-scroller]')?.removeAttribute('data-repro-scroller'));
    }
  }
  await keyboard(0);
  await sheet.getByTestId('listening-panel-close').click();
});

test('D103: three people transcribe; one goes to the transcript page: does the live text stop?', async () => {
  const room = async () => (await admin.from('transcribe_rooms').select('id, code').eq('conversation_id', conv).is('ended_at', null).maybeSingle()).data;
  const pieces = async (roomId: string) => {
    const { data: seats } = await admin.from('transcribe_room_members').select('id, display_name, slice_count, capture_ended_at').eq('room_id', roomId);
    const out: Record<string, unknown> = {};
    for (const s of seats ?? []) {
      const { count } = await admin.from('transcribe_live_pieces').select('*', { count: 'exact', head: true }).eq('member_id', s.id);
      out[String(s.display_name).split(' ')[0]] = { pieces: count, slices: s.slice_count, ended: s.capture_ended_at };
    }
    return out;
  };
  const statuses = async () => {
    const out: Record<string, string> = {};
    for (const [n, p] of [['A', pA], ['B', pB], ['C', pC]] as const) out[n] = (await p.locator('[data-testid="call-transcribe-pill"]:visible').first().innerText().catch(() => '(no pill)')).replace(/\s+/g, ' ');
    return out;
  };
  // B on a desktop presses AI transcribe (A is on a phone since D95, where it sits in More).
  const start = pB.getByTestId('call-transcribe');
  await start.click({ timeout: STEP });
  await confirmStart(pB); // D128
  await expect.poll(room, { timeout: 60_000 }).not.toBeNull();
  const r = (await room())!;
  note('D103.room', r.code);
  const t0 = Date.now();
  for (let i = 1; i <= 4; i += 1) {
    await pA.waitForTimeout(20_000);
    note(`D103.inCall.${Math.round((Date.now() - t0) / 1000)}s`, { pieces: await pieces(r.id), status: await statuses() });
  }
  await pC.setViewportSize({ width: 370, height: 674 });
  await pC.goto(`/transcribe/${r.code}`);
  await pC.waitForTimeout(3_000);
  await pC.screenshot({ path: `${SHOTS}/d103-C-transcript-page.png` });
  note('D103.C.url', pC.url());
  for (let i = 1; i <= 4; i += 1) {
    await pA.waitForTimeout(20_000);
    note(`D103.CofTranscriptPage.${Math.round((Date.now() - t0) / 1000)}s`, { pieces: await pieces(r.id), status: await statuses() });
  }
  await pC.screenshot({ path: `${SHOTS}/d103-C-after.png` });
  await pA.screenshot({ path: `${SHOTS}/d103-A-after.png` });
  for (const [n, l] of Object.entries(logs)) note(`D103.log.${n}`, l.slice(-25));
  expect(chromium).toBeTruthy();
});
