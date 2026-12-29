/**
 * @file p1809-meeting-guest.spec.ts
 * @description P1809 end to end on TEST: a signed-out person opens a meeting link, types a name, accepts the terms, waits, is let
 * in by a host who sees "guest", and is in the call with no email or password. Then the edges: outside the meeting they see
 * "Sign up to continue"; leaving offers "Host your own meetings"; a signed-in person never sees the door.
 *
 * Opt-in (it spends a few real call-engine participant-minutes):
 *   P1809_LIVE=1 npx playwright test --project=chromium e2e/p1809-meeting-guest.spec.ts
 */
// e2e-exclusive: the call engine is shared.
import { mkdirSync } from 'node:fs';
import { test, expect, type Browser, type BrowserContext, type Page, type Request } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { ok, signIn, purgeChatFor } from './helpers/test-chat';
import { confirmStart } from './helpers/confirm-start';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 180_000 });
test.skip(process.env.P1809_LIVE !== '1', 'opt-in: spends real call-engine participant-minutes (P1809_LIVE=1)');

let browserRef: Browser;
let host: TestUser;
let member: TestUser;
let pageH: Page;
let pageG: Page;
let guestId = '';
let leftoverId = '';
let conv = '';
let code = '';
const contexts: BrowserContext[] = [];
/** Every request of the guest's browser the server refused, and the page's own errors. */
const refusedCalls: string[] = [];
const pageErrors: string[] = [];

async function open(path: string, as?: TestUser): Promise<Page> {
  // P1857 D84: the browser was already allowed, so the link page asks nothing of its own (its question: p1857-round6).
  const context = await browserRef.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone', 'camera'] });
  contexts.push(context);
  const page = await context.newPage();
  if (as) await setTestSession(page, as.email);
  await page.goto(path);
  return page;
}

async function shot(p: Page, name: string, sizes: Array<[number, number]> = [[1280, 800], [768, 1024], [375, 812], [320, 700]]) {
  const dir = process.env.P1809_SHOTS_DIR ?? test.info().outputPath('shots');
  mkdirSync(dir, { recursive: true });
  for (const [w, h] of sizes) {
    await p.setViewportSize({ width: w, height: h });
    await expect.poll(() => p.evaluate(() => window.innerWidth)).toBe(w);
    await p.waitForTimeout(400); // the layout settles first: the check reads what the picture shows
    const wide = await p.evaluate(() => (document.documentElement.scrollWidth <= window.innerWidth ? [] : [`document ${document.documentElement.scrollWidth} wide`, ...[...document.querySelectorAll('*')]
      .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1)
      .map((e) => `${e.tagName}#${e.getAttribute('data-testid') ?? ''}.${String(e.getAttribute('class')).slice(0, 90)} right=${Math.round(e.getBoundingClientRect().right)} ${getComputedStyle(e).position}`)]));
    expect(wide, `${name} fits at ${w}`).toEqual([]);
    await p.screenshot({ path: `${dir}/${name}-${w}.png` });
  }
  await p.setViewportSize({ width: 1280, height: 800 });
}

/** A phone's narrowest width: the button keeps a margin on both sides. */
async function keepsMargin(p: Page, testId: string): Promise<void> {
  await p.setViewportSize({ width: 320, height: 700 });
  const box = await p.getByTestId(testId).boundingBox();
  expect(box!.x, `${testId} left margin`).toBeGreaterThanOrEqual(12);
  expect(box!.x + box!.width, `${testId} right margin`).toBeLessThanOrEqual(308);
  await p.setViewportSize({ width: 1280, height: 800 });
}

/** The guest's seat in the meeting chat, from the server's own row. */
async function seat(): Promise<'in' | 'left'> {
  const { data, error } = await supabaseAdmin.from('chat_circle_members').select('left_at').eq('conversation_id', conv).eq('profile_id', guestId).single();
  if (error) throw new Error(`seat: ${error.message}`);
  return data.left_at === null ? 'in' : 'left';
}

/** The guest asks from the link, and the host, in the call, lets them in. */
async function askAndLetIn(): Promise<void> {
  await pageH.bringToFront();
  await pageG.getByRole('button', { name: 'Ask to join' }).click();
  await expect(pageG.getByText('Please wait until a meeting host brings you into the call')).toBeVisible({ timeout: 15_000 });
  const row = pageH.getByTestId('call-waiting-row');
  const view = pageH.getByTestId('meeting-waiting-popup').getByRole('button', { name: 'View' });
  await expect(row.or(view).first()).toBeVisible({ timeout: 15_000 });
  if ((await row.count()) === 0) await view.click(); // no pop-up while the host's People list is open: it shows the row itself
  await row.getByRole('button', { name: 'Admit', exact: true }).click();
}

/** Requests and answer bytes of the guest's browser to our server, for the spec's Cost Budget. */
const traffic = { requests: 0, bytes: 0 };

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || !isTestProjectUrl(SUPABASE_URL)) throw new Error('p1809: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  browserRef = browser;
  host = await createTestUser({ name: 'Hana Host' });
  member = await createTestUser({ name: 'Mia Member' });
  const sH = await signIn(host);
  const r = await ok<{ conversation_id: string; code: string }>(sH.client.rpc('circle_create', {}), 'circle_create');
  conv = r.conversation_id;
  code = r.code;
});

test.afterAll(async () => {
  for (const c of contexts) await c.close().catch(() => undefined);
  if (conv) await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
  const ids = [host?.user.id, member?.user.id, guestId, leftoverId].filter(Boolean);
  await purgeChatFor(ids, conv ? [conv] : []);
  if (guestId) {
    await supabaseAdmin.from('clarity_sessions').delete().eq('creator_profile_id', guestId);
    await supabaseAdmin.auth.admin.deleteUser(guestId);
  }
  if (leftoverId) await supabaseAdmin.auth.admin.deleteUser(leftoverId);
  await deleteTestUsers([host?.user.id, member?.user.id].filter(Boolean));
});

/** The tile shows moving pictures, not an empty box: its video has a live track and its clock runs (review round 9). */
async function cameraPlays(where: string): Promise<void> {
  const look = () => pageG.getByTestId('guest-preview').evaluate((v) => {
    const el = v as HTMLVideoElement;
    const tracks = el.srcObject instanceof MediaStream ? el.srcObject.getVideoTracks() : [];
    return { live: tracks.some((t) => t.readyState === 'live'), wide: el.videoWidth > 0, at: el.currentTime };
  });
  await expect.poll(async () => { const s = await look(); return s.live && s.wide && s.at > 0; }, { message: `${where}: the camera shows`, timeout: 15_000 }).toBe(true);
  const before = (await look()).at;
  await expect.poll(async () => (await look()).at, { message: `${where}: the picture moves`, timeout: 5_000 }).toBeGreaterThan(before);
}

test('the door: continue as guest, a name, the terms, and the waiting screen', async () => {
  pageG = await open(`/m/${code}`);
  pageG.on('response', (r) => {
    if (r.url().startsWith(SUPABASE_URL) && r.status() >= 400) refusedCalls.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  pageG.on('requestfinished', (r) => {
    if (!r.url().startsWith(SUPABASE_URL)) return;
    traffic.requests += 1;
    void r.sizes().then((z) => { traffic.bytes += z.responseBodySize + z.responseHeadersSize; }).catch(() => undefined);
  });
  pageG.on('pageerror', (e) => pageErrors.push(e.message));
  // Founder, 2026-12-15: the first screen names the host, has the person's own tile and no site header; since P1955 Google and email stand before guest.
  await expect(pageG.getByRole('heading', { name: 'Hana Host invited you to a meeting' })).toBeVisible({ timeout: 30_000 });
  await expect(pageG.getByTestId('guest-tile')).toBeVisible();
  await expect(pageG.getByRole('button', { name: 'Create an account' })).toHaveCount(0);
  await expect(pageG.getByRole('navigation')).toHaveCount(0);
  await expect(pageG.getByRole('contentinfo')).toHaveCount(0);
  await pageG.getByRole('button', { name: 'Turn on camera' }).click();
  await cameraPlays('first screen');
  await expect(pageG.getByRole('button', { name: /^(Continue|Join as) / })).toHaveText(['Continue with Google', 'Continue with email', 'Join as guest']);
  await shot(pageG, '1-door');
  await pageG.getByRole('button', { name: 'Join as guest' }).click();
  await expect(pageG.getByRole('heading', { name: 'Hana Host invited you to a meeting' })).toBeVisible(); // P1955: the title stays

  // An empty name makes no account. Changed (founder, 2026-12-16, D13): no tick box; the press accepts the terms under the button.
  await pageG.getByRole('button', { name: 'Ask to join' }).click();
  await expect(pageG.getByTestId('door-error')).toBeVisible();
  await pageG.getByPlaceholder('Enter your name').fill('Gina Guest');
  await expect(pageG.getByRole('checkbox')).toHaveCount(0);
  await expect(pageG.getByTestId('signup-terms-line')).toHaveText('By joining, you agree to our Terms. Read our Privacy Policy.');
  expect(await pageG.evaluate(() => Object.keys(localStorage).filter((k) => k.endsWith('-auth-token')))).toEqual([]);
  await shot(pageG, '2-name');

  // A press that hangs says on what: requests the server has not answered, or the browser lock the press waits for.
  const unanswered = new Set<Request>();
  pageG.on('request', (q) => { if (q.url().startsWith(SUPABASE_URL)) unanswered.add(q); });
  for (const done of ['requestfinished', 'requestfailed'] as const) pageG.on(done as 'requestfinished', (q) => unanswered.delete(q));
  await pageG.getByRole('button', { name: 'Ask to join' }).click();
  await expect(pageG.getByText('Please wait until a meeting host brings you into the call')).toBeVisible({ timeout: 30_000 }).catch(async (e: Error) => {
    const locks = await pageG.evaluate(async () => { const q = await navigator.locks.query(); return { held: q.held, pending: q.pending }; });
    throw new Error(`${e.message}\nUNANSWERED ${JSON.stringify([...unanswered].map((q) => new URL(q.url()).pathname))} LOCKS ${JSON.stringify(locks)}`);
  });
  await cameraPlays('waiting, with the camera chosen on the first screen');
  guestId = await pageG.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.endsWith('-auth-token'));
    return k ? (JSON.parse(localStorage.getItem(k)!) as { user: { id: string } }).user.id : '';
  });
  expect(guestId).not.toBe('');
  await expect(pageG.getByTestId('guest-refused')).toHaveCount(0);
  await shot(pageG, '3-waiting');
  console.log('TRAFFIC door to waiting', JSON.stringify(traffic));
  console.log('REFUSED-DOOR', JSON.stringify([...new Set(refusedCalls)]));
});

test('the host sees "guest" within 5 seconds and admits them; the guest is in the call', async () => {
  pageH = await open(`/chats/c/${conv}`, host);
  await pageH.getByTestId('chat-call-control').click({ timeout: 30_000 });
  await expect(pageH.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  // A fresh knock with the host's tab in front: cancel, ask again, time it.
  await pageG.getByRole('button', { name: 'Cancel' }).click();
  await expect(pageG.getByRole('button', { name: 'Ask to join' })).toBeVisible({ timeout: 15_000 });
  await expect(pageH.getByTestId('meeting-waiting-chip')).toBeHidden({ timeout: 20_000 });
  await pageH.bringToFront();
  await pageG.getByRole('button', { name: 'Ask to join' }).click();
  await expect(pageG.getByText('Please wait until a meeting host brings you into the call')).toBeVisible({ timeout: 15_000 });
  await expect(pageH.getByTestId('meeting-waiting-popup')).toContainText('guest', { timeout: 5_000 });
  await expect(pageH.getByTestId('meeting-waiting-chip')).toHaveAttribute('aria-label', '1 guest waiting', { timeout: 5_000 });
  await shot(pageH, '4-host-popup', [[1280, 800]]);
  await pageH.getByTestId('meeting-waiting-popup').getByRole('button', { name: 'View' }).click();
  const row = pageH.getByTestId('call-waiting-row');
  await expect(row).toContainText('Gina Guest');
  await expect(row.getByTestId('guest-label')).toHaveText('guest');
  await shot(pageH, '5-host-people');
  await row.getByRole('button', { name: 'Admit', exact: true }).click();
  // Changed (founder, 2026-12-15, D11): the call screen is the whole product for a guest. They stay on the link, never on the chat's page.
  await expect(pageG.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await expect(pageG).toHaveURL(new RegExp(`/m/${code}$`));
  await expect(pageH.getByTestId('call-people-row').filter({ hasText: 'Gina Guest' }).getByTestId('guest-label')).toBeVisible({ timeout: 30_000 });
  await shot(pageG, '6-guest-in-call');
  await pageG.setViewportSize({ width: 320, height: 700 });
  for (const id of ['chat-call-mute', 'chat-call-leave']) {
    const box = await pageG.getByTestId(id).boundingBox();
    expect(box!.x, `${id} left edge`).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, `${id} right edge`).toBeLessThanOrEqual(320);
  }
  await pageG.setViewportSize({ width: 1280, height: 800 });
  const { data } = await supabaseAdmin.from('profiles').select('email').eq('id', guestId).single();
  expect((data as { email: string | null }).email).toBeNull();
});

test('the guest has no way out of the call but Leave, and the chat and Clarify are in the call', async () => {
  await ok(supabaseAdmin.from('chat_messages').insert({ conversation_id: conv, author_id: host.user.id, body: 'Hello from the host', kind: 'message' }).select('id'), 'host message');
  for (const [width, height, panelId] of [[1280, 800, 'call-chat-panel'], [375, 812, 'call-mobile-drawer']] as const) {
    await pageG.setViewportSize({ width, height });
    await expect.poll(() => pageG.evaluate(() => window.innerWidth)).toBe(width);
    await expect(pageG.getByTestId('call-minimise')).toHaveCount(0);
    await pageG.keyboard.press('Escape');
    await expect(pageG.getByTestId('call-screen')).toBeVisible();
    const panel = pageG.getByTestId(panelId);
    if ((await panel.count()) === 0) await pageG.getByTestId('call-chat').click();
    await expect(panel, `${width}: the meeting chat opens in the call`).toBeVisible({ timeout: 15_000 });
    await expect(panel.getByText('Hello from the host')).toBeVisible({ timeout: 30_000 });
    await panel.getByRole('textbox').fill(`Guest at ${width}`);
    await pageG.keyboard.press('Enter');
    await expect(panel.getByText(`Guest at ${width}`)).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => {
      const { data } = await supabaseAdmin.from('chat_messages').select('id').eq('conversation_id', conv).eq('author_id', guestId).eq('body', `Guest at ${width}`);
      return data?.length ?? 0;
    }, { message: `${width}: the guest's message is stored`, timeout: 15_000 }).toBe(1);
    await expect(pageG).toHaveURL(new RegExp(`/m/${code}`));
    await shot(pageG, `6b-chat-${width}`, [[width, height]]);
    await pageG.setViewportSize({ width, height });
    // Changed (P1857, D12): on a phone the open chat covers the Chat button, so its own × closes it.
    await pageG.getByTestId(width < 1024 ? 'call-chat-close' : 'call-chat').click();
    await expect(panel).toHaveCount(0);
  }
  await pageG.setViewportSize({ width: 1280, height: 800 });

  // Clarify: the guest turns transcription on, one spoken line is written to the room (fake audio has no words), and the press opens the Mirror here.
  await pageG.getByTestId('call-transcribe').click();
  await confirmStart(pageG); // P1857 D128
  await expect(pageG.getByTestId('call-clarify')).toBeVisible({ timeout: 60_000 });
  const room = await ok<{ id: string }>(supabaseAdmin.from('transcribe_rooms').select('id').eq('conversation_id', conv).is('ended_at', null).single(), 'room');
  const seat = await ok<{ id: string }>(supabaseAdmin.from('transcribe_room_members').select('id').eq('room_id', room.id).eq('profile_id', guestId).single(), 'seat');
  await ok(supabaseAdmin.from('transcribe_messages').insert({ room_id: room.id, member_id: seat.id, text: 'I think we should hire before we cut the budget', spoken_at: new Date().toISOString() }).select('id'), 'line');
  for (const [width, height] of [[1280, 800], [375, 812]] as const) {
    await pageG.setViewportSize({ width, height });
    // Changed (P1857, D12): on a phone the Mirror opened just before covers Clarify, so it is closed first.
    if (width < 1024) await pageG.getByTestId('call-chat-close').click();
    await pageG.getByTestId('call-clarify').click();
    await expect(pageG.getByTestId('thread-panel').first(), `${width}: Clarify opens the Mirror`).toBeVisible({ timeout: 30_000 });
    await expect(pageG.getByTestId('call-screen'), `${width}: the call stays`).toBeVisible();
    await expect(pageG).toHaveURL(new RegExp(`/m/${code}`));
    await shot(pageG, `6c-clarify-${width}`, [[width, height]]);
  }
  await pageG.setViewportSize({ width: 1280, height: 800 });
});

// Founder, 2026-12-15: like Google Meet, the people left stay in the call when the host leaves.
test('the host leaves and the guest\'s call goes on', async () => {
  await pageH.getByTestId('chat-call-leave').click();
  await expect(pageH.getByText('You left the meeting')).toBeVisible({ timeout: 20_000 });
  // Longer than the 60 s sweep tick, so a rule that ended the call on the host leaving would have run.
  const before = { ...traffic };
  await pageG.waitForTimeout(90_000);
  console.log('TRAFFIC 90 s in the call', JSON.stringify({ requests: traffic.requests - before.requests, bytes: traffic.bytes - before.bytes }));
  await expect(pageG.getByTestId('call-screen')).toBeVisible();
  await expect(pageG.getByTestId('chat-call-leave')).toBeVisible();
  const { data, error } = await supabaseAdmin.from('chat_calls').select('ended_at').eq('conversation_id', conv);
  expect(error).toBeNull();
  expect(data).toEqual([{ ended_at: null }]);
  await shot(pageG, '6d-host-gone');
});

// Changed (founder, 2026-12-15): for a guest the call is the meeting. Leaving it leaves the meeting chat too.
test('leaving the call ends the meeting for the guest: sign-up offered, no chat behind it', async () => {
  // With the Mirror open in the call: that press used to take the sign-up away with the panel. Changed (P1857, D12): on a
  // phone the open Mirror covers Leave, so the press is a desktop's and the rest is on a phone.
  await expect(pageG.getByTestId('thread-panel').first()).toBeVisible();
  await pageG.getByTestId('chat-call-leave').click();
  await pageG.setViewportSize({ width: 375, height: 812 });
  await expect(pageG.getByText('You left the meeting')).toBeVisible({ timeout: 15_000 });
  await expect(pageG.getByText('Host your own meetings')).toBeVisible();
  await expect(pageG.getByRole('button', { name: 'Rejoin' })).toBeVisible();
  await expect(pageG.getByTestId('call-left-back')).toHaveCount(0);
  await expect(pageG.getByTestId('call-minimise')).toHaveCount(0);
  await expect(pageG.getByText('It will appear in the chat')).toHaveCount(0);
  await shot(pageG, '7-left');
  await keepsMargin(pageG, 'held-sign-up');
  await expect(pageG.getByText('You left the meeting'), 'the after-call screen stays').toBeVisible();
  await expect.poll(seat, { timeout: 20_000 }).toBe('left');

  // Rejoin asks the host again, and being let in puts them in the call without another press (review: Codex 2, Opus 1).
  // The recording's last part is saved after Leave. Its refused record opened "Sign up to continue" over this screen by itself.
  await pageG.waitForTimeout(5_000);
  await expect(pageG.getByTestId('guest-refused'), 'no pop-up without a press').toHaveCount(0);
  await pageG.getByTestId('call-rejoin').click({ timeout: 10_000 });
  await expect(pageG.getByRole('button', { name: 'Ask to join' })).toBeVisible({ timeout: 15_000 });
  await pageH.goto(`/chats/c/${conv}`); // the call ended when its last person left: the host starts it again
  await pageH.getByTestId('chat-call-control').click({ timeout: 30_000 });
  await expect(pageH.getByTestId('chat-call-leave')).toBeVisible({ timeout: 45_000 });
  await askAndLetIn();
  await expect(pageG.getByTestId('chat-call-leave'), 'let in again: in the call, no second Rejoin').toBeVisible({ timeout: 45_000 });
  expect(await seat()).toBe('in');

  // A reload never opens the microphone by itself: the page offers Rejoin (review: Opus 3).
  await pageG.reload();
  await expect(pageG.getByTestId('meeting-link-member').getByRole('button', { name: 'Rejoin' })).toBeVisible({ timeout: 30_000 });
  await expect(pageG.getByTestId('call-screen')).toHaveCount(0);
  await shot(pageG, '7b-reloaded');
  await pageG.getByTestId('meeting-link-member').getByRole('button', { name: 'Rejoin' }).click();
  await expect(pageG.getByTestId('chat-call-leave')).toBeVisible({ timeout: 45_000 });
  await pageG.getByTestId('chat-call-leave').click();
  await expect(pageG.getByText('You left the meeting')).toBeVisible({ timeout: 15_000 });
  await expect.poll(seat, { timeout: 20_000 }).toBe('left');
  await pageG.goto(`/chats/c/${conv}`);
  await expect(pageG.getByRole('heading', { name: 'Sign up to continue' })).toBeVisible({ timeout: 30_000 });
  await expect(pageG.getByTestId('held-back-to-meeting')).toHaveAttribute('href', `/m/${code}`);
  await shot(pageG, '8-chat-after');
});

test('outside the meeting a guest sees "Sign up to continue"', async () => {
  for (const path of ['/feed', '/chats', '/me', '/events']) {
    await pageG.goto(path);
    await expect(pageG.getByRole('heading', { name: 'Sign up to continue' }), path).toBeVisible({ timeout: 30_000 });
  }
  await shot(pageG, '9-sign-up');
  await pageG.getByTestId('held-sign-up').click();
  await expect(pageG.getByTestId('held-sign-up-google')).toBeVisible();
  await shot(pageG, '10-sign-up-options');
  test.info().annotations.push({ type: 'refused', description: JSON.stringify([...new Set(refusedCalls)]) });
  console.log('TRAFFIC whole visit', JSON.stringify(traffic));
  console.log('REFUSED', JSON.stringify([...new Set(refusedCalls)]), 'ERRORS', JSON.stringify(pageErrors));
  expect(pageErrors).toEqual([]);
});

test('a signed-in person opening the link never sees the door', async () => {
  const p = await open(`/m/${code}`, member);
  await expect(p.getByRole('button', { name: 'Ask to join' })).toBeVisible({ timeout: 30_000 });
  await expect(p.getByRole('button', { name: 'Join as guest' })).toHaveCount(0);
  await expect(p.getByPlaceholder('Enter your name')).toHaveCount(0);
});

// Last: it ends the guest's session. A tap that leads outside says "Sign up to continue" over the call, and the call goes on.
test('in the call, a link that leads outside offers the sign-up; a call that ends by itself offers it too; Sign in is one press from any page', async () => {
  const outside = `${new URL(pageG.url()).origin}/p/ana`;
  await ok(supabaseAdmin.from('chat_messages').insert({ conversation_id: conv, author_id: host.user.id, body: `See ${outside}`, kind: 'message' }).select('id'), 'link message');
  await pageG.goto(`/m/${code}`);
  await expect(pageG.getByRole('button', { name: 'Ask to join' })).toBeVisible({ timeout: 30_000 });
  await askAndLetIn();
  await expect(pageG.getByTestId('chat-call-leave')).toBeVisible({ timeout: 45_000 });
  const panel = pageG.getByTestId('call-chat-panel');
  if ((await panel.count()) === 0) await pageG.getByTestId('call-chat').click();
  await panel.getByRole('link', { name: outside }).click({ timeout: 30_000 });
  const popup = pageG.getByTestId('guest-refused');
  await expect(popup).toBeVisible({ timeout: 10_000 });
  await expect(pageG).toHaveURL(new RegExp(`/m/${code}$`));
  await expect(pageG.getByTestId('call-screen')).toBeVisible();
  await shot(pageG, '11-outside-in-call');
  await pageG.keyboard.press('Escape'); // closes the pop-up only
  await expect(popup).toHaveCount(0);
  await expect(pageG.getByTestId('chat-call-leave')).toBeVisible();

  // The server ends the call at its time limit, counted from the start (so the start moves back): the same offer (founder, 2026-12-15).
  const started = new Date(Date.now() - 4 * 3600_000).toISOString();
  await ok(supabaseAdmin.from('chat_calls').update({ started_at: started, ends_at: new Date(Date.now() - 1000).toISOString() }).eq('conversation_id', conv).is('ended_at', null).select('id'), 'time limit passed');
  await expect(pageG.getByTestId('call-screen-ok')).toBeVisible({ timeout: 120_000 });
  await expect(pageG.getByText('Host your own meetings')).toBeVisible();
  // The call's end also ends the guest's seat; they still read why it ended, and are not told that somebody removed them.
  await expect(pageG.getByText(/^The call ended: it reached/)).toBeVisible({ timeout: 10_000 });
  await expect(pageG.getByText('You were removed from the call.')).toHaveCount(0);
  await expect(pageG.getByTestId('call-screen').getByRole('heading', { name: 'Gina & Hana', exact: true }), 'the meeting keeps its name').toBeVisible();
  await shot(pageG, '13-ended');
  await keepsMargin(pageG, 'held-sign-up');
  await pageG.getByTestId('call-screen-ok').click();
  await expect(pageG.getByTestId('call-screen')).toHaveCount(0);

  // A browser left signed in as a guest, on any page: Sign in is one press, and goes to the page they opened.
  await pageG.goto('/feed');
  await pageG.getByTestId('held-sign-in').click({ timeout: 30_000 });
  await expect(pageG).toHaveURL(/\/login\?redirect=%2Ffeed$/, { timeout: 15_000 });
  await expect(pageG.getByTestId('call-screen')).toHaveCount(0);
  await expect(pageG.getByTestId('guest-refused')).toHaveCount(0);
  await shot(pageG, '12-sign-in');
});

test('a leftover guest on the home page: kept while another tab waits, then the normal site', async () => {
  const p = await open(`/m/${code}`);
  await p.getByRole('button', { name: 'Join as guest' }).click();
  await p.getByPlaceholder('Enter your name').fill('Lena Leftover');
  await p.getByRole('button', { name: 'Ask to join' }).click();
  await expect(p.getByText('Please wait until a meeting host brings you into the call')).toBeVisible({ timeout: 30_000 });
  const token = () => p.evaluate(() => Object.keys(localStorage).filter((k) => k.endsWith('-auth-token')));
  expect(await token()).toHaveLength(1);
  leftoverId = await p.evaluate(() => (JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith('-auth-token'))!)!) as { user: { id: string } }).user.id);

  // Another tab of the same browser, which remembers a meeting that is gone: the waiting tab's use of the login is what keeps it.
  const home = await p.context().newPage();
  await home.addInitScript(() => localStorage.setItem('cp-guest-meeting-code', 'Z'.repeat(22)));
  await home.goto('/');
  await expect(home.getByRole('heading', { name: 'Sign up to continue' })).toBeVisible({ timeout: 30_000 });
  expect(await token()).toHaveLength(1);

  // Not waiting any more, but still on the meeting's page: kept as well.
  await p.bringToFront();
  await p.getByRole('button', { name: 'Cancel' }).click();
  await expect(p.getByRole('button', { name: 'Ask to join' })).toBeVisible({ timeout: 15_000 });
  await home.bringToFront();
  await home.reload();
  await expect(home.getByRole('heading', { name: 'Sign up to continue' })).toBeVisible({ timeout: 30_000 });
  expect(await token()).toHaveLength(1);

  await p.close();
  await home.reload();
  await expect.poll(() => home.evaluate(() => Object.keys(localStorage).filter((k) => k.endsWith('-auth-token')).length), { timeout: 30_000 }).toBe(0);
  await expect(home.getByRole('heading', { name: 'Sign up to continue' })).toHaveCount(0);
  await expect(home.getByRole('navigation').first()).toBeVisible();
  await shot(home, '14-home');
});
