/**
 * @file p1892-phone-receives-shown-cameras.spec.ts
 * @description P1892 (founder, 2026-12-22: "check it and check to prove it"): in a real group call of six on TEST, every
 * camera on, a phone-sized window receives video only for the pictures on its page, and none for the hidden ones. The
 * same window at desktop size, where all six fit, is the control: the hidden cameras then do arrive, so a count that
 * always says "few" cannot pass. Measured from the browser's own receive counters, not from what is drawn.
 *
 * Before the fix the phone showed 3 others and received 5: a camera no tile had drawn was never paused, because the engine
 * looks at a camera's visibility only once an element is attached (cameraWaitsForScreen in src/lib/calls/call-join.ts).
 *
 * Run: E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1892-phone-receives-shown-cameras.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { RUN, adminConversation, signIn } from './helpers/test-chat';
import { ROOM_CALL_COPY } from '../src/app/pages/chat/call/call-room-copy';
import { LISTENING_GAME_UI } from '../src/app/pages/chat/call/call-listening-copy';

const PEOPLE = 6;
/** A phone page holds four pictures: one's own and three others. */
const PHONE_OTHERS = 3;
const WINDOW_MS = 15_000;
/** A stream that is switched off still trickles a few control bytes; a live camera sends hundreds of kilobytes in the window. */
const LIVE_BYTES = 20_000;

test.use({
  trace: 'off', video: 'off', screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 420_000 });

const people: TestUser[] = [];
const contexts: BrowserContext[] = [];
let org: TestOrganization | undefined;
let conv = '';

async function openAs(browser: Browser, user: TestUser, viewport: { width: number; height: number }): Promise<Page> {
  const context = await browser.newContext({ viewport });
  contexts.push(context);
  await context.addInitScript(() => {
    const pcs: RTCPeerConnection[] = [];
    const Native = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Native { constructor(c?: RTCConfiguration) { super(c); pcs.push(this); } };
    const incoming = (kind: string) => async () => {
      const out: Record<string, number> = {};
      for (const pc of pcs) {
        if (pc.connectionState === 'closed') continue;
        // Keyed by the browser's track id, so an arriving camera can be matched to the picture that shows it.
        (await pc.getStats()).forEach((v: { type: string; kind?: string; trackIdentifier?: string; bytesReceived?: number }) => {
          if (v.type === 'inbound-rtp' && v.kind === kind && v.trackIdentifier) out[v.trackIdentifier] = v.bytesReceived ?? 0;
        });
      }
      return out;
    };
    Object.assign(window, { __videoIn: incoming('video'), __audioIn: incoming('audio') });
  });
  const page = await context.newPage();
  await setTestSession(page, user.email);
  await page.goto(`/chats/c/${conv}`);
  await page.getByTestId('chat-call-control').click({ timeout: 45_000 });
  await expect(page.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group', { timeout: 60_000 });
  return page;
}

async function cameraOn(p: Page) {
  const cam = p.getByTestId('chat-call-camera');
  await expect(async () => {
    if ((await cam.getAttribute('aria-label')) === ROOM_CALL_COPY.turnCameraOn) await cam.click();
    await expect(cam).toHaveAttribute('aria-label', ROOM_CALL_COPY.turnCameraOff, { timeout: 8_000 });
  }).toPass({ timeout: 40_000 });
}

/** The cameras that brought picture data during `ms`: track id -> bytes. */
async function arriving(p: Page, ms: number): Promise<Record<string, number>> {
  const read = () => p.evaluate(() => (window as unknown as { __videoIn: () => Promise<Record<string, number>> }).__videoIn());
  const before = await read();
  await p.waitForTimeout(ms);
  const after = await read();
  return Object.fromEntries(Object.entries(after).map(([id, n]) => [id, n - (before[id] ?? 0)]));
}
const live = (bytes: Record<string, number>, ms: number) =>
  Object.keys(bytes).filter((id) => bytes[id] > (LIVE_BYTES * ms) / WINDOW_MS).sort();

/**
 * The other people's video on screen now, as track ids: every video really drawn in the page or in the floating window (a
 * tile, a strip, a shared screen), one's own left out. Drawn = it has a size and overlaps the window it is in.
 */
const shown = (p: Page) => p.evaluate(() => {
  const float = (window as unknown as { documentPictureInPicture?: { window: Window | null } }).documentPictureInPicture?.window;
  const own = '[data-local], [data-testid="floating-call-self-view"]';
  const ids = [window, ...(float ? [float] : [])].flatMap((w) => [...w.document.querySelectorAll('video')].filter((v) => {
    const r = v.getBoundingClientRect();
    return !v.closest(own) && r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < w.innerWidth && r.top < w.innerHeight;
  }).flatMap((v) => (v.srcObject as MediaStream | null)?.getVideoTracks().map((t) => t.id) ?? []));
  return [...new Set(ids)].sort();
});

/** People whose sound brought data during `ms`. */
async function heard(p: Page, ms: number): Promise<number> {
  const read = () => p.evaluate(() => (window as unknown as { __audioIn: () => Promise<Record<string, number>> }).__audioIn());
  const before = await read();
  await p.waitForTimeout(ms);
  const after = await read();
  return Object.entries(after).filter(([id, n]) => n - (before[id] ?? 0) > 1_000).length;
}

/** Waits up to 30 s for what arrives to match what is shown, then measures over the full window either way. */
async function measure(p: Page, label: string) {
  for (const end = Date.now() + 30_000; Date.now() < end;) {
    if (JSON.stringify(live(await arriving(p, 3_000), 3_000)) === JSON.stringify(await shown(p))) break;
  }
  const bytes = await arriving(p, WINDOW_MS);
  const result = { shown: await shown(p), live: live(bytes, WINDOW_MS) };
  console.log(`P1892 ${label}: ${result.shown.length} other pictures shown, ${result.live.length} cameras arriving; bytes in ${WINDOW_MS / 1000}s: ${Object.values(bytes).sort((x, y) => y - x).join(', ')}`);
  return result;
}

test.beforeAll(async () => {
  if (!isTestProjectUrl(process.env.VITE_SUPABASE_URL ?? '')) throw new Error('p1892: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  org = await createTestOrganization({ name: `Six cameras org ${RUN}` });
  for (let i = 0; i < PEOPLE; i += 1) {
    const u = await createTestUser({ name: `Camera${i} ${RUN}` });
    people.push(u);
    await createTestMembership(org.id, u.user.id);
  }
  // The organization's group chat is created on a member's first chat-list read.
  const { error } = await (await signIn(people[0])).client.rpc('get_my_chats');
  if (error) throw new Error(`get_my_chats: ${error.message}`);
  conv = await adminConversation('group', { org_id: org.id });
  const on = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  if (on.error) throw new Error(`switch on: ${on.error.message}`);
  const allow = await supabaseAdmin.from('chat_call_allow').insert(people.map((u) => ({ user_id: u.user.id })));
  if (allow.error) throw new Error(`allow: ${allow.error.message}`);
  // The host is on Premium, so the call may hold more than two people. The row goes with the profile.
  const exempt = await supabaseAdmin.from('plan_exempt').insert({ user_id: people[0].user.id });
  if (exempt.error) throw new Error(`plan_exempt: ${exempt.error.message}`);
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = people.map((u) => u.user.id);
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
  }
  if (ids.length) await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
  if (org) {
    await supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id);
    await supabaseAdmin.from('organization').delete().eq('id', org.id);
  }
  for (const u of people) await deleteTestUser(u.user.id).catch(() => undefined);
});

const senders: Page[] = [];
let phone: Page;

/** Waits for the expected number of pictures, then checks that exactly those arrive. */
async function exactly(p: Page, label: string, count?: number) {
  if (count !== undefined) await expect.poll(async () => (await shown(p)).length, { timeout: 45_000, message: label }).toBe(count);
  const m = await measure(p, label);
  expect(m.live, `${label}: what arrives is what is shown`).toEqual(m.shown);
  return m;
}

test('six people, every camera on: a phone receives only the cameras it shows; the same window at desktop size receives all', async ({ browser }) => {
  for (const u of people.slice(0, PEOPLE - 1)) {
    const p = await openAs(browser, u, { width: 1280, height: 800 });
    await cameraOn(p);
    senders.push(p);
  }
  phone = await openAs(browser, people[PEOPLE - 1], { width: 375, height: 700 });
  await cameraOn(phone);
  // Settled before measuring: more than one page, and a stable number of pictures with a camera on this one.
  await expect(phone.getByTestId('meeting-page-indicator')).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await shown(phone)).length, { timeout: 45_000 }).toBe(PHONE_OTHERS);
  const onPhone = await measure(phone, 'phone 375');

  await phone.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(async () => (await shown(phone)).length, { timeout: 45_000 }).toBe(PEOPLE - 1);
  const onDesktop = await measure(phone, 'desktop 1280');
  expect(onDesktop.live, 'control: every camera arrives when every picture is shown').toEqual(onDesktop.shown);

  await phone.setViewportSize({ width: 375, height: 700 });
  await expect.poll(async () => (await shown(phone)).length, { timeout: 45_000 }).toBe(PHONE_OTHERS);
  const phoneAgain = await measure(phone, 'phone again');

  expect.soft(phoneAgain.live, 'a camera shown once and then hidden stops arriving').toEqual(phoneAgain.shown);
  expect(onPhone.live, 'the phone receives exactly the cameras it shows').toEqual(onPhone.shown);
});

test('sound of people who are not on screen keeps arriving', async () => {
  expect((await shown(phone)).length).toBe(PHONE_OTHERS);
  expect(await heard(phone, 8_000)).toBe(PEOPLE - 1);
});

test('on the next page exactly its cameras arrive, and back on the first page again', async () => {
  const first = await shown(phone);
  await phone.getByTestId('meeting-page-next').click();
  const second = await exactly(phone, 'phone page 2', PEOPLE - 1 - PHONE_OTHERS);
  expect(second.shown.filter((id) => first.includes(id)), 'other people than on page 1').toEqual([]);
  await phone.getByTestId('meeting-page-prev').click();
  await exactly(phone, 'phone page 1 again', PHONE_OTHERS);
});

test('minimised to the bar no camera arrives; the floating window receives the one it shows; back in the call they return', async () => {
  await phone.getByTestId('call-minimise').click();
  await exactly(phone, 'minimised', 0);
  expect(await heard(phone, 8_000), 'everyone is still heard').toBe(PEOPLE - 1);
  await phone.getByTestId('call-bar-return').click();
  await exactly(phone, 'back from the bar', PHONE_OTHERS);

  const desk = senders[0];
  await desk.getByTestId('call-more').click();
  await desk.getByTestId('call-pop-out').click();
  await desk.getByTestId('call-minimise').click();
  await exactly(desk, 'floating window', 1);
  await desk.getByTestId('call-bar-return').click();
  await exactly(desk, 'desktop back from the floating window', PEOPLE - 1);
});

test('a shared screen arrives on the phone', async () => {
  // A drawn picture stands in for the shared screen, so the run never shows this computer's own.
  await senders[1].evaluate(() => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [1280, 720];
    const g = c.getContext('2d')!;
    setInterval(() => { for (let x = 0; x < 1280; x += 20) for (let y = 0; y < 720; y += 20) { g.fillStyle = `hsl(${Math.random() * 360} 80% 50%)`; g.fillRect(x, y, 20, 20); } }, 200);
    navigator.mediaDevices.getDisplayMedia = () => Promise.resolve(c.captureStream(5));
  });
  await senders[1].getByTestId('chat-call-share').click();
  await expect(phone.getByTestId('call-share')).toBeVisible({ timeout: 45_000 });
  const share = await phone.getByTestId('call-share').locator('video').first().evaluate((v) => ((v as HTMLVideoElement).srcObject as MediaStream).getVideoTracks()[0].id);
  const m = await exactly(phone, 'during a share');
  expect(m.live, 'the shared screen is one of them').toContain(share);
  await senders[1].getByTestId('chat-call-share').click();
  await expect(phone.getByTestId('call-share')).toHaveCount(0, { timeout: 45_000 });
  await exactly(phone, 'after the share', PHONE_OTHERS);
});

test('during a listening round exactly the cameras on screen arrive, for its Speaker and for a watcher', async () => {
  const [listener, watcher] = [senders[0], senders[2]];
  await phone.getByTestId('call-request-to-listen').click();
  await phone.getByTestId('principle-opt-in-yes').click();
  // The yes only opts in (P1857 D79); a press before it is saved would open the principle again.
  await expect(phone.getByTestId('in-call-principle-overlay')).toHaveCount(0, { timeout: 30_000 });
  await expect(phone.getByTestId('call-request-to-listen')).toHaveText(LISTENING_GAME_UI.pullUpToSpeak, { timeout: 30_000 });
  await phone.getByTestId('call-request-to-listen').click();
  await phone.getByTestId(`listening-partner-chip-${people[0].user.id}`).click(); // with several people, who should listen comes first
  await phone.getByTestId('listening-draft-ask').click();
  await listener.getByTestId('listening-accept').click({ timeout: 30_000 });
  await listener.getByTestId('principle-opt-in-yes').click();
  await expect(listener.getByTestId('listening-listener-rating-card')).toBeVisible({ timeout: 30_000 });
  expect((await exactly(phone, 'round, the Speaker on a phone')).live.length, 'the Speaker sees at least the Listener').toBeGreaterThan(0);
  await exactly(watcher, 'round, a watcher at desktop size', PEOPLE - 1);
  await watcher.setViewportSize({ width: 375, height: 700 });
  await exactly(watcher, 'round, a watcher on a low phone, everyone else in the thin row');
  await watcher.setViewportSize({ width: 375, height: 800 });
  await exactly(watcher, 'round, a watcher on a tall phone');
  await watcher.setViewportSize({ width: 1280, height: 800 });
});

test('after leaving and coming back exactly the cameras on screen arrive', async () => {
  await phone.reload();
  await phone.getByTestId('chat-call-control').click({ timeout: 45_000 });
  await expect(phone.getByTestId('call-screen')).toHaveAttribute('data-mode', 'group', { timeout: 60_000 });
  await cameraOn(phone);
  const m = await exactly(phone, 'after coming back');
  expect(m.shown.length, 'at least one other picture is on screen').toBeGreaterThan(0);
});

test('with two people left, the one other camera arrives, and none while minimised', async () => {
  for (const p of senders.slice(1)) await p.getByTestId('chat-call-leave').click();
  await exactly(phone, 'two people', 1);
  await phone.getByTestId('call-minimise').click();
  await exactly(phone, 'two people, minimised', 0);
});
