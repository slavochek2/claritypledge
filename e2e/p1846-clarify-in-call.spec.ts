/**
 * @file p1846-clarify-in-call.spec.ts
 * @description P1846: every Clarify press in a call shows the Mirror. Two signed-in people in a real call on TEST (Chromium's fake camera and
 * microphone), at 375, 750 and 1280 px, in a one-to-one call and in a call started by New meeting: first press, close, return to the call, press
 * again, and a press while the draft is still being made. The presses, the server's answers and the drafts are real; only the start of a run is
 * held back for the last step, so the draft is certainly still being made. The spoken line is written to the room (fake audio has no words).
 *
 * Opt-in (about 20 call-engine participant-minutes and some 18 short model runs):
 *   P1846_LIVE=1 npx playwright test --project=chromium e2e/p1846-clarify-in-call.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import fs from 'node:fs';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { supabaseAdmin as admin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { RUN, ok, purgeChatFor, signIn } from './helpers/test-chat';
import { confirmStart } from './helpers/confirm-start';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const SHOTS = 'test-results/p1846-shots';
const SIZES = [[375, 700], [750, 900], [1280, 800]] as const;
const DESKTOP = 1024;

test.use({
  trace: 'off', video: 'off', screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 420_000 });
test.skip(process.env.P1846_LIVE !== '1', 'opt-in: spends real call-engine participant-minutes (P1846_LIVE=1)');

let org: TestOrganization | undefined;
const users: TestUser[] = [];
const convs: string[] = [];
const contexts: BrowserContext[] = [];

const screen = (p: Page) => p.getByTestId('call-screen');
/** On a wide window the page behind the call has the same thread open, so only the one in the call's own panel counts. */
// Changed (P1857, D12): on a phone the Mirror opens over the call too, where it used to leave the call for the chat's page.
const mirror = (p: Page) => p.getByTestId('call-mirror-frame').getByTestId('thread-panel');
const clarify = (p: Page) => p.getByTestId('call-clarify');
const clarifyRoot = (p: Page) => new URL(p.url()).searchParams.get('clarify');

async function person(name: string): Promise<TestUser> {
  const u = await createTestUser({ name: `${name} ${RUN}` });
  users.push(u);
  await createTestMembership(org!.id, u.user.id);
  const { error } = await admin.from('chat_call_allow').insert({ user_id: u.user.id });
  if (error) throw new Error(`allow: ${error.message}`);
  return u;
}

async function openAs(browser: Browser, user: TestUser, path: string, [width, height]: readonly [number, number]): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height } });
  contexts.push(context);
  const page = await context.newPage();
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

/** Transcription on from the call itself, then one spoken line, so Clarify has something to read. */
async function startTranscribing(page: Page, conv: string, user: TestUser) {
  // P1857 (D17): on a phone, Transcription is in More.
  if (page.viewportSize()!.width < DESKTOP) {
    await page.getByTestId('call-more').click();
    await page.getByTestId('more-transcription').click();
  } else await page.getByTestId('call-transcribe').click();
  await confirmStart(page); // P1857 D128: More and Clarify both ask first
  // P1857 (D16): a phone always shows Clarify, so the transcription label, not the button, says it has started.
  await expect(page.getByTestId('call-activity').getByText('Transcribing').first()).toBeAttached({ timeout: 60_000 });
  await expect(clarify(page)).toBeVisible({ timeout: 60_000 });
  const room = await admin.from('transcribe_rooms').select('id').eq('conversation_id', conv).is('ended_at', null).single();
  if (room.error) throw new Error(`room: ${room.error.message}`);
  const seat = await admin.from('transcribe_room_members').select('id').eq('room_id', room.data.id).eq('profile_id', user.user.id).single();
  if (seat.error) throw new Error(`seat: ${seat.error.message}`);
  for (const text of ['I think we should hire before we cut the budget', 'cutting the budget first would hurt the team']) {
    const line = await admin.from('transcribe_messages').insert({ room_id: room.data.id, member_id: seat.data.id, text, spoken_at: new Date().toISOString() });
    if (line.error) throw new Error(`line: ${line.error.message}`);
  }
}

/** Presses Clarify in the call screen and returns what the server answered. */
async function press(page: Page): Promise<string> {
  await expect(screen(page)).toBeVisible();
  const answered = page.waitForResponse((r) => r.url().includes('/rpc/clarify_start_recording') && r.request().method() === 'POST', { timeout: 30_000 });
  await clarify(page).click();
  return ((await (await answered).json()) as { status: string }).status;
}

/** The Mirror is what the person sees: beside the call on a wide window, over it on a narrow one (P1857, D12). The call stays up. */
async function expectMirror(page: Page, label: string, drafting = false) {
  await expect(mirror(page), label).toBeVisible({ timeout: 15_000 });
  // not only the panel: the pressed recording is in it, and while a draft is being made the thread says so
  await expect(mirror(page).getByText(/^Recording · up to/), `${label}: the recording shows`).toBeVisible({ timeout: 30_000 });
  if (drafting) await expect(mirror(page).getByText('Drafting…').first(), `${label}: the draft being made shows`).toBeVisible({ timeout: 15_000 });
  await expect(screen(page), `${label}: the call stays up`).toBeVisible();
  await expect(page.getByText('A draft is already being made')).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/${label.replace(/\W+/g, '-')}.png` });
}

async function closePhoneChat(page: Page) {
  await page.getByTestId('call-chat-close').click();
  await expect(page.getByTestId('call-mobile-drawer')).toHaveCount(0);
  await expect.poll(() => clarifyRoot(page)).toBeNull();
}

async function returnToCall(page: Page) {
  if ((await screen(page).count()) === 0) await page.getByTestId('call-bar-return').click({ timeout: 15_000 });
  await expect(screen(page)).toBeVisible({ timeout: 15_000 });
}

const noDraftRunning = (user: TestUser) => expect.poll(async () => {
  const { data, error } = await admin.from('clarify_drafts').select('id').eq('owner_id', user.user.id).in('state', ['queued', 'running']);
  if (error) throw new Error(error.message);
  return data.length;
}, { timeout: 120_000, message: 'the draft finishes' }).toBe(0);

/** The founder's list: first press, return, press again, close, return, press, and a press while the draft is being made. */
async function walk(page: Page, user: TestUser, width: number, name: string) {
  await page.evaluate((w) => { if (window.innerWidth !== w) throw new Error(`width is ${window.innerWidth}`); }, width);
  expect(await press(page)).toBe('started');
  await expectMirror(page, `${name} ${width} 1 first press`);
  const root = clarifyRoot(page);
  expect(root).toBeTruthy();
  await noDraftRunning(user);

  // back to the call: on a wide window with the Mirror still in the address; on a phone the open Mirror covers the
  // button, so it is closed first, and that takes it out of the address.
  if (width >= DESKTOP) {
    await page.getByTestId('call-minimise').click();
    await returnToCall(page);
    expect(clarifyRoot(page)).toBe(root);
  } else await closePhoneChat(page);
  expect(await press(page)).toBe('started');
  await expectMirror(page, `${name} ${width} 2 pressed again`);
  await noDraftRunning(user);

  // the Mirror closed by hand, then back to the call
  if (width < DESKTOP) await closePhoneChat(page);   // on a phone the sheet's own × is the way out (P1857, D12)
  // Changed (P1857, D57): in the call the thread has no header of its own; Back leads to the list. Round 7, D96: the arrow
  // stands left of the tabs in the panel's header (under them only when that row is too narrow), so it is found in the panel.
  else await page.getByTestId('call-chat-panel').getByTestId('thread-back').click({ timeout: 15_000 });
  await expect.poll(() => clarifyRoot(page)).toBeNull();
  await returnToCall(page);
  let release: () => void = () => {};
  const held = new Promise<void>((go) => { release = go; });
  await page.route('**/functions/v1/clarify-draft', async (route) => {
    if ((route.request().postData() ?? '').includes('draft_id')) await held;
    await route.continue();
  });
  expect(await press(page)).toBe('started');
  await expectMirror(page, `${name} ${width} 3 after closing`, true);

  // the draft is still being made: the press opens it
  if (width < DESKTOP) await closePhoneChat(page);
  await returnToCall(page);
  expect(await press(page)).toBe('busy');
  await expectMirror(page, `${name} ${width} 4 during a draft`, true);
  expect(clarifyRoot(page)).toBe(root);
  release();
  await noDraftRunning(user);
  await page.unroute('**/functions/v1/clarify-draft');
}

const leave = async (...pages: Page[]) => { for (const p of pages) await p.context().close(); };

test.beforeAll(async () => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1846: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  org = await createTestOrganization({ name: `P1846 org ${RUN}` });
  fs.mkdirSync(SHOTS, { recursive: true });
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  const failures: string[] = [];
  const step = async (name: string, run: () => PromiseLike<unknown>) => {
    try {
      const r = (await run()) as { error?: { message: string } | null } | undefined;
      if (r?.error) failures.push(`${name}: ${r.error.message}`);
    } catch (e) { failures.push(`${name}: ${(e as Error).message}`); }
  };
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = users.map((u) => u.user.id);
  for (const conv of convs) {
    await step('end calls', () => admin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null));
    await step('calls', () => admin.from('chat_calls').delete().eq('conversation_id', conv));
    await step('rooms', () => admin.from('transcribe_rooms').delete().eq('conversation_id', conv));
  }
  if (ids.length) {
    await step('allow', () => admin.from('chat_call_allow').delete().in('user_id', ids));
    await step('spend', () => admin.from('mirror_ai_spend').delete().in('owner_id', ids));
    await step('drafts', () => admin.from('clarify_drafts').delete().in('owner_id', ids));
    await step('sessions', () => admin.from('clarity_sessions').delete().in('creator_profile_id', ids));
  }
  await step('chats', () => purgeChatFor(ids, convs));
  if (org) {
    const id = org.id;
    await step('org chat', () => admin.from('chat_conversations').delete().eq('org_id', id));
    await step('org', () => admin.from('organization').delete().eq('id', id));
  }
  await step('users', () => deleteTestUsers(ids));
  if (failures.length) throw new Error(`p1846 cleanup failed: ${failures.join('; ')}`);
});

for (const size of SIZES) {
  const [width] = size;

  test(`one-to-one call at ${width} px: every Clarify press shows the Mirror`, async ({ browser }) => {
    const a = await person('Alma');
    const b = await person('Boris');
    const dm = await ok<string | { id?: string; conversation_id?: string }>((await signIn(a)).client.rpc('start_dm', { p_other: b.user.id }), 'start_dm');
    const conv = (typeof dm === 'string' ? dm : dm.id ?? dm.conversation_id) as string;
    convs.push(conv);
    await ok(admin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv), 'calls on');
    const pageB = await openAs(browser, b, '/chats', [1280, 800]);
    const pageA = await openAs(browser, a, `/chats/c/${conv}`, size);
    await pageA.getByTestId('chat-call-video').click({ timeout: 45_000 });
    await pageB.getByTestId('incoming-accept').click({ timeout: 60_000 });
    for (const p of [pageA, pageB]) await expect(screen(p)).toHaveAttribute('data-mode', 'direct', { timeout: 60_000 });
    await startTranscribing(pageA, conv, a);
    await walk(pageA, a, width, 'direct');
    await leave(pageA, pageB);
  });

  test(`New meeting at ${width} px: every Clarify press shows the Mirror`, async ({ browser }) => {
    const a = await person('Mina');
    const b = await person('Nils');
    const pageA = await openAs(browser, a, '/chats', size);
    await pageA.getByRole('button', { name: 'Meeting', exact: true }).click({ timeout: 45_000 });
    await pageA.getByRole('button', { name: 'Start an instant meeting' }).click();
    await expect(screen(pageA)).toBeVisible({ timeout: 45_000 });
    await expect(pageA).toHaveURL(/\/chats\/c\/[0-9a-f-]{36}/, { timeout: 15_000 });
    const conv = new URL(pageA.url()).pathname.split('/').pop()!;
    convs.push(conv);
    await ok(admin.from('chat_circle_members').insert({ conversation_id: conv, profile_id: b.user.id, way: 'host' }), 'member');
    const pageB = await openAs(browser, b, `/chats/c/${conv}`, [1280, 800]);
    await pageB.getByTestId('chat-call-control').click({ timeout: 45_000 });
    for (const p of [pageA, pageB]) await expect(screen(p)).toHaveAttribute('data-mode', 'group', { timeout: 60_000 });
    await pageA.getByTestId('chat-call-camera').click();
    await startTranscribing(pageA, conv, a);
    await walk(pageA, a, width, 'meeting');
    await leave(pageA, pageB);
  });
}
