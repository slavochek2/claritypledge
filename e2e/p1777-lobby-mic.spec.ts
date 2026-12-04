/**
 * @file p1777-lobby-mic.spec.ts
 * @description P1777, the lobby half of the microphone criterion: in the event meeting room's lobby (before joining), choosing
 * the other of Chromium's two stand-in microphones moves every live microphone track to it, and after Join the other person
 * hears sound on it within 3 seconds. Real browsers, real call engine, TEST server.
 *
 * Run: E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1777-lobby-mic.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { RUN, signIn } from './helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 180_000 });

let A: TestUser;
let B: TestUser;
let eventId = '';
let slug = '';
let conv = '';
let browserRef: Browser;
let pageA: Page;
let pageB: Page;
const contexts: BrowserContext[] = [];
const consoleErrors: string[] = [];

async function openAs(browser: Browser, user: TestUser, path: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  contexts.push(context);
  await context.addInitScript(() => {
    const all: MediaStreamTrack[] = [];
    (window as unknown as { __p1777Tracks: MediaStreamTrack[] }).__p1777Tracks = all;
    const md = navigator.mediaDevices;
    const gum = md.getUserMedia.bind(md);
    md.getUserMedia = async (c) => { ((window as unknown as { __gum?: string[] }).__gum ||= []).push(JSON.stringify(c)); const s = await gum(c); all.push(...s.getTracks()); return s; };
    const clone = MediaStreamTrack.prototype.clone;
    MediaStreamTrack.prototype.clone = function patched(this: MediaStreamTrack) { const t = clone.call(this); all.push(t); return t; };
  });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

const liveTracks = (p: Page) => p.evaluate(() => (window as unknown as { __p1777Tracks: MediaStreamTrack[] }).__p1777Tracks
  .filter((t) => t.readyState === 'live').map((t) => ({ kind: t.kind, device: t.getSettings().deviceId ?? '' })));

function heardLevel(p: Page, ms: number): Promise<number> {
  return p.evaluate(async (wait) => {
    const ctx = new AudioContext();
    await ctx.resume();
    // Remote audio elements may appear after the call screen does: re-query every tick, attach each stream once.
    const analysers = new Map<MediaStream, AnalyserNode>();
    let peak = 0;
    const end = performance.now() + wait;
    const data = new Uint8Array(2048);
    while (performance.now() < end) {
      for (const el of document.querySelectorAll('audio')) {
        const stream = el.srcObject;
        if (stream instanceof MediaStream && !analysers.has(stream)) {
          const an = ctx.createAnalyser();
          ctx.createMediaStreamSource(stream).connect(an);
          analysers.set(stream, an);
        }
      }
      for (const an of analysers.values()) {
        an.getByteTimeDomainData(data);
        for (const b of data) peak = Math.max(peak, Math.abs(b - 128));
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    await ctx.close();
    return peak;
  }, ms);
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1777: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  browserRef = browser;
  A = await createTestUser({ name: `LobbyA ${RUN}` });
  B = await createTestUser({ name: `LobbyB ${RUN}` });
  slug = `p1777-lobby-${RUN}-${Math.random().toString(36).slice(2, 7)}`;
  const { data: ev, error: evErr } = await supabaseAdmin.from('events').insert({
    slug,
    title: `P1777 lobby mic ${RUN}`,
    description: 'P1777 lobby microphone E2E',
    datetime: new Date().toISOString(),
    duration_minutes: 90,
    location: 'Online on Clarity Pledge',
    meeting_mode: 'online_cp',
    host_id: A.user.id,
    preparation_enabled: false,
  }).select('id').single();
  if (evErr || !ev) throw new Error(`event insert: ${evErr?.message}`);
  eventId = ev.id;
  const { error: rsvpErr } = await supabaseAdmin.from('event_rsvps').insert([
    { event_id: eventId, profile_id: A.user.id },
    { event_id: eventId, profile_id: B.user.id },
  ]);
  if (rsvpErr) throw new Error(`rsvp: ${rsvpErr.message}`);
  // The event chat is created on a member's chat-list read.
  const sa = await signIn(A);
  const { data: chats, error: chatsErr } = await sa.client.rpc('get_my_chats');
  if (chatsErr) throw new Error(`get_my_chats: ${chatsErr.message}`);
  const evChat = (chats as { conversation_id: string; event_id: string | null }[]).find((c) => c.event_id === eventId);
  if (!evChat) throw new Error('event chat not found');
  conv = evChat.conversation_id;
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  if (e2) throw new Error(`switch on: ${e2.message}`);
  const { error: e3 } = await supabaseAdmin.from('chat_call_allow').insert([{ user_id: A.user.id }, { user_id: B.user.id }]);
  if (e3) throw new Error(`allow: ${e3.message}`);
});

test.afterAll(async () => {
  test.setTimeout(120_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = [A, B].filter(Boolean).map((u) => u.user.id);
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
  }
  if (ids.length) await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
  if (eventId) await supabaseAdmin.from('events').delete().eq('id', eventId);
  for (const u of [A, B]) if (u) await deleteTestUser(u.user.id).catch(() => undefined);
});

test('smoke: page loads and has no console errors', async () => {
  pageA = await openAs(browserRef, A, `/events/${slug}/room`);
  await expect(pageA.getByTestId('meeting-lobby')).toBeVisible({ timeout: 45_000 });
  await expect(pageA.getByTestId('meeting-join')).toBeVisible();
  expect(consoleErrors.filter((e) => !/fetch failed|favicon/i.test(e))).toEqual([]);
});

test('lobby: A chooses the other microphone before joining; after Join, B hears A on it within 3 seconds', async () => {
  await pageA.getByTestId('device-menu-mic').click();
  const mics = pageA.getByTestId('device-option-mic');
  await expect.poll(() => mics.count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  const unchecked = pageA.locator('[data-testid="device-option-mic"][aria-checked="false"]').first();
  const target = await unchecked.getAttribute('data-device-id');
  expect(target, 'the unchecked microphone has a device id').toBeTruthy();
  await unchecked.click();
  await expect(pageA.locator(`[data-testid="device-option-mic"][data-device-id="${target}"]`)).toHaveAttribute('aria-checked', 'true', { timeout: 5_000 });
  await expect(pageA.getByTestId('device-menu-failed')).toHaveCount(0);
  await pageA.keyboard.press('Escape');

  // Forget every lobby-time request: only what Join itself asks for counts below.
  await pageA.evaluate(() => { (window as unknown as { __gum: string[] }).__gum = []; });
  await pageA.getByTestId('meeting-join').click();
  await expect(pageA.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group', { timeout: 45_000 });

  pageB = await openAs(browserRef, B, `/events/${slug}/room`);
  await expect(pageB.getByTestId('meeting-lobby')).toBeVisible({ timeout: 45_000 });
  await pageB.getByTestId('meeting-join').click();
  await expect(pageB.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group', { timeout: 45_000 });

  const audio = await liveTracks(pageA);
  const live = audio.filter((t) => t.kind === 'audio');
  expect(live.length, 'A holds a live microphone').toBeGreaterThan(0);
  // Chromium's fake devices report "default" for a stream opened with the remembered id as a WISH ({ ideal }), so the track's
  // own deviceId cannot tell the two fake microphones apart here (measured: ideal -> "default", exact -> the real id). What
  // the test can prove is what the app asked the browser for after Join: the chosen id, as the wish, and never another id.
  expect(live.filter((t) => t.device !== target && t.device !== 'default'), 'no live microphone track on another device').toEqual([]);
  const asked = await pageA.evaluate(() => (window as unknown as { __gum: string[] }).__gum.map((c) => JSON.parse(c) as { audio?: { deviceId?: { ideal?: string; exact?: string } } }));
  // The app's invariant (call-devices.ts): Join asks for the remembered mic as a wish ({ ideal }), so a missing one falls back.
  const ideals = asked.map((c) => c.audio?.deviceId?.ideal).filter(Boolean);
  const named = asked.flatMap((c) => [c.audio?.deviceId?.ideal, c.audio?.deviceId?.exact]).filter(Boolean);
  expect(ideals.filter((id) => id === target).length, 'Join requested the chosen microphone as { ideal }').toBeGreaterThan(0);
  expect(named.filter((id) => id !== target), 'no request for any other microphone').toEqual([]);
  expect(await heardLevel(pageB, 3_000), 'B hears A on the chosen microphone').toBeGreaterThan(2);
  expect(consoleErrors.filter((e) => !/fetch failed|favicon/i.test(e)), 'no console errors on either page').toEqual([]);
});
