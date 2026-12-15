/**
 * @file p1799-machine-checks.spec.ts
 * @description P1799 machine checks for the spec's open criteria, against TEST, in Chromium with fake camera and mic:
 *   1. start / stop request failing: the dialogs stay open with their failure lines;
 *   2. "Also transcribe" ticked, unticked, stopping one but not the other; the labels' order, shrink and Call activity;
 *   3. a person's fourth device says "Not recorded on this device" and records nothing;
 *   4. a late track: the first combine runs without it (as of 25 h), the call line keeps the earlier downloads during the
 *      re-run, and the download list updates;
 *   5. the "Uploading your recording" card, then the bar, at 320 / 375 / 768 / 1280; closing the tab mid-upload and reopening as the same
 *      user finishes the upload, a different user in that browser uploads nothing;
 *   6. CPU throttling and a 2 Mbit/s uplink (Chrome emulation: weaker evidence than real hardware);
 *   7. a reload mid-recording keeps the device and sends what it had stored; mute and camera off leave silence and the
 *      name card in that person's video and release the camera; an expired recording is gone from the bucket and the chat;
 *   8. uploads go on during and after the call in a window that is really hidden (minimised, not emulated);
 *   9. the upload message shows when the server ends the call, when the call is left from its bar on another page, and after
 *      a reload;
 *  10. the transcript of the same speech holds as many words with a recording running as without one (real transcription).
 * Evidence (screenshots, JSON) goes to test-results/p1799-machine/.
 *
 * Run: E2E_FN_ENV_FILE=... E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1799-machine-checks.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, the call engine is shared, and the tick is a server-wide function.
import { chromium, test, expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { RUN, adminConversation, signIn, sleep } from './helpers/test-chat';
import { CdpBrowser } from './helpers/cdp-window';
import { words, writeSpeechWav } from './helpers/p1688-proof';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const OUT = 'test-results/p1799-machine';
const ONLY = process.env.P1799_ONLY ?? '';

test.use({
  // P1799_TRACE=1 keeps a trace and a failure screenshot for diagnosis (the file's setting overrides --trace).
  trace: process.env.P1799_TRACE === '1' ? 'on' : 'off',
  video: 'off',
  screenshot: process.env.P1799_TRACE === '1' ? 'only-on-failure' : 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'default', retries: 0, timeout: 15 * 60_000 });
test.beforeEach(async () => { await closeAll(); });

let A: TestUser;
let B: TestUser;
let org: TestOrganization | undefined;
let conv = '';
let browserRef: Browser;
const contexts: BrowserContext[] = [];
const evidence: Record<string, unknown> = {};

function note(key: string, value: unknown) {
  evidence[key] = value;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/evidence.json`, JSON.stringify(evidence, null, 2));
  console.log(`[p1799] ${key}: ${JSON.stringify(value)}`);
}
const shot = (p: Page, name: string) => p.screenshot({ path: `${OUT}/${name}.png` });
// Opt-in only: about 45 minutes with real Google Cloud uploads and CPU throttling, so the normal suite skips every check.
// Run with P1799_ONLY=all, or a list such as P1799_ONLY=2,5.
const want = (id: string) => ONLY === 'all' || ONLY.split(',').includes(id);
// Skips the whole file, hooks included, so an opted-out run creates no test users.
test.skip(!ONLY, 'opt-in: set P1799_ONLY');

/** Collects every RTCPeerConnection the page makes, so a test can read the call's own stats. */
const RTC_TRACKER = () => {
  const w = window as unknown as { __pcs: RTCPeerConnection[]; __constraints: unknown[] };
  w.__pcs = [];
  w.__constraints = [];
  const Orig = window.RTCPeerConnection;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Wrapped: any = function (this: unknown, ...args: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pc = new (Orig as any)(...args);
    w.__pcs.push(pc);
    return pc;
  };
  Wrapped.prototype = Orig.prototype;
  Object.setPrototypeOf(Wrapped, Orig);
  (window as unknown as { RTCPeerConnection: unknown }).RTCPeerConnection = Wrapped;
  const apply = MediaStreamTrack.prototype.applyConstraints;
  MediaStreamTrack.prototype.applyConstraints = function (c?: MediaTrackConstraints) {
    w.__constraints.push({ at: Date.now(), kind: this.kind, c: JSON.parse(JSON.stringify(c ?? {})) });
    return apply.call(this, c);
  };
};

async function openAs(user: TestUser, path: string, viewport = { width: 1280, height: 800 }): Promise<Page> {
  const context = await browserRef.newContext({ viewport });
  contexts.push(context);
  await context.addInitScript(RTC_TRACKER);
  const page = await context.newPage();
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

/** The stored session (storage key and value) setTestSession would inject for this user, made in a throwaway browser. */
async function sessionFor(user: TestUser): Promise<{ key: string; value: string }> {
  const ctx = await browserRef.newContext();
  try {
    const p = await ctx.newPage();
    await setTestSession(p, user.email);
    return await p.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k));
      if (!key) throw new Error('no session key');
      return { key, value: localStorage.getItem(key)! };
    });
  } finally {
    await ctx.close();
  }
}
/** Signs this browser in as `user` with no init script (their run order is not defined, so two of them in one browser
 *  cannot say who is signed in): the session is written on a static page of the same origin, where no app code runs,
 *  then the app is opened. Returns the user id the app's stored session names. */
async function openSignedIn(p: Page, user: TestUser, path: string): Promise<string> {
  const { key, value } = await sessionFor(user);
  const res = await p.goto('/robots.txt');
  expect(res?.headers()['content-type'] ?? '', '/robots.txt is the static file, not the app').toContain('text/plain');
  await p.evaluate(([k, v]) => { localStorage.setItem(k, v); }, [key, value] as const);
  await p.goto(path);
  return p.evaluate((k) => (JSON.parse(localStorage.getItem(k) ?? '{}') as { user?: { id?: string } }).user?.id ?? '', key);
}

const screen = (p: Page) => p.getByTestId('call-screen');
/** True when nothing is drawn over the element (its centre and corners are its own). */
async function onTop(p: Page, testId: string): Promise<boolean> {
  return p.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return false;
    // The centre and four corners, inset 4 px: a partial cover fails too.
    const pts = [[r.x + r.width / 2, r.y + r.height / 2], [r.x + 4, r.y + 4], [r.right - 4, r.y + 4], [r.x + 4, r.bottom - 4], [r.right - 4, r.bottom - 4]];
    return pts.every(([x, y]) => { const hit = document.elementFromPoint(x, y); return !!hit && el.contains(hit); });
  }, testId);
}
/** Leaves the "You left the call" screen the same tab can show over the chat, as a person would. */
async function backToChatIfShown(p: Page) {
  const back = screen(p).getByRole('button', { name: 'Back to chat' });
  if (await back.waitFor({ timeout: 8_000 }).then(() => true, () => false)) await back.click();
  await expect(screen(p)).toHaveCount(0, { timeout: 15_000 });
}
const pill = (p: Page) => p.getByTestId('call-recording-pill');
const tpill = (p: Page) => p.getByTestId('call-transcribe-pill');

async function joinCall(p: Page) {
  await p.getByTestId('chat-call-control').click();
  await expect(screen(p)).toHaveAttribute('data-mode', 'group', { timeout: 45_000 });
}
async function leaveCall(p: Page) {
  await p.getByTestId('chat-call-leave').click();
  await expect(screen(p)).toHaveAttribute('data-mode', 'left', { timeout: 20_000 });
}
/** Opens the shrunk activity list when needed, then clicks the given control inside the labels. */
async function pressInActivity(p: Page, testId: string) {
  const target = p.getByTestId(testId);
  await expect(async () => {
    if ((await p.getByTestId('call-activity').getAttribute('data-shrunk')) === 'true' && !(await target.isVisible())) {
      await p.getByTestId('call-activity-toggle').click({ timeout: 2_000 });
    }
    await target.click({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

async function openRecordPanel(p: Page, transcribe: boolean) {
  await p.getByTestId('call-more').click();
  await p.getByTestId('call-more-record').click();
  const panel = p.getByTestId('record-panel');
  const box = panel.getByTestId('record-also-transcribe');
  await expect(box).toBeVisible();
  if (((await box.getAttribute('aria-checked')) === 'true') !== transcribe) await box.click();
  await expect(box).toHaveAttribute('aria-checked', String(transcribe));
  await panel.getByTestId('record-panel-start').click();
  await expect(p.getByTestId('record-start-dialog')).toBeVisible();
}
async function startRecording(p: Page, transcribe = false) {
  await openRecordPanel(p, transcribe);
  await p.getByTestId('record-start-confirm').click();
  await expect(p.getByTestId('record-start-dialog')).toHaveCount(0, { timeout: 15_000 });
  await expect(pill(p)).toBeVisible({ timeout: 20_000 });
}
async function stopRecording(p: Page, opts: { alsoStopTranscribing?: boolean } = {}) {
  await pressInActivity(p, 'call-recording-stop');
  const d = p.getByTestId('record-stop-dialog');
  await expect(d).toBeVisible();
  if (opts.alsoStopTranscribing) await d.getByTestId('record-also-stop-transcribing').click();
  await d.getByTestId('record-stop-confirm').click();
  await expect(d).toHaveCount(0, { timeout: 15_000 });
  await expect(pill(p)).toHaveCount(0, { timeout: 20_000 });
}
/** The label says "Stopping…" until the last audio is saved, at most END_CAP_MS (90 s, audio-upload-budget.ts). These checks
 *  block those uploads, so a Stop with a piece queued takes all of it. */
const STOP_SAVED_MS = 100_000;
/** Keeps transcription cheap: slices and their uploads are refused (as p1711 does). */
async function stubTranscriptionUploads(p: Page) {
  await p.route(/\/functions\/v1\/(transcribe-slice|gcs-signed-url)/, (r) => r.fulfill({ status: 503, body: '{}' }));
}

function cronSecret(): string {
  const direct = process.env.CALL_RECORDING_CRON_SECRET;
  if (direct) return direct;
  const file = process.env.E2E_FN_ENV_FILE;
  if (!file) throw new Error('no CALL_RECORDING_CRON_SECRET and no E2E_FN_ENV_FILE');
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*CALL_RECORDING_CRON_SECRET\s*=\s*(.*)\s*$/.exec(line);
    if (m) return (m[1] ?? '').replace(/^['"]|['"]$/g, '');
  }
  throw new Error('no CALL_RECORDING_CRON_SECRET');
}
async function tick(asOf?: Date) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/call-recording`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}`, 'x-cron-secret': cronSecret() },
    body: JSON.stringify(asOf ? { mode: 'tick', as_of: asOf.toISOString() } : { mode: 'tick' }),
  });
  expect(res.status, 'tick accepted').toBe(200);
  return res.json().catch(() => null);
}
interface Rec { id: string; combine_state: string; combine_reruns: number; outputs: Array<Record<string, unknown>> | null; started_at: string }
async function recordings(): Promise<Rec[]> {
  const { data, error } = await supabaseAdmin.from('call_recordings').select('id, combine_state, combine_reruns, outputs, started_at').eq('conversation_id', conv).order('started_at');
  if (error) throw new Error(error.message);
  return (data ?? []) as Rec[];
}
async function devices(recordingId: string) {
  const { data, error } = await supabaseAdmin.from('call_recording_devices').select('user_id, device_id, finished_at, reported_at').eq('recording_id', recordingId);
  if (error) throw new Error(error.message);
  return data ?? [];
}
/** The people whose separate videos the row's Download lists. */
async function separateNames(p: Page, row: Locator): Promise<string[]> {
  await row.getByTestId('call-recording-download').click();
  const names = await p.getByTestId('call-recording-separate').getByRole('menuitem').locator('span.truncate').allTextContents();
  await p.keyboard.press('Escape');
  return names;
}
/** This check's download block: call lines run oldest to newest and this check's call is the newest, so its block is
 *  the last one once the page has finished drawing (the number of blocks unchanged over three reads 2 s apart). */
async function newestDownloads(p: Page) {
  await backToChatIfShown(p);
  const all = p.getByTestId('call-recording-entry').filter({ has: p.getByTestId('call-recording-download') });
  let seen: number[] = [];
  await expect.poll(async () => {
    // Every recording with files shows at least one block, so fewer blocks than that means a line is still loading.
    const withFiles = (await recordings()).filter((r) => (r.outputs ?? []).length > 0).length;
    seen = [...seen, await all.count()].slice(-3);
    return withFiles > 0 && seen.length === 3 && seen[0] >= withFiles && seen.every((n) => n === seen[0]);
  }, { timeout: 60_000, intervals: [2_000] }).toBe(true);
  return all.last();
}
async function endCalls() {
  if (!conv) return;
  await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
}
async function closeAll() {
  while (contexts.length) await contexts.pop()!.close().catch(() => undefined);
  await endCalls();
  await sleep(3_000);
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) throw new Error('not TEST; refusing');
  browserRef = browser;
  A = await createTestUser({ name: `MachA ${RUN}` });
  B = await createTestUser({ name: `MachB ${RUN}` });
  // Recording is Premium by the call's host; either may host here. The rows go with the profiles.
  const { error: exempt } = await supabaseAdmin.from('plan_exempt').insert([{ user_id: A.user.id }, { user_id: B.user.id }]);
  if (exempt) throw new Error(`plan_exempt: ${exempt.message}`);
  org = await createTestOrganization({ name: `Rec machine ${RUN}` });
  await createTestMembership(org.id, A.user.id);
  await createTestMembership(org.id, B.user.id);
  const sa = await signIn(A);
  await sa.client.rpc('get_my_chats');
  conv = await adminConversation('group', { org_id: org.id });
  await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  await supabaseAdmin.from('chat_call_allow').insert([{ user_id: A.user.id }, { user_id: B.user.id }]);
});

test.afterAll(async () => {
  test.setTimeout(120_000);
  await closeAll();
  const ids = [A, B].filter(Boolean).map((u) => u.user.id);
  if (conv) await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
  if (ids.length) await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
  if (org) {
    await supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id);
    await supabaseAdmin.from('organization').delete().eq('id', org.id);
  }
  for (const u of [A, B]) if (u) await deleteTestUser(u.user.id).catch(() => undefined);
});

async function pair(): Promise<[Page, Page]> {
  const a = await openAs(A, `/chats/c/${conv}`);
  const b = await openAs(B, `/chats/c/${conv}`);
  await joinCall(a);
  await joinCall(b);
  await expect(a.getByTestId('call-people')).toContainText('2', { timeout: 30_000 });
  return [a, b];
}

test('1. start and stop requests failing keep their dialogs open with the failure line', async () => {
  test.skip(!want('1'));
  const [a] = await pair();
  await a.route(/\/rest\/v1\/rpc\/call_recording_start/, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"injected"}' }));
  await openRecordPanel(a, false);
  await a.getByTestId('record-start-confirm').click();
  await expect(a.getByTestId('record-start-failed')).toBeVisible({ timeout: 15_000 });
  await expect(a.getByTestId('record-start-dialog')).toBeVisible();
  await shot(a, '1-start-failed');
  note('1.startFailedText', await a.getByTestId('record-start-failed').textContent());
  await a.unroute(/\/rest\/v1\/rpc\/call_recording_start/);
  await a.getByTestId('record-start-confirm').click();
  await expect(a.getByTestId('record-start-dialog')).toHaveCount(0, { timeout: 15_000 });
  await expect(pill(a)).toBeVisible({ timeout: 20_000 });
  await sleep(6_000);

  await a.route(/\/rest\/v1\/rpc\/call_recording_stop/, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"injected"}' }));
  await pressInActivity(a, 'call-recording-stop');
  await a.getByTestId('record-stop-confirm').click();
  await expect(a.getByTestId('record-stop-failed')).toBeVisible({ timeout: 15_000 });
  await expect(a.getByTestId('record-stop-dialog')).toBeVisible();
  await shot(a, '1-stop-failed');
  note('1.stopFailedText', await a.getByTestId('record-stop-failed').textContent());
  await a.unroute(/\/rest\/v1\/rpc\/call_recording_stop/);
  await a.getByTestId('record-stop-confirm').click();
  await expect(a.getByTestId('record-stop-dialog')).toHaveCount(0, { timeout: 15_000 });
  await expect(pill(a)).toHaveCount(0, { timeout: 20_000 });
  await closeAll();
});

test('2. Also transcribe: ticked starts both; stopping transcription keeps recording; stop asks; unticked records only; labels', async () => {
  test.skip(!want('2'));
  const [a, b] = await pair();
  await stubTranscriptionUploads(a);
  await stubTranscriptionUploads(b);

  // Ticked: both start.
  await startRecording(a, true);
  // P1853: the panel closes by itself and focus goes back to ⋮.
  await expect(a.getByTestId('record-panel')).toHaveCount(0);
  await expect(a.getByTestId('call-more')).toBeFocused();
  await expect(tpill(a)).toBeVisible({ timeout: 30_000 });
  note('2.tickedBoth', { recording: await pill(a).isVisible(), transcribing: await tpill(a).isVisible() });

  // Labels: on the right, Recording after Transcribing; shrink to icons after 5 s; the toggle opens Call activity with both Stops.
  // Measured once the 3 s countdown is over: its longer text (who started it) may take a second line beside the open panel.
  await expect(a.getByTestId('call-recording-countdown')).toHaveCount(0, { timeout: 10_000 });
  const tBox = await tpill(a).boundingBox();
  const rBox = await pill(a).boundingBox();
  const vw = a.viewportSize()!.width;
  note('2.labelBoxes', { transcribing: tBox, recording: rBox, viewport: vw });
  expect(tBox && rBox && rBox.x > tBox.x, 'Recording sits after Transcribing').toBeTruthy();
  expect(tBox && rBox && Math.abs(rBox.y - tBox.y) < 4, 'both labels share one line').toBeTruthy();
  // The Record panel closes itself after Start (P1853), so the stage ends at the viewport's edge.
  await expect(a.getByTestId('record-panel')).toHaveCount(0);
  const stageRight = vw;
  note('2.stageRight', stageRight);
  // Founder 2026-12-14: one row in every call, with the people button last, so Recording ends just before it.
  const peopleBox = await a.getByTestId('call-people-column').boundingBox();
  expect(rBox && peopleBox && peopleBox.x - (rBox.x + rBox.width) < 24, 'Recording ends at the people button').toBeTruthy();
  expect(peopleBox && peopleBox.x + peopleBox.width > stageRight - 40, 'the people button ends at the stage right edge').toBeTruthy();
  expect(tBox && tBox.x + tBox.width / 2 > stageRight / 4, 'labels are not on the left').toBeTruthy();
  await shot(a, '2-labels-full');
  await expect(a.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'true', { timeout: 12_000 });
  await expect(a.getByTestId('call-activity-wave')).toBeVisible();
  await expect(a.getByTestId('call-activity-toggle')).toHaveAccessibleName('Transcribing, Recording. Show call activity');
  await shot(a, '2-labels-shrunk');
  // A mouse that reaches the toggle opens the list by hovering; pressing then pins it. Playwright moves and presses in
  // the same instant, so hover first and let the list open before pressing (as a hand does).
  await a.getByTestId('call-activity-toggle').hover();
  await expect(a.getByTestId('call-activity-list')).toBeVisible({ timeout: 5_000 });
  await a.getByTestId('call-activity-toggle').click();
  const list = a.getByTestId('call-activity-list');
  await expect(list).toBeVisible();
  await expect(list.getByTestId('call-transcribe-stop')).toBeVisible();
  await expect(list.getByTestId('call-recording-stop')).toBeVisible();
  // P1853: both rows start with a wave, and the two Stops stand in one column right beside their labels.
  await expect(list.getByTestId('call-recording-pill-wave')).toBeVisible();
  const stopT = await list.getByTestId('call-transcribe-stop').boundingBox();
  const stopR = await list.getByTestId('call-recording-stop').boundingBox();
  note('2.stops', { transcribing: stopT, recording: stopR });
  expect(stopT && stopR && Math.abs(stopT.x - stopR.x) <= 2, 'the two Stops line up').toBeTruthy();
  await shot(a, '2-call-activity-open');
  // Clarify: is it in the bar while transcribing (offered only once a draft is available)?
  const clarify = await a.getByTestId('call-clarify').isVisible().catch(() => false);
  const transcribeInBar = await a.getByTestId('call-transcribe').isVisible().catch(() => false);
  note('2.clarifyInBar', { clarify, transcribeButtonInBar: transcribeInBar });
  await shot(a, '2-bar-while-transcribing');
  await a.keyboard.press('Escape');

  // Stopping transcription leaves the recording running.
  // P1783: Stop asks only when someone else is in the transcript. Wait until B is, so it always asks (B joins on its own
  // a moment after A, and a Stop before that ends it at once).
  // Attached, not visible: B's labels may have shrunk by now.
  await expect(tpill(b)).toBeAttached({ timeout: 30_000 });
  await pressInActivity(a, 'call-transcribe-stop');
  await a.getByTestId('stop-confirm-stop').click({ timeout: 10_000 });
  await expect(tpill(a)).toHaveCount(0, { timeout: STOP_SAVED_MS });
  await sleep(2_000);
  await expect(pill(a)).toBeVisible();
  note('2.stopTranscribeKeepsRecording', true);

  // Transcription on again from the bar, then stopping the recording asks about transcription; ticking stops both.
  await a.getByTestId('call-transcribe').click();
  await expect(tpill(a)).toBeVisible({ timeout: 30_000 });
  await pressInActivity(a, 'call-recording-stop');
  const d = a.getByTestId('record-stop-dialog');
  await expect(d.getByTestId('record-also-stop-transcribing')).toBeVisible();
  await expect(d.getByTestId('record-also-stop-transcribing')).toHaveAttribute('data-state', 'unchecked');
  await shot(a, '2-stop-asks-transcribing');
  await d.getByTestId('record-also-stop-transcribing').click();
  await d.getByTestId('record-stop-confirm').click();
  await expect(pill(a)).toHaveCount(0, { timeout: 20_000 });
  await expect(tpill(a)).toHaveCount(0, { timeout: STOP_SAVED_MS });
  note('2.stopAsksAndStopsBoth', true);

  // Unticked: recording only; the stop question has no transcription box.
  await startRecording(a, false);
  await sleep(4_000);
  await expect(tpill(a)).toHaveCount(0);
  await pressInActivity(a, 'call-recording-stop');
  await expect(a.getByTestId('record-stop-dialog')).toBeVisible();
  await expect(a.getByTestId('record-also-stop-transcribing')).toHaveCount(0);
  await a.getByTestId('record-stop-confirm').click();
  await expect(pill(a)).toHaveCount(0, { timeout: 20_000 });
  note('2.untickedRecordsOnly', true);
  await closeAll();
});

test('3. a fourth device of one person says "Not recorded on this device" and records nothing', async () => {
  test.skip(!want('3'));
  const b = await openAs(B, `/chats/c/${conv}`);
  await joinCall(b);
  await startRecording(b, false);
  await sleep(5_000);
  const recId = (await recordings()).at(-1)!.id;
  const notes: string[] = [];
  for (let i = 1; i <= 4; i++) {
    const a = await openAs(A, `/chats/c/${conv}`);
    // A call already recording asks first (Join / Leave); the notice can open on the chat page's join or in the call.
    await a.getByTestId('chat-call-control').click();
    const notice = a.getByTestId('record-join-notice');
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await notice.getByTestId('record-join-join').click();
    await expect(screen(a)).toHaveAttribute('data-mode', 'group', { timeout: 45_000 });
    await expect(pill(a)).toBeVisible({ timeout: 20_000 });
    const expected = Math.min(i, 3);
    await expect.poll(async () => (await devices(recId)).filter((d) => d.user_id === A.user.id).length, { timeout: 30_000 }).toBe(expected);
    await sleep(5_000);
    const mine = (await devices(recId)).filter((d) => d.user_id === A.user.id).length;
    // The note is absent on a device that records: a bounded read, never textContent's unbounded wait.
    const noteEl = pill(a).getByTestId('call-recording-note');
    const noteText = (await noteEl.count()) > 0 ? ((await noteEl.textContent({ timeout: 2_000 })) ?? '') : '';
    notes.push(`device ${i}: A device rows=${mine}, note="${noteText}"`);
    if (i === 4) {
      await shot(a, '3-fourth-device');
      await expect(pill(a).getByTestId('call-recording-note')).toHaveText('Not recorded on this device', { timeout: 10_000 });
      expect(mine, 'A has at most 3 device rows').toBe(3);
    } else {
      await leaveCall(a);
      await contexts.splice(contexts.indexOf(a.context()), 1)[0]!.close();
    }
  }
  note('3.devices', notes);
  await stopRecording(b);
  await closeAll();
});

test('4. a late track: the first combine runs without it, the call line keeps its downloads during the re-run, then updates', async () => {
  test.skip(!want('4'));
  const [a, b] = await pair();
  // B's device can neither upload nor report: its track will be late.
  const blockB = (r: import('@playwright/test').Route) => r.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
  await b.route(/\/functions\/v1\/call-recording/, blockB);
  await b.route(/\/rest\/v1\/rpc\/call_recording_report_finish/, blockB);
  await startRecording(a, false);
  await sleep(20_000);
  await stopRecording(a);
  const recId = (await recordings()).at(-1)!.id;
  await leaveCall(a);
  await leaveCall(b);
  await expect.poll(async () => (await devices(recId)).find((d) => d.user_id === A.user.id)?.reported_at ?? null, { timeout: 3 * 60_000, intervals: [3_000] }).not.toBeNull();
  await tick();
  const later = new Date(Date.now() + 25 * 3600_000);
  let state = '';
  for (let i = 0; i < 40 && state !== 'done' && state !== 'failed'; i++) {
    await tick(later);
    state = (await recordings()).find((r) => r.id === recId)!.combine_state;
    if (state !== 'done') await sleep(20_000);
  }
  expect(state, 'first combine done without B').toBe('done');
  const first = (await recordings()).find((r) => r.id === recId)!;
  expect((await devices(recId)).find((d) => d.user_id === B.user.id)?.finished_at ?? null, 'B had not finished when the first combine ran').toBeNull();
  note('4.firstOutputs', first.outputs);

  await a.goto(`/chats/c/${conv}`);
  const dl = await newestDownloads(a);
  await expect(dl).toBeVisible();
  const firstTracks = await separateNames(a, dl);
  note('4.firstTracks', firstTracks);
  await shot(a, '4-call-line-before');

  // B's device comes back: reload sends its stored segments and reports.
  await b.unroute(/\/functions\/v1\/call-recording/);
  await b.unroute(/\/rest\/v1\/rpc\/call_recording_report_finish/);
  await b.reload();
  // The report sets reported_at; the minute check's verify step then sets finished_at, so tick while waiting.
  await expect.poll(async () => (await devices(recId)).find((d) => d.user_id === B.user.id)?.reported_at ?? null, { timeout: 4 * 60_000, intervals: [3_000] }).not.toBeNull();
  await expect.poll(async () => { await tick(); return (await devices(recId)).find((d) => d.user_id === B.user.id)?.finished_at ?? null; }, { timeout: 3 * 60_000, intervals: [10_000] }).not.toBeNull();
  const later2 = new Date(Date.now() + 27 * 3600_000);
  let sawRunning = false;
  let rec = first;
  for (let i = 0; i < 45; i++) {
    await tick(later2);
    rec = (await recordings()).find((r) => r.id === recId)!;
    if (rec.combine_state === 'running' && !sawRunning) {
      sawRunning = true;
      await a.reload();
      const during = await separateNames(a, await newestDownloads(a));
      expect(during, 'the earlier separate videos stay listed during the re-run').toEqual(firstTracks);
      note('4.duringRerunTracks', during);
      await shot(a, '4-call-line-during-rerun');
    }
    if (rec.combine_reruns >= 1 && rec.combine_state === 'done') break;
    await sleep(rec.combine_state === 'running' ? 20_000 : 2_000);
  }
  note('4.rerun', { sawRunning, state: rec.combine_state, reruns: rec.combine_reruns, outputs: rec.outputs });
  expect(sawRunning, 'the call line was checked while the re-run was running').toBe(true);
  expect(rec.combine_reruns).toBeGreaterThanOrEqual(1);
  expect(rec.combine_state).toBe('done');
  await a.reload();
  const dl2 = await newestDownloads(a);
  const after = await separateNames(a, dl2);
  expect(after).toHaveLength(2);
  note('4.afterTracks', after);
  await shot(a, '4-call-line-after');
  // Each track button signs its own person's file: sign every output index and record the object path's owner part.
  const sa = await signIn(A);
  const signed: Array<{ index: number; kind: unknown; path: string }> = [];
  // The server's index is the output's position in the stored list (handler.ts signDownload: outputs[index]).
  for (const [index, o] of (rec.outputs ?? []).entries()) {
    const { data, error } = await sa.client.functions.invoke('call-recording', { body: { mode: 'sign-download', recording_id: recId, index } });
    expect(error, `sign-download index ${index}`).toBeNull();
    const url = new URL((data as { url: string }).url);
    signed.push({ index, kind: o.kind, path: decodeURIComponent(url.pathname).split('/').slice(-3).join('/') });
  }
  note('4.signedPaths', { A: A.user.id, B: B.user.id, signed });
  const trackPaths = signed.filter((x) => x.kind !== 'combined').map((x) => x.path);
  expect(trackPaths, 'two distinct track files').toHaveLength(2);
  expect(new Set(trackPaths).size).toBe(2);
  // The combine names each track track-<user>-<device>.mp4 (services/recording-combine/main.py): one per person.
  for (const u of [A, B]) expect(trackPaths.filter((x) => x.includes(`track-${u.user.id}-`)), `one track for ${u === A ? 'A' : 'B'}`).toHaveLength(1);
  await closeAll();
});

test('5. the upload card at four widths; closing the tab mid-upload and reopening finishes it; another user uploads nothing', async () => {
  test.skip(!want('5'));
  // A's browser carries no session init script, so a different user can be signed in there later (openSignedIn).
  const ctxA = await browserRef.newContext({ viewport: { width: 1280, height: 800 } });
  contexts.push(ctxA);
  await ctxA.addInitScript(RTC_TRACKER);
  const a = await ctxA.newPage();
  expect(await openSignedIn(a, A, `/chats/c/${conv}`)).toBe(A.user.id);
  const b = await openAs(B, `/chats/c/${conv}`);
  await joinCall(a);
  await joinCall(b);
  await expect(a.getByTestId('call-people')).toContainText('2', { timeout: 30_000 });
  // A's uploads are held so segments stay pending after leaving.
  await a.route(/\/functions\/v1\/call-recording/, (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
  await startRecording(a, false);
  await sleep(25_000);
  await stopRecording(a);
  const recId = (await recordings()).at(-1)!.id;
  await leaveCall(b);
  await leaveCall(a);
  await expect(a.getByTestId('recording-upload-card')).toBeVisible({ timeout: 20_000 });
  // Right after Leave the "You left the call" screen shows: the card is in it, under its buttons; back in the chat a
  // bar at the top of the page says the same (founder 2026-12-14), at every width.
  await expect(a.getByTestId('call-left-back')).toBeVisible({ timeout: 20_000 });
  for (const w of [320, 375, 768, 1280]) {
    await a.setViewportSize({ width: w, height: w < 768 ? 700 : 900 });
    await sleep(800);
    expect(await onTop(a, 'recording-upload-card'), `nothing covers the card on the left-call screen at ${w}`).toBe(true);
    expect(await onTop(a, 'call-left-back'), `the card does not cover Back at ${w}`).toBe(true);
    await shot(a, `5-card-on-left-screen-${w}`);
  }
  await backToChatIfShown(a);
  const layout: Record<string, unknown> = {};
  const card = a.getByTestId('recording-upload-bar');
  await expect(card).toBeVisible();
  for (const w of [320, 375, 768, 1280]) {
    await a.setViewportSize({ width: w, height: w < 768 ? 700 : 900 });
    await sleep(800);
    const real = await a.evaluate(() => window.innerWidth);
    const c = await card.boundingBox();
    const nav = await a.locator('nav').last().boundingBox().catch(() => null);
    const composer = await a.getByTestId('composer').first().boundingBox().catch(() => null);
    if (w < 1024) expect(composer, `the chat composer is on screen at ${w}`).not.toBeNull();
    const overflowX = await a.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    layout[w] = { innerWidth: real, card: c, lastNav: nav, composer, overflowX };
    expect(real, `viewport really ${w}`).toBe(w);
    expect(overflowX, `no sideways scroll at ${w}`).toBe(false);
    expect(c && c.x >= 0 && c.x + c.width <= real, `card inside the screen at ${w}`).toBeTruthy();
    expect(await onTop(a, 'recording-upload-bar'), `nothing covers the bar at ${w}`).toBe(true);
    if (c && composer && w < 1024) expect(c.y + c.height <= composer.y + 1, `card above the composer at ${w}`).toBeTruthy();
    await shot(a, `5-card-${w}`);
  }
  note('5.cardLayout', layout);
  await a.setViewportSize({ width: 1280, height: 800 });

  // Close the tab mid-upload (no unload prompt), sign in as B in the same browser: nothing of A's is sent.
  await a.close({ runBeforeUnload: false });
  const signs: string[] = [];
  ctxA.on('request', (r) => { if (/functions\/v1\/call-recording/.test(r.url()) && r.method() === 'POST') signs.push(r.postData() ?? ''); });
  const asB = await ctxA.newPage();
  expect(await openSignedIn(asB, B, `/chats/c/${conv}`), 'this tab is signed in as B').toBe(B.user.id);
  await sleep(30_000);
  const aDev = (await devices(recId)).find((d) => d.user_id === A.user.id);
  note('5.otherUser', { signRequests: signs.length, aReported: aDev?.reported_at ?? null, cardShownForB: await asB.getByTestId('recording-upload-bar').isVisible() });
  expect(signs.filter((s) => s.includes('sign-upload')).length, 'B uploads nothing of A').toBe(0);
  expect(aDev?.reported_at ?? null).toBeNull();
  await asB.close({ runBeforeUnload: false });

  // Reopen as A in the same browser: the stored segments go and the device reports.
  const again = await ctxA.newPage();
  expect(await openSignedIn(again, A, `/chats/c/${conv}`), 'the reopened tab is signed in as A').toBe(A.user.id);
  await expect.poll(async () => (await devices(recId)).find((d) => d.user_id === A.user.id)?.reported_at ?? null, { timeout: 4 * 60_000, intervals: [3_000] }).not.toBeNull();
  note('5.sameUserFinished', { signRequestsAfterReopen: signs.filter((s) => s.includes('sign-upload')).length });
  expect(signs.filter((s) => s.includes('sign-upload')).length, 'the reopened tab sent the stored segments').toBeGreaterThan(0);
  await closeAll();
});

async function rtcSample(p: Page) {
  return p.evaluate(async () => {
    const out: Array<Record<string, unknown>> = [];
    for (const pc of (window as unknown as { __pcs: RTCPeerConnection[] }).__pcs) {
      if (pc.connectionState === 'closed') continue;
      const r = await pc.getStats();
      r.forEach((s: Record<string, unknown>) => {
        if (s.type === 'outbound-rtp' && s.kind === 'video') out.push({ t: 'outV', fps: s.framesPerSecond, w: s.frameWidth, h: s.frameHeight, q: s.qualityLimitationReason, bytes: s.bytesSent });
        if (s.type === 'inbound-rtp' && s.kind === 'audio') out.push({ t: 'inA', packets: s.packetsReceived, conceal: s.concealedSamples, total: s.totalSamplesReceived });
        if (s.type === 'candidate-pair' && s.state === 'succeeded' && typeof s.availableOutgoingBitrate === 'number') out.push({ t: 'est', bps: s.availableOutgoingBitrate });
      });
    }
    return out;
  });
}

test('6. CPU throttling and a 2 Mbit/s uplink (Chrome emulation, weaker than real hardware)', async () => {
  test.skip(!want('6'));
  const [a, b] = await pair();
  for (const p of [a, b]) {
    await p.getByTestId('chat-call-camera').click();
    await expect(p.getByTestId('chat-call-camera')).toHaveAttribute('aria-label', /turn camera off/i, { timeout: 15_000 });
  }
  const cdp = await a.context().newCDPSession(a);
  await cdp.send('Network.enable');
  const puts: Array<{ at: number; bytes: number; range: string; ms?: number }> = [];
  // Bytes from the range each piece declares: Playwright reports 0 for a Blob body. "bytes */n" only asks how far it got.
  a.on('request', (r) => {
    if (!/storage\.googleapis\.com|upload_id=|uploadType=resumable/.test(r.url()) || r.method() !== 'PUT') return;
    const range = r.headers()['content-range'] ?? '';
    const m = /^bytes (\d+)-(\d+)\//.exec(range);
    const entry: (typeof puts)[number] = { at: Date.now(), bytes: m ? Number(m[2]) - Number(m[1]) + 1 : 0, range };
    puts.push(entry);
    void r.response().then(() => { entry.ms = Date.now() - entry.at; }, () => undefined);
  });

  // (a) Unthrottled: the queue's average during the call vs the call's estimate.
  await startRecording(a, false);
  const unthrottled: unknown[] = [];
  const t0 = Date.now();
  for (let i = 0; i < 6; i++) { await sleep(5_000); unthrottled.push((await rtcSample(a)).filter((s) => s.t === 'est')); }
  const t1 = Date.now();
  const window6a = puts.filter((p) => p.at >= t0 && p.at < t1);
  note('6a.ranges', window6a.map((p) => `${p.range} ${p.ms ?? '?'} ms`));
  expect(window6a.filter((p) => !/^bytes (\d+-\d+|\*)\//.test(p.range)), 'every in-call upload declared its range').toHaveLength(0);
  expect(window6a.some((p) => p.bytes > 0), 'something is uploaded during the call').toBe(true);
  const putBytesA = window6a.reduce((n, p) => n + p.bytes, 0);
  // Spec: on an uplink estimated at 8 Mbit/s or more, the queue averages at most a quarter of the estimate.
  const bestEst = Math.max(0, ...unthrottled.flat().map((e) => Number((e as { bps?: number }).bps ?? 0)));
  const avgBpsA = (putBytesA * 8) / ((t1 - t0) / 1000);
  if (bestEst < 8_000_000) test.info().annotations.push({ type: '6a', description: `estimate ${bestEst} below 8 Mbit/s: quarter check not reachable` });
  if (bestEst >= 8_000_000) expect(avgBpsA, 'queue average at most a quarter of the estimate').toBeLessThanOrEqual(bestEst / 4);
  note('6a.unthrottled', { bestEst, seconds: (t1 - t0) / 1000, putCount: window6a.length, putBytes: putBytesA, avgBps: avgBpsA, estimates: unthrottled });

  // (b) 2 Mbit/s uplink (emulated): audio arriving at B and in-call uploads, recorded.
  // Limit: CDP network emulation throttles the page's HTTP traffic (the uploads), not WebRTC's own sockets or the call's
  // bandwidth estimate, so this phase proves neither the audio criterion nor the queue holding; only the audio gap is asserted.
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: -1, uploadThroughput: 250_000 });
  const tB = Date.now();
  let lastPackets = -1;
  let lastChange = Date.now();
  let worstGapMs = 0;
  const startConceal = (await rtcSample(b)).find((s) => s.t === 'inA');
  while (Date.now() - tB < 60_000) {
    const inA = (await rtcSample(b)).filter((s) => s.t === 'inA').map((s) => Number(s.packets ?? 0));
    const packets = inA.reduce((x, y) => x + y, 0);
    if (packets !== lastPackets) { worstGapMs = Math.max(worstGapMs, Date.now() - lastChange); lastChange = Date.now(); lastPackets = packets; }
    await sleep(200);
  }
  worstGapMs = Math.max(worstGapMs, Date.now() - lastChange);
  const endConceal = (await rtcSample(b)).find((s) => s.t === 'inA');
  const putsDuring = puts.filter((p) => p.at >= tB);
  expect(worstGapMs, 'no audio gap over 1 s at B (2 Mbit/s emulated)').toBeLessThanOrEqual(1000);
  // Not asserted: emulation leaves the call's own bandwidth estimate (what the queue reads) untouched, so this phase
  // cannot show the queue holding on a slow uplink. Recorded only; the spec box is not ticked from it.
  note('6b.throttled2Mbit', { worstAudioPacketGapMs: worstGapMs, concealStart: startConceal, concealEnd: endConceal, putsDuringCall: putsDuring.length, putBytes: putsDuring.reduce((n, p) => n + p.bytes, 0) });

  // (c) CPU throttled: the sent frame rate falls, the recording asks for 720p, and the sent frame rate recovers.
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const before = (await rtcSample(a)).filter((s) => s.t === 'outV');
  const tCpu = Date.now();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 20 });
  const cpu: unknown[] = [];
  for (let i = 0; i < 12; i++) { await sleep(5_000); cpu.push((await rtcSample(a)).filter((s) => s.t === 'outV')); }
  const constraints = await a.evaluate(() => (window as unknown as { __constraints: unknown[] }).__constraints);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  note('6c.cpu', { before, during: cpu, constraintsApplied: constraints });
  await expect(screen(a), 'the call stayed connected under CPU throttling').toHaveAttribute('data-mode', 'group');
  const asked720 = (constraints as Array<{ at: number; c?: { height?: { max?: number } } }>).some((x) => x.at >= tCpu && x.c?.height?.max === 720);
  // Emulation rarely slows a fast Mac's video enough (spec, machine check 6c): asked only when two readings were limited.
  const slow = (cpu as Array<Array<{ fps?: number; q?: string }>>).map((x) => x.some((v) => v.q === 'cpu' || ((v.fps ?? 99) > 0 && (v.fps ?? 99) < 15 && v.q !== 'bandwidth')));
  expect((cpu as Array<Array<{ fps?: number }>>).flat().some((v) => (v.fps ?? 0) > 0), 'the sent frame rate was read').toBe(true);
  if (slow.some((x, i) => x && slow[i + 1])) expect(asked720, 'the recording asked the camera for 720p').toBe(true);
  else test.info().annotations.push({ type: '6c', description: 'the laptop was never limited: the 720p fallback is not reachable here' });

  // After leaving on the 2 Mbit/s uplink: the card shows and the upload completes. Throttled before Stop so the
  // after-call queue cannot drain before the card is looked for.
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: -1, uploadThroughput: 250_000 });
  const tLeave = Date.now();
  await stopRecording(a);
  const recId = (await recordings()).at(-1)!.id;
  await leaveCall(b);
  await leaveCall(a);
  const cardSeen = await a.getByTestId('recording-upload-card').waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false);
  expect(cardSeen, 'the upload card shows after leaving').toBe(true);
  if (cardSeen) await shot(a, '6-card-throttled');
  await expect.poll(async () => (await devices(recId)).find((d) => d.user_id === A.user.id)?.reported_at ?? null, { timeout: 8 * 60_000, intervals: [5_000] }).not.toBeNull();
  expect(puts.filter((x) => x.at >= tLeave).length, 'positive control: the upload matcher sees the after-call uploads').toBeGreaterThan(0);
  note('6d.afterLeave', { cardSeen, secondsFromLeaveToReport: (Date.now() - tLeave) / 1000 });
  await closeAll();
});

/** Keeps every camera track the page opens or copies, so a test can see whether the camera is still held (its light). */
const CAMERA_TRACKER = () => {
  const w = window as unknown as { __cams: MediaStreamTrack[] };
  w.__cams = [];
  const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => { const m = await open(c); w.__cams.push(...m.getVideoTracks()); return m; };
  const clone = MediaStreamTrack.prototype.clone;
  MediaStreamTrack.prototype.clone = function () { const t = clone.call(this); if (t.kind === 'video') w.__cams.push(t); return t; };
};
const liveCameras = (p: Page) => p.evaluate(() => (window as unknown as { __cams: MediaStreamTrack[] }).__cams.filter((t) => t.readyState === 'live').length);

/** The stretches ffmpeg finds, as [start, end] in seconds. */
function stretches(file: string, filter: string[], name: 'silence' | 'freeze'): Array<[number, number]> {
  const out = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, ...filter, '-f', 'null', '-'], { encoding: 'utf8' });
  expect(out.status, `ffmpeg ${name}`).toBe(0);
  const read = (k: string) => [...out.stderr.matchAll(new RegExp(`${name}_${k}:\\s*([0-9.]+)`, 'g'))].map((m) => Number(m[1]));
  const ends = read('end');
  return read('start').map((st, i) => [st, ends[i] ?? Infinity]);
}

async function cameraOn(p: Page) {
  await p.getByTestId('chat-call-camera').click();
  await expect(p.getByTestId('chat-call-camera')).toHaveAttribute('aria-label', /turn camera off/i, { timeout: 15_000 });
}

test('7. a reload keeps the device; mute and camera off leave silence and the name card; an expired recording is gone', async () => {
  test.skip(!want('7'));
  const [a] = await pair();
  await a.addInitScript(CAMERA_TRACKER);
  // Before the reload nothing can be sent, so what was recorded until then is only in this browser.
  const block = (r: import('@playwright/test').Route) => r.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
  await a.route(/\/functions\/v1\/call-recording/, block);
  await cameraOn(a);
  await startRecording(a, false);
  const recId = (await recordings()).at(-1)!.id;
  await sleep(25_000);
  const before = (await devices(recId)).filter((d) => d.user_id === A.user.id).map((d) => d.device_id);
  expect(before).toHaveLength(1);

  const signs: Array<{ at: number; body: string }> = [];
  a.on('request', (r) => { if (/functions\/v1\/call-recording/.test(r.url()) && r.method() === 'POST') signs.push({ at: Date.now(), body: r.postData() ?? '' }); });
  a.on('dialog', (d) => void d.accept().catch(() => undefined)); // the browser's own leave warning
  await a.unroute(/\/functions\/v1\/call-recording/);
  const reloadedAt = Date.now();
  await a.reload();
  // "At once": the stored pieces go before this person is back in the call.
  await expect.poll(() => signs.filter((s) => s.body.includes('sign-upload')).length, { timeout: 45_000 }).toBeGreaterThan(0);
  note('7.firstStoredPieceAskedMsAfterReload', signs.find((s) => s.body.includes('sign-upload'))!.at - reloadedAt);
  await a.getByTestId('chat-call-control').click();
  const notice = a.getByTestId('record-join-notice');
  await expect(notice).toBeVisible({ timeout: 30_000 });
  await notice.getByTestId('record-join-join').click();
  await expect(screen(a)).toHaveAttribute('data-mode', 'group', { timeout: 45_000 });
  await expect(pill(a)).toBeVisible({ timeout: 20_000 });
  const spansOfA = async () => {
    const { data, error } = await supabaseAdmin.from('call_recording_spans').select('span, track, device_id').eq('recording_id', recId).eq('device_id', before[0]!).eq('track', 'audio');
    if (error) throw new Error(error.message);
    return (data ?? []).map((x) => x.span as number).sort((x, y) => x - y);
  };
  await expect.poll(spansOfA, { timeout: 40_000, message: 'a second stretch on the same device' }).toEqual([0, 1]);
  const after = (await devices(recId)).filter((d) => d.user_id === A.user.id).map((d) => d.device_id);
  note('7.deviceKept', { before, after, spans: await spansOfA() });
  expect(after, 'the same one device, so the same tile').toEqual(before);

  // Camera and microphone on, then both off for 20 s, then on again.
  await cameraOn(a);
  await sleep(12_000);
  expect(await liveCameras(a), 'the tracker sees the camera in use').toBeGreaterThan(0);
  await a.getByTestId('chat-call-mute').click();
  await a.getByTestId('chat-call-camera').click();
  await expect(a.getByTestId('chat-call-camera')).toHaveAttribute('aria-label', /turn camera on/i, { timeout: 15_000 });
  await expect.poll(() => liveCameras(a), { timeout: 5_000, message: 'nothing holds the camera' }).toBe(0);
  await sleep(20_000);
  await a.getByTestId('chat-call-mute').click();
  await cameraOn(a);
  await sleep(12_000);
  await stopRecording(a);
  await leaveCall(a);
  await expect.poll(async () => { await tick(); return (await devices(recId)).every((d) => d.finished_at !== null); }, { timeout: 5 * 60_000, intervals: [10_000] }).toBe(true);
  let rec = (await recordings()).find((r) => r.id === recId)!;
  for (let i = 0; i < 45 && rec.combine_state !== 'done' && rec.combine_state !== 'failed'; i++) {
    await tick();
    await sleep(15_000);
    rec = (await recordings()).find((r) => r.id === recId)!;
  }
  expect(rec.combine_state).toBe('done');

  // A's own video while both were off: silence, and a still picture (the name card, Solution 4; the fake camera never
  // stands still, so a camera still recorded there would fail this).
  const sa = await signIn(A);
  const sign = (index: number) => sa.client.functions.invoke('call-recording', { body: { mode: 'sign-download', recording_id: recId, index } });
  const urls: string[] = [];
  for (const index of (rec.outputs ?? []).keys()) {
    const { data, error } = await sign(index);
    expect(error, `sign-download ${index}`).toBeNull();
    urls.push((data as { url: string }).url);
  }
  const mine = urls.find((u) => decodeURIComponent(u).includes(`track-${A.user.id}-`));
  expect(mine, "A's own video").toBeTruthy();
  const file = `${OUT}/7-track-a.mp4`;
  writeFileSync(file, Buffer.from(await (await fetch(mine!)).arrayBuffer()));
  const silence = stretches(file, ['-vn', '-af', 'silencedetect=noise=-50dB:d=15'], 'silence');
  const still = stretches(file, ['-an', '-vf', 'freezedetect=n=-50dB:d=15'], 'freeze');
  note('7.offStretches', { silence, still });
  const overlap = silence.some(([s1, e1]) => still.some(([s2, e2]) => Math.min(e1, e2) - Math.max(s1, s2) >= 15));
  expect(overlap, 'silence and a still picture at the same time for at least 15 s').toBe(true);

  // Expiry. Only this recording's own date is moved: a tick "as of" 91 days later would expire every recording on TEST.
  const { data: row } = await supabaseAdmin.from('call_recordings').select('stopped_at, expires_at').eq('id', recId).single();
  expect(Date.parse(row!.expires_at) - Date.parse(row!.stopped_at), 'kept for 90 days').toBe(90 * 24 * 3600_000);
  await a.goto(`/chats/c/${conv}`);
  await expect(await newestDownloads(a)).toBeVisible();
  const offered = await a.getByTestId('call-recording-download').count();
  const { error: moved } = await supabaseAdmin.from('call_recordings').update({ expires_at: new Date(Date.now() - 60_000).toISOString() }).eq('id', recId);
  expect(moved).toBeNull();
  await expect.poll(async () => {
    await tick();
    const { data } = await supabaseAdmin.from('call_recordings').select('purged_at').eq('id', recId).maybeSingle();
    return data?.purged_at ?? null;
  }, { timeout: 2 * 60_000, intervals: [5_000] }).not.toBeNull();
  const statuses = await Promise.all(urls.map(async (u) => (await fetch(u, { headers: { Range: 'bytes=0-10' } })).status));
  expect((await sign(0)).error, 'no new download is signed').not.toBeNull();
  await a.reload();
  await expect(a.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });
  await expect(a.getByTestId('call-recording-download')).toHaveCount(offered - 1, { timeout: 30_000 });
  note('7.expired', { oldLinks: statuses, offeredBefore: offered, offeredAfter: offered - 1 });
  expect(statuses.every((x) => x === 404), 'the files are gone from the bucket').toBe(true);
  await shot(a, '7-after-expiry');
  await closeAll();
});

test('8. uploads go on during and after the call in a window that is really hidden', async ({ baseURL }) => {
  test.skip(!want('8'));
  const { key, value } = await sessionFor(A);
  const chrome = await CdpBrowser.launch(chromium.executablePath());
  try {
    const a = await chrome.openWindow(`${baseURL}/chats/c/${conv}`, { [key]: value });
    const mode = (m: string) => `document.querySelector('[data-testid="call-screen"]')?.getAttribute('data-mode') === '${m}'`;
    await a.click('chat-call-control', 60_000);
    await a.until('A in the call', mode('group'), 45_000);
    await a.click('chat-call-camera');
    const b = await openAs(B, `/chats/c/${conv}`);
    await joinCall(b);
    await expect(b.getByTestId('call-people')).toContainText('2', { timeout: 30_000 });
    await startRecording(b, false);
    const recId = (await recordings()).at(-1)!.id;
    await expect.poll(async () => (await devices(recId)).some((d) => d.user_id === A.user.id), { timeout: 20_000 }).toBe(true);
    await a.minimise();
    const hiddenAt = Date.now();
    const sent = (from: number) => a.requests.filter((r) => r.method === 'PUT' && r.at > from).length;
    await sleep(45_000);
    expect(await a.visibility()).toBe('hidden');
    const inCall = sent(hiddenAt);
    await stopRecording(b);
    const leftAt = Date.now();
    await a.click('chat-call-leave');
    await expect.poll(async () => (await devices(recId)).find((d) => d.user_id === A.user.id)?.reported_at ?? null, { timeout: 5 * 60_000, intervals: [3_000] }).not.toBeNull();
    expect(await a.visibility(), 'never shown again').toBe('hidden');
    note('8.hiddenUploads', { inCall, afterCall: sent(leftAt), reportedAfterMs: Date.now() - leftAt });
    expect(inCall, 'pieces sent while hidden, in the call').toBeGreaterThan(0);
    expect(sent(leftAt), 'pieces sent while hidden, after the call').toBeGreaterThan(0);
  } finally {
    await chrome.close();
  }
  await closeAll();
});

test('9. the upload message shows however the call ends', async () => {
  test.skip(!want('9'));
  const a = await openAs(A, `/chats/c/${conv}`);
  a.on('dialog', (d) => void d.accept().catch(() => undefined));
  // Nothing can be sent, so there is always something left to upload.
  await a.route(/\/functions\/v1\/call-recording/, (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
  const message = a.getByTestId(/^recording-upload-(card|bar)$/);
  const shown: Record<string, string | null> = {};
  const see = async (name: string) => {
    await expect(message, name).toBeVisible({ timeout: 60_000 });
    shown[name] = await message.getAttribute('data-testid');
    await shot(a, `9-${name}`);
  };

  // The server ends the call for everyone (its time limit, the host, nobody left: one path in the app, the engine's disconnect).
  await joinCall(a);
  await startRecording(a, false);
  await sleep(15_000);
  await endCalls();
  await expect(screen(a).and(a.locator('[data-mode="group"]')), 'the call is over here too').toHaveCount(0, { timeout: 4 * 60_000 });
  await see('server-ended');
  await expect(pill(a), 'nothing is said to be recording any more').toHaveCount(0, { timeout: 5_000 });

  // Left from the call's bar while on another page of the app.
  await a.goto(`/chats/c/${conv}`);
  await see('after-a-reload');
  await joinCall(a);
  await startRecording(a, false);
  await sleep(12_000);
  await a.getByTestId('call-minimise').click();
  await a.getByRole('link', { name: 'Events' }).first().click();
  await expect(a).toHaveURL(/\/events/, { timeout: 20_000 });
  await a.getByTestId('call-bar-end').click();
  await see('left-on-another-page');
  note('9.shown', shown);
  await closeAll();
});

test('10. a recording does not change how many words the transcript holds', async () => {
  test.skip(!want('10'));
  const wav = writeSpeechWav();
  const chrome = await chromium.launch({ args: ['--use-mock-keychain', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', `--use-file-for-fake-audio-capture=${wav}`] });
  try {
    const context = await chrome.newContext({ viewport: { width: 1280, height: 800 }, baseURL: test.info().project.use.baseURL });
    const a = await context.newPage();
    await setTestSession(a, A.email);
    await a.goto(`/chats/c/${conv}`);
    await joinCall(a);
    const count = async (record: boolean) => {
      const since = new Date().toISOString();
      if (record) await startRecording(a, true);
      else await a.getByTestId('call-transcribe').click();
      await expect(tpill(a)).toBeVisible({ timeout: 30_000 });
      await sleep(120_000);
      if (record) await stopRecording(a, { alsoStopTranscribing: true });
      else await pressInActivity(a, 'call-transcribe-stop');
      await expect(tpill(a)).toHaveCount(0, { timeout: 120_000 });
      const { data: rooms, error } = await supabaseAdmin.from('transcribe_rooms').select('id').eq('conversation_id', conv).gte('created_at', since);
      expect(error).toBeNull();
      expect(rooms, 'one transcript').toHaveLength(1);
      await sleep(15_000);
      const { data: rows } = await supabaseAdmin.from('transcribe_messages').select('text').eq('room_id', rooms![0].id);
      return words((rows ?? []).map((x) => String(x.text ?? '')).join(' ')).length;
    };
    const without = await count(false);
    const withRecording = await count(true);
    note('10.words', { without, withRecording });
    expect(without, 'the speech was transcribed').toBeGreaterThan(150);
    expect(withRecording, 'within 5% of the transcript without a recording').toBeGreaterThanOrEqual(without * 0.95);
  } finally {
    await chrome.close();
    rmSync(dirname(wav), { recursive: true, force: true });
    await supabaseAdmin.from('transcribe_rooms').delete().eq('conversation_id', conv);
  }
  await closeAll();
});
