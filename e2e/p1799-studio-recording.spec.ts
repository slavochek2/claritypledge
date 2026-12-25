/**
 * @file p1799-studio-recording.spec.ts
 * @description P1799: a real studio recording of a real two-person call on TEST, in two browsers:
 * - while the host (A) is on the free plan, the Record panel says recording is Premium, to each in their words;
 * - A records, both see "<A> started recording" then "Recording"; a call_recordings row exists in state 'recording';
 * - B leaves and rejoins mid-recording and is asked "This call is being recorded" with Join / Leave first;
 * - B, who did not start it, stops it (one confirm); both pills go; every device's upload is reported; the database's minute check and the real
 *   Cloud Run combine finish; both people's call lines offer the combined download plus one separate video per person (B signs one too); the combined MP4
 *   downloads, is video/mp4 and large enough, and (when ffprobe exists) has one video stream of 15-40 s;
 * - Stop pressed during the 3 s countdown cancels at once with no stop dialog and nothing is listed.
 * Chromium's fake devices are the people's camera and microphone. It spends real engine participant-minutes and a real
 * combine job. Needs the call-recording edge function deployed to TEST and the vault entries its minute check reads
 * (migration 20261209093802 names them): the test never calls the tick itself.
 *
 * Run: E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1799-studio-recording.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, the call engine is shared, and the tick is a server-wide function.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { RUN, adminConversation, signIn, sleep } from './helpers/test-chat';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const OUT_DIR = 'test-results/p1799';

// Words of the product (src/app/components/calls/recording-copy.ts).
const COPY = {
  planHost: 'Video recording is part of Premium.',
  planOther: "The host's free plan doesn't include video recording.",
  readyTitle: 'Make sure everyone is ready',
  alsoTranscribe: 'Also AI transcribe', // P1857 D32
  startedBy: (name: string) => `${name} started recording`,
  recording: 'Recording',
  stopQuestion: 'This stops the recording for everyone. Stop?',
  beingRecorded: 'This call is being recorded',
  downloadVideo: 'Download',
};

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 180_000 });

let A: TestUser;
let B: TestUser;
let org: TestOrganization | undefined;
let conv = '';
let browserRef: Browser;
let pageA: Page;
let pageB: Page;
let recordingId = '';
const contexts: BrowserContext[] = [];
const consoleErrors: string[] = [];

async function openAs(browser: Browser, user: TestUser, path: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  contexts.push(context);
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message.slice(0, 200)}`));
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

const screen = (p: Page) => p.getByTestId('call-screen');
const pill = (p: Page) => p.getByTestId('call-recording-pill');
/** Presses the pill's Stop. The labels shrink into a toggle a few seconds after a change (main's activity labels), and can
 *  shrink between any two checks, so retry: open the list when it is shrunk and closed, then press Stop. */
async function pressPillStop(p: Page) {
  const stop = pill(p).getByTestId('call-recording-stop');
  await expect(async () => {
    if ((await p.getByTestId('call-activity').getAttribute('data-shrunk')) === 'true' && !(await stop.isVisible())) {
      await p.getByTestId('call-activity-toggle').click({ timeout: 2_000 });
    }
    await stop.click({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

async function joinCall(p: Page) {
  await p.getByTestId('chat-call-control').click();
  await expect(screen(p)).toHaveAttribute('data-mode', 'group', { timeout: 45_000 });
}

async function leaveCall(p: Page) {
  await p.getByTestId('chat-call-leave').click();
  await expect(screen(p)).toHaveAttribute('data-mode', 'left', { timeout: 20_000 });
}

interface RecRow { id: string; combine_state: string; outputs: Array<{ kind: string; index: number; bytes: number }> | null }

async function recordingRows(): Promise<RecRow[]> {
  const { data, error } = await supabaseAdmin.from('call_recordings').select('id, combine_state, outputs').eq('conversation_id', conv).order('started_at');
  if (error) throw new Error(`call_recordings: ${error.message}`);
  return (data ?? []) as RecRow[];
}

/** A opens ⋮ → Record (the side panel), unticks transcription there, presses Start and confirms; returns once the dialog is gone. */
async function startRecordingAsA() {
  // Record lives in the ⋮ menu, not on the bar (spec: no Record on the bar); it opens the recording panel.
  await pageA.getByTestId('call-more').click();
  await pageA.getByTestId('call-more-record').click();
  const panel = pageA.getByTestId('record-panel');
  await expect(panel.getByText(COPY.alsoTranscribe)).toBeVisible();
  const box = panel.getByTestId('record-also-transcribe');
  if ((await box.getAttribute('aria-checked')) === 'true') await box.click();
  await expect(box).toHaveAttribute('aria-checked', 'false');
  await panel.getByTestId('record-panel-start').click();
  const dialog = pageA.getByTestId('record-start-dialog');
  await expect(dialog).toContainText(COPY.readyTitle);
  await pageA.getByTestId('record-start-confirm').click();
  await expect(dialog).toHaveCount(0, { timeout: 15_000 });
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1799: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  browserRef = browser;
  A = await createTestUser({ name: `RecA ${RUN}` });
  B = await createTestUser({ name: `RecB ${RUN}` });
  org = await createTestOrganization({ name: `Recording org ${RUN}` });
  await createTestMembership(org.id, A.user.id);
  await createTestMembership(org.id, B.user.id);
  const sa = await signIn(A);
  const { error: e1 } = await sa.client.rpc('get_my_chats');
  if (e1) throw new Error(`get_my_chats: ${e1.message}`);
  conv = await adminConversation('group', { org_id: org.id });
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
  if (org) {
    // Deleting the conversation cascades to its recordings, devices, spans and people; the expiry job owns the bucket objects.
    await supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id);
    await supabaseAdmin.from('organization').delete().eq('id', org.id);
  }
  for (const u of [A, B]) if (u) await deleteTestUser(u.user.id).catch(() => undefined);
});

test('smoke: page loads and has no console errors', async () => {
  pageA = await openAs(browserRef, A, `/chats/c/${conv}`);
  await expect(pageA.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });
  expect(consoleErrors.filter((e) => !/fetch failed|favicon/i.test(e))).toEqual([]);
});

test('A records a call with B: both see it, B rejoins through the notice, Stop asks once, everything is uploaded and combined, and the combined MP4 downloads', async () => {
  test.setTimeout(25 * 60_000);
  // 1. Both join; A turns the camera on.
  await joinCall(pageA);
  pageB = await openAs(browserRef, B, `/chats/c/${conv}`);
  await joinCall(pageB);

  // 1b. Recording is Premium by the call's host (A, who started it): the host is offered the upgrade, B is told why.
  mkdirSync(OUT_DIR, { recursive: true });
  for (const [p, text, upgrade] of [[pageA, COPY.planHost, 1], [pageB, COPY.planOther, 0]] as const) {
    await p.getByTestId('call-more').click();
    await p.getByTestId('call-more-record').click();
    const limit = p.getByTestId('record-panel-plan');
    await expect(limit).toContainText(text, { timeout: 15_000 });
    await expect(limit.getByRole('link', { name: 'Upgrade to Premium' })).toHaveCount(upgrade); // P1894 label
    await expect(p.getByTestId('record-panel-start')).toHaveCount(0);
    await p.screenshot({ path: `${OUT_DIR}/plan-${upgrade ? 'host' : 'other'}.png` });
    await p.getByTestId('record-panel-close').click();
  }
  const { error: exempt } = await supabaseAdmin.from('plan_exempt').insert({ user_id: A.user.id }); // goes with the profile
  if (exempt) throw new Error(`plan_exempt: ${exempt.message}`);

  await expect(pageA.getByTestId('call-people')).toContainText('2', { timeout: 30_000 });
  await pageA.getByTestId('chat-call-camera').click();
  await expect(pageA.getByTestId('chat-call-camera')).toHaveAttribute('aria-label', /turn camera off/i, { timeout: 15_000 });

  let sentInCall = 0;
  pageA.on('response', (res) => {
    if (res.request().method() === 'PUT' && res.url().startsWith('https://storage.googleapis.com/') && res.status() === 200) sentInCall++;
  });

  // 2. A presses Record; both see the countdown notice, then the "Recording" pill.
  await startRecordingAsA();
  for (const p of [pageA, pageB]) {
    await expect(pill(p).getByTestId('call-recording-pill-label')).toHaveText(COPY.startedBy(A.name), { timeout: 20_000 });
  }
  for (const p of [pageA, pageB]) {
    await expect(pill(p).getByTestId('call-recording-pill-label')).toHaveText(COPY.recording, { timeout: 15_000 });
  }
  const recordingStartedAt = Date.now();
  await expect.poll(async () => (await recordingRows()).map((r) => r.combine_state), { timeout: 15_000 }).toEqual(['recording']);
  recordingId = (await recordingRows())[0]?.id ?? '';
  expect(recordingId).not.toBe('');
  // Founder test 2026-12-14, item 4: with both windows on screen the second person starts with the first, not seconds after.
  let starts: number[] = [];
  await expect.poll(async () => {
    const { data } = await supabaseAdmin.from('call_recording_spans').select('user_id, started_server').eq('recording_id', recordingId).eq('track', 'audio').eq('span', 0);
    starts = (data ?? []).map((s) => Date.parse(s.started_server as string)).sort((x, y) => x - y);
    return starts.length;
  }, { timeout: 20_000 }).toBe(2);
  console.log(`P1799 second device started ${starts[1] - starts[0]} ms after the first`);
  expect(starts[1] - starts[0], 'ms between the two starts').toBeLessThan(3_000);
  // Item 5: the sound leaves while the call is still on (before 2026-12-14 nothing did).
  await expect.poll(() => sentInCall, { timeout: 40_000, message: 'uploads stored during the call' }).toBeGreaterThan(0);

  // 3. B leaves and rejoins: the notice comes first, Join goes in.
  await leaveCall(pageB);
  await pageB.getByTestId('call-rejoin').click();
  const notice = pageB.getByTestId('record-join-notice');
  await expect(notice).toBeVisible({ timeout: 20_000 });
  await expect(notice).toContainText(COPY.beingRecorded);
  await expect(notice.getByTestId('record-join-join')).toBeVisible();
  await expect(notice.getByTestId('record-join-leave')).toBeVisible();
  await notice.getByTestId('record-join-join').click();
  await expect(screen(pageB)).toHaveAttribute('data-mode', 'group', { timeout: 45_000 });
  await expect(pageA.getByTestId('call-people')).toContainText('2', { timeout: 30_000 });

  // 4. About 25 s of recording in total, then B (not the starter) stops it behind one confirm: Stop on either stops both.
  const remaining = 25_000 - (Date.now() - recordingStartedAt);
  if (remaining > 0) await sleep(remaining);
  await pressPillStop(pageB);
  const stopDialog = pageB.getByTestId('record-stop-dialog');
  await expect(stopDialog).toContainText(COPY.stopQuestion);
  await stopDialog.getByTestId('record-stop-confirm').click();
  await expect(stopDialog).toHaveCount(0, { timeout: 15_000 });
  await expect(pill(pageA)).toHaveCount(0, { timeout: 20_000 });
  await expect(pill(pageB)).toHaveCount(0, { timeout: 20_000 });
  await expect.poll(async () => (await recordingRows())[0]?.combine_state, { timeout: 15_000 }).not.toBe('recording');

  // 5. Both leave (the upload notice shows outside a call) and everything is sent and reported.
  await leaveCall(pageA);
  await leaveCall(pageB);
  for (const p of [pageA, pageB]) await expect(p.getByTestId(/^recording-upload-(card|bar)$/)).toHaveCount(0, { timeout: 3 * 60_000 });
  await expect.poll(async () => {
    const { data, error } = await supabaseAdmin.from('call_recording_devices').select('reported_at').eq('recording_id', recordingId);
    if (error) throw new Error(`call_recording_devices: ${error.message}`);
    return (data ?? []).length >= 2 && (data ?? []).every((d) => d.reported_at !== null);
  }, { timeout: 3 * 60_000, intervals: [2_000] }).toBe(true);

  // 6. Nobody calls the tick: the database's own minute check verifies the uploads and starts the combine (item 2).
  const deadline = Date.now() + 15 * 60_000;
  let state = '';
  while (Date.now() < deadline) {
    state = (await recordingRows()).find((r) => r.id === recordingId)?.combine_state ?? '';
    if (state === 'done' || state === 'failed') break;
    await sleep(10_000);
  }
  expect(state, 'combine reached done within 15 minutes').toBe('done');
  const outputs = (await recordingRows()).find((r) => r.id === recordingId)!.outputs ?? [];
  expect(outputs[0]?.kind, 'download index 0 is the combined file').toBe('combined');

  // 7. A's chat page offers the downloads.
  await pageA.goto(`/chats/c/${conv}`);
  const downloads = pageA.getByTestId('call-recording-entry');
  await expect(downloads).toBeVisible({ timeout: 60_000 });
  await expect(downloads.getByRole('button', { name: COPY.downloadVideo })).toBeVisible();
  await downloads.getByTestId('call-recording-download').click();
  await expect(pageA.getByTestId('call-recording-separate').getByRole('menuitem')).toHaveCount(2);
  await pageA.keyboard.press('Escape');

  // B, a participant who did not start it, is offered the same downloads and may sign one too.
  await pageB.goto(`/chats/c/${conv}`);
  const downloadsB = pageB.getByTestId('call-recording-entry');
  await expect(downloadsB).toBeVisible({ timeout: 60_000 });
  await expect(downloadsB.getByRole('button', { name: COPY.downloadVideo })).toBeVisible();
  await downloadsB.getByTestId('call-recording-download').click();
  await expect(pageB.getByTestId('call-recording-separate').getByRole('menuitem')).toHaveCount(2);
  await pageB.keyboard.press('Escape');
  const signedB = await signIn(B);
  const { data: signedForB, error: signErrB } = await signedB.client.functions.invoke('call-recording', {
    body: { mode: 'sign-download', recording_id: recordingId, index: 0 },
  });
  expect(signErrB, 'sign-download as B succeeded').toBeNull();
  const fileB = await fetch((signedForB as { url: string }).url, { headers: { Range: 'bytes=0-1023' } });
  expect([200, 206]).toContain(fileB.status);

  // Sign index 0 as A (user JWT), the way src/app/data/call-recordings.ts does, and fetch the file.
  const signedA = await signIn(A);
  const { data: signed, error: signErr } = await signedA.client.functions.invoke('call-recording', {
    body: { mode: 'sign-download', recording_id: recordingId, index: 0 },
  });
  expect(signErr, 'sign-download succeeded').toBeNull();
  const url = (signed as { url?: string } | null)?.url;
  expect(typeof url).toBe('string');
  const file = await fetch(url!);
  expect(file.status).toBe(200);
  expect(file.headers.get('content-type') ?? '').toContain('video/mp4');
  const bytes = Buffer.from(await file.arrayBuffer());
  expect(bytes.length).toBeGreaterThan(100_000);
  mkdirSync(OUT_DIR, { recursive: true });
  const path = `${OUT_DIR}/combined.mp4`;
  writeFileSync(path, bytes);

  const probe = spawnSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', path], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) {
    test.info().annotations.push({ type: 'ffprobe', description: 'ffprobe not available or failed; stream and duration checks skipped' });
  } else {
    const info = JSON.parse(probe.stdout) as { streams: Array<{ codec_type: string }>; format: { duration?: string } };
    expect(info.streams.filter((s) => s.codec_type === 'video')).toHaveLength(1);
    const seconds = Number(info.format.duration);
    expect(seconds).toBeGreaterThanOrEqual(15);
    expect(seconds).toBeLessThanOrEqual(40);
  }
  expect(consoleErrors.filter((e) => !/fetch failed|favicon/i.test(e))).toEqual([]);
});

test('Stop during the 3 s countdown cancels at once with no dialog, and nothing is recorded or listed', async () => {
  test.setTimeout(4 * 60_000);
  const before = (await recordingRows()).map((r) => r.id);
  await pageA.goto(`/chats/c/${conv}`);
  await expect(pageA.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });
  await joinCall(pageA);
  await startRecordingAsA();
  // The countdown notice: "<A> started recording" with a Stop that cancels.
  await expect(pill(pageA).getByTestId('call-recording-pill-label')).toHaveText(COPY.startedBy(A.name), { timeout: 20_000 });
  await expect(pageA.getByTestId('call-recording-countdown')).toBeVisible();
  await pressPillStop(pageA);
  await expect(pageA.getByTestId('record-stop-dialog')).toHaveCount(0);
  await expect(pill(pageA)).toHaveCount(0, { timeout: 10_000 });
  // Stays gone past the end of the countdown: nothing started recording.
  await sleep(4_000);
  await expect(pill(pageA)).toHaveCount(0);

  // The spec: "nothing is recorded and nothing is listed". The new recording has no device segments and is discarded.
  const rows = (await recordingRows()).filter((r) => !before.includes(r.id));
  expect(rows.length, 'the cancelled start made at most one row').toBeLessThanOrEqual(1);
  for (const r of rows) {
    expect(r.combine_state).toBe('discarded');
    const { data: spans } = await supabaseAdmin.from('call_recording_spans').select('span').eq('recording_id', r.id);
    expect(spans ?? [], 'no span was started').toHaveLength(0);
    expect(r.outputs ?? [], 'no output').toHaveLength(0);
  }
  // Not listed: leave, reload the chat; the call line offers only the first recording's downloads, and nothing "arriving".
  await leaveCall(pageA);
  await pageA.goto(`/chats/c/${conv}`);
  await expect(pageA.getByTestId('call-recording-entry')).toHaveCount(1, { timeout: 30_000 });
  await expect(pageA.getByTestId('call-recording-arriving')).toHaveCount(0);
  await expect(pageA.getByTestId('call-recording-processing')).toHaveCount(0);
});
