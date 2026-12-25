/**
 * @file p1847-hidden-window-call.spec.ts
 * @description P1847: a one-on-one call connects promptly after the answer whether or not a window is showing. Two people
 * on TEST, against the real call engine, each in a Chromium window that is really hidden (minimised, or another tab in
 * front; e2e/helpers/cdp-window.ts), not a page told that it is.
 * Also here: cancel, decline, no answer, leaving and a sign-out during a ring, each with nobody joining who should not.
 * Promptly: both people hold a call pass within PROMPT_MS of the server's `answered_at`, and both screens show the call.
 * Fake devices are the microphones. It spends real engine participant-minutes (about 3 per run).
 *
 * Run: E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1847-hidden-window-call.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { test, expect, chromium } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { RUN, signIn, sleep } from './helpers/test-chat';
import { CdpBrowser, type CdpWindow } from './helpers/cdp-window';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const PROMPT_MS = 5000;
const MODE = `document.querySelector('[data-testid="call-screen"]')?.getAttribute('data-mode')`;
const TWO_TILES = `document.querySelectorAll('[data-testid="call-tile"]').length >= 2`;

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
// Independent tests: one failing must not hide the others.
test.describe.configure({ mode: 'default', retries: 0, timeout: 120_000 });

let A: TestUser;
let B: TestUser;
let org: TestOrganization | undefined;
let conv = '';
let browser: CdpBrowser;
let winA: CdpWindow;
let winB: CdpWindow;

async function openAs(user: TestUser, base: string): Promise<CdpWindow> {
  const { client } = await signIn(user);
  const { data } = await client.auth.getSession();
  const key = `sb-${SUPABASE_URL.split('//')[1].split('.')[0]}-auth-token`;
  return browser.openWindow(`${base}/chats/c/${conv}`, { [key]: JSON.stringify(data.session) });
}

test.beforeAll(async ({ baseURL }) => {
  test.setTimeout(180_000);
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1847: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  A = await createTestUser({ name: `HiddenA ${RUN}` });
  B = await createTestUser({ name: `HiddenB ${RUN}` });
  org = await createTestOrganization({ name: `Hidden org ${RUN}` });
  await createTestMembership(org.id, A.user.id);
  await createTestMembership(org.id, B.user.id);
  const sa = await signIn(A);
  const { data, error } = await sa.client.rpc('start_dm', { p_other: B.user.id });
  if (error || !data) throw new Error(`start_dm: ${error?.message}`);
  const row = data as string | { id?: string; conversation_id?: string };
  conv = (typeof row === 'string' ? row : row.id ?? row.conversation_id) as string;
  const on = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  if (on.error) throw new Error(`switch on: ${on.error.message}`);
  const allow = await supabaseAdmin.from('chat_call_allow').insert([{ user_id: A.user.id }, { user_id: B.user.id }]);
  if (allow.error) throw new Error(`allow: ${allow.error.message}`);
  browser = await CdpBrowser.launch(chromium.executablePath());
  winA = await openAs(A, baseURL!);
  winB = await openAs(B, baseURL!);
  for (const w of [winA, winB]) await w.until('the Call button', `!!document.querySelector('[data-testid="chat-call-control"]')`, 60_000);
});

test.afterEach(async () => {
  // Whatever the test left: both windows showing, the call ended, so the next test starts from an idle chat.
  for (const w of [winA, winB]) await w?.restore().catch(() => undefined);
  if (conv) await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'hung_up' }).eq('conversation_id', conv).is('ended_at', null);
  for (const w of [winA, winB]) await w?.until('the call gone', `!document.querySelector('[data-testid="call-screen"]')`, 15_000).catch(() => undefined);
  // The app refuses a person's calls past a number in 5 minutes, placed or accepted (P1805); this file places ten.
  if (conv) await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
});

test.afterAll(async () => {
  const failures: string[] = [];
  await browser?.close().catch((e: Error) => failures.push(`browser: ${e.message}`));
  const step = async (name: string, q: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await q;
    if (error) failures.push(`${name}: ${error.message}`);
  };
  if (conv) {
    await step('calls', supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv));
    await step('dm chat', supabaseAdmin.from('chat_conversations').delete().eq('id', conv));
  }
  const ids = [A, B].filter(Boolean).map((u) => u.user.id);
  if (ids.length) await step('allow list', supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
  if (org) {
    await step('org chat', supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id));
    await step('org', supabaseAdmin.from('organization').delete().eq('id', org.id));
  }
  for (const u of [A, B]) if (u) await deleteTestUser(u.user.id);
  if (failures.length) throw new Error(`p1847 cleanup failed at: ${failures.join('; ')}`);
});

/** Seconds from the answer to each person's pass, or null for a person with none. */
async function passDelays(): Promise<{ caller: number | null; callee: number | null; ended: string | null }> {
  const { data: call } = await supabaseAdmin.from('chat_calls').select('id, started_by, answered_at, end_reason, ended_at')
    .eq('conversation_id', conv).order('started_at', { ascending: false }).limit(1).single();
  const { data: passes } = await supabaseAdmin.from('chat_call_passes').select('user_id, issued_at').eq('call_id', call!.id).order('issued_at');
  const after = (mine: boolean) => {
    const p = passes?.find((x) => (x.user_id === call!.started_by) === mine);
    return p ? (Date.parse(p.issued_at) - Date.parse(call!.answered_at)) / 1000 : null;
  };
  return { caller: after(true), callee: after(false), ended: call!.ended_at ? call!.end_reason : null };
}

async function ringUntilShown(caller: CdpWindow, callee: CdpWindow, button = 'chat-call-control') {
  await caller.click(button);
  await callee.until('the incoming card', `!!document.querySelector('[data-testid="incoming-accept"]')`, 45_000)
    .catch(async (e: Error) => { throw new Error(`${e.message}\nThe caller's page: ${await caller.eval(MODE)} ${await caller.eval(`document.querySelector('[data-testid="call-screen"]')?.innerText`)}`); });
}

async function expectConnected(label: string, caller: CdpWindow, callee: CdpWindow) {
  const start = Date.now();
  while (Date.now() - start < PROMPT_MS) {
    const d = await passDelays();
    if (d.caller !== null && d.callee !== null) break;
    await sleep(200);
  }
  const d = await passDelays();
  console.log(`[p1847] ${label}: pass after the answer: caller ${d.caller ?? 'none'} s, person called ${d.callee ?? 'none'} s${d.ended ? `, call ended: ${d.ended}` : ''}`);
  expect(d.ended, 'the call is still up').toBeNull();
  expect(d.caller, 'the caller got a pass').not.toBeNull();
  expect(d.callee, 'the person called got a pass').not.toBeNull();
  for (const [who, w] of [['caller', caller], ['person called', callee]] as const) {
    const ms = await w.until(`the ${who} sees both people`, TWO_TILES, 15_000);
    console.log(`[p1847] ${label}: ${who} shows both people ${ms} ms later (${await w.eval(MODE)}, ${await w.visibility()})`);
  }
}

/** What the window asked the servers for from `since` on (method and path, no query). */
function requestsSince(w: CdpWindow, label: string, since: number) {
  const seen = w.requests.filter((r) => r.at >= since && /\/(rest|functions|auth|storage)\/v1\//.test(r.path)).map((r) => `${r.method} ${r.path}`);
  console.log(`[p1847] ${label}: requests while hidden: ${seen.join(', ') || 'none'}`);
  return seen;
}

test('both windows showing: A calls B', async () => {
  await ringUntilShown(winA, winB);
  await winB.click('incoming-accept');
  await expectConnected('A to B, both showing', winA, winB);
});

test('both windows showing: B calls A', async () => {
  await ringUntilShown(winB, winA);
  await winA.click('incoming-accept');
  await expectConnected('B to A, both showing', winB, winA);
});

test("A calls B, A's window minimised while it rings", async () => {
  await ringUntilShown(winA, winB);
  await winA.minimise();
  const hiddenAt = Date.now();
  await winB.click('incoming-accept');
  await expectConnected('A to B, caller minimised', winA, winB);
  await sleep(8000); // long enough for a repeating read to show itself
  // Metered-services rule 3: the hidden window asks for the call's own pass (at most 3 tries) and reads nothing else.
  const asked = requestsSince(winA, 'A to B, caller minimised', hiddenAt);
  expect(asked.filter((r) => r !== 'POST /functions/v1/call-pass')).toEqual([]);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.length).toBeLessThanOrEqual(3);
  expect(await winA.visibility()).toBe('hidden');
});

test('B calls A, another tab in front of B while it rings', async () => {
  await ringUntilShown(winB, winA);
  await winB.coverWithTab();
  try {
    await winA.click('incoming-accept');
    await expectConnected('B to A, caller behind another tab', winB, winA);
    expect(await winB.visibility()).toBe('hidden');
  } finally {
    await winB.uncover();
  }
});

test('the person called minimises the moment they accept', async () => {
  await ringUntilShown(winA, winB);
  await winB.click('incoming-accept');
  await winB.minimise();
  await expectConnected('A to B, person called minimised at Accept', winA, winB);
});

// The camera is opened by the join itself, so it opens in the hidden window; permission was given while it rang.
for (const hide of [false, true]) {
  test(`a video call answered while the caller's window is ${hide ? 'minimised' : 'showing'}: the other person sees the caller's video`, async () => {
    await ringUntilShown(winA, winB, 'chat-call-video');
    if (hide) await winA.minimise();
    await winB.click('incoming-accept');
    await expectConnected(`A to B, video, caller ${hide ? 'minimised' : 'showing'}`, winA, winB);
    // By the tile's name: B's own camera is on too.
    const look = `JSON.stringify([...document.querySelectorAll('[data-testid="call-video"]')].map((v) => [v.videoWidth, v.currentTime, v.muted, v.closest('[data-testid="call-tile"]')?.innerText]))`;
    const ms = await winB.until("A's video playing", `[...document.querySelectorAll('[data-testid="call-video"]')].some((v) => v.closest('[data-testid="call-tile"]')?.innerText.includes('HiddenA') && v.videoWidth > 0 && v.currentTime > 0)`, 20_000)
      .catch(async (e: Error) => { throw new Error(`${e.message}\nA: ${await winA.describe()} ${await winA.eval(look)}\nB: ${await winB.eval(look)}`); });
    console.log(`[p1847] video: B sees ${await winB.eval(look)} ${ms} ms later; A is ${await winA.visibility()}: ${await winA.eval(look)}`);
  });
}

const GONE = (id: string) => `!document.querySelector('[data-testid="${id}"]')`;
const OUTCOME = (text: string) => `${MODE} === 'outcome' && document.querySelector('[data-testid="call-screen"]').innerText.includes('${text}')`;
async function lastCall() {
  const { data } = await supabaseAdmin.from('chat_calls').select('id, end_reason, answered_at, ended_at').eq('conversation_id', conv)
    .order('started_at', { ascending: false }).limit(1).single();
  return data!;
}
async function passCount(callId: string) {
  const { count } = await supabaseAdmin.from('chat_call_passes').select('*', { count: 'exact', head: true }).eq('call_id', callId);
  return count;
}
async function expectEnded(reason: string, passes = 0) {
  await expect.poll(async () => (await lastCall()).end_reason, { timeout: 15_000 }).toBe(reason);
  expect(await passCount((await lastCall()).id), 'passes of the call').toBe(passes);
}

test('cancel while it rings: the card goes and nobody joins', async () => {
  await ringUntilShown(winA, winB);
  await winA.click('call-cancel');
  await winB.until('the card gone', GONE('incoming-accept'), 15_000);
  await winA.until('the screen gone', GONE('call-screen'), 15_000);
  await expectEnded('cancelled');
});

test("decline while the caller's window is hidden: the caller is told, and does not join", async () => {
  await ringUntilShown(winB, winA);
  await winB.minimise();
  await winA.click('incoming-decline');
  await winB.until('Call declined', OUTCOME('Call declined'), 15_000);
  await expectEnded('declined');
  await winB.restore();
  await winB.click('call-close');
});

test('no answer: the caller is told, and nobody joins', async () => {
  await ringUntilShown(winB, winA);
  await winB.until('No answer', OUTCOME('No answer'), 60_000);
  await winA.until('the card gone', GONE('incoming-accept'), 15_000);
  await expectEnded('missed');
  await winB.click('call-close');
});

// P1920: the red button ends a one-to-one call for both, so B needs no press of its own.
test('P1920: one presses End call and the call is over for both', async () => {
  await ringUntilShown(winA, winB);
  await winB.click('incoming-accept');
  await expectConnected('A to B, then A ends it', winA, winB);
  await winA.click('chat-call-leave');
  await winB.until('the call screen gone on B', GONE('call-screen'), 20_000);
  await expect.poll(async () => (await lastCall()).ended_at, { timeout: 30_000 }).not.toBeNull();
});

// Last: it signs A's page out.
test('the caller signs out while it rings: the ring is taken back and nobody joins', async () => {
  await ringUntilShown(winA, winB);
  await winA.eval(`import('/src/app/data/sign-out.ts').then((m) => m.signOut({ scope: 'local' })).then(() => true)`);
  await winB.until('the card gone', GONE('incoming-accept'), 10_000); // well before the ring would run out
  await expectEnded('cancelled');
});
