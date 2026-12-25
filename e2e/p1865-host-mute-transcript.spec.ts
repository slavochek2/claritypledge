/**
 * @file p1865-host-mute-transcript.spec.ts
 * @description P1865: while the host has muted a person, that person's speech reaches no transcript, and after they unmute
 * themselves it does again. Real call on TEST: the host in a browser whose microphone is a tone, the speaker in a browser
 * whose microphone loops a spoken script (macOS `say`). The control is the same speaker before the mute: their words must
 * reach the transcript first, or the "nothing while muted" half proves nothing.
 *
 * Opt-in (a few real call-engine participant-minutes and transcription runs):
 *   P1865_LIVE=1 E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1865-host-mute-transcript.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { RUN, ok, signIn, purgeChatFor } from './helpers/test-chat';
import { confirmStart } from './helpers/confirm-start';
import { writeSpeechWav } from './helpers/p1688-proof';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';

test.use({ trace: 'off', video: 'off', screenshot: 'off', launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] } });
test.describe.configure({ mode: 'serial', retries: 0, timeout: 300_000 });
test.skip(process.env.P1865_LIVE !== '1', 'opt-in: spends real call-engine participant-minutes (P1865_LIVE=1)');

let H: TestUser;
let S: TestUser;
let conv = '';
let code = '';
let wav = '';
let speech: Browser | undefined;
const contexts: BrowserContext[] = [];
let pageH: Page;
let pageS: Page;
let seat = '';

async function openIn(browser: Browser, user: TestUser, at: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone', 'camera'] });
  contexts.push(context);
  const page = await context.newPage();
  await setTestSession(page, user.email);
  await page.goto(at);
  return page;
}

/** The server's clock now, from its own Date header (1 s resolution), so moments compare with server-written times. */
async function serverNow(): Promise<number> {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/`, { method: 'HEAD', headers: { apikey: process.env.VITE_SUPABASE_ANON_KEY ?? '' } });
  const d = r.headers.get('date');
  if (!d) throw new Error('the server sent no Date header');
  return Date.parse(d);
}

/** The speaker's transcript lines written after a moment, from the server's own rows. */
async function linesAfter(at: number): Promise<string[]> {
  if (!seat) return [];
  const { data, error } = await supabaseAdmin.from('transcribe_messages').select('text, spoken_at, created_at').eq('member_id', seat).gte('created_at', new Date(at).toISOString());
  if (error) throw new Error(`lines: ${error.message}`);
  return (data ?? []).map((r) => String(r.text)).filter((t) => t.trim().length > 0);
}

test.beforeAll(async ({ playwright }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) throw new Error('p1865: not the TEST server; refusing to run');
  wav = writeSpeechWav();
  speech = await playwright.chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`] });
  H = await createTestUser({ name: `Hostmt${RUN} Tester` });
  S = await createTestUser({ name: `Speaker${RUN} Tester` });
  const r = await ok<{ conversation_id: string; code: string }>((await signIn(H)).client.rpc('circle_create', {}), 'circle_create');
  conv = r.conversation_id;
  code = r.code;
  await ok(supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv).select('id'), 'switch on');
  await ok(supabaseAdmin.from('chat_call_allow').insert([{ user_id: H.user.id }, { user_id: S.user.id }]).select('user_id'), 'allow');
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  await speech?.close().catch(() => undefined);
  if (wav) fs.rmSync(path.dirname(wav), { recursive: true, force: true });
  const ids = [H, S].filter(Boolean).map((u) => u.user.id);
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
    await supabaseAdmin.from('transcribe_rooms').delete().eq('conversation_id', conv);
  }
  if (ids.length) {
    await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
    await supabaseAdmin.from('plan_exempt').delete().in('user_id', ids);
    await supabaseAdmin.from('clarity_sessions').delete().in('creator_profile_id', ids);
    await purgeChatFor(ids, conv ? [conv] : []);
    await deleteTestUsers(ids).catch(() => undefined);
  }
});

test('smoke: host and speaker in the call, transcription on, the speaker is transcribed (the control)', async ({ browser }) => {
  pageH = await openIn(browser, H, `/chats/c/${conv}`);
  await pageH.getByTestId('chat-call-control').click({ timeout: 30_000 });
  await expect(pageH.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  pageS = await openIn(speech!, S, `/m/${code}`);
  await pageS.getByRole('button', { name: 'Ask to join' }).click({ timeout: 30_000 });
  await pageH.getByTestId('call-people').click();
  await pageH.getByTestId('call-waiting-section').getByRole('button', { name: 'Admit', exact: true }).click({ timeout: 30_000 });
  await expect(pageS.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await pageH.getByTestId('call-people-close').click();
  await pageH.getByTestId('call-transcribe').click();
  await confirmStart(pageH);
  await expect(pageS.getByTestId('call-transcribe-pill-status')).toHaveText('Transcribing', { timeout: 60_000 });
  const room = await supabaseAdmin.from('transcribe_rooms').select('id').eq('conversation_id', conv).is('ended_at', null).single();
  if (room.error) throw new Error(`room: ${room.error.message}`);
  await expect.poll(async () => {
    const m = await supabaseAdmin.from('transcribe_room_members').select('id').eq('room_id', room.data.id).eq('profile_id', S.user.id).maybeSingle();
    seat = m.data?.id ?? '';
    return seat;
  }, { timeout: 60_000 }).not.toBe('');
  const from = (await serverNow()) - 5_000;
  await expect.poll(() => linesAfter(from).then((l) => l.length), { timeout: 90_000, intervals: [3_000] }).toBeGreaterThan(0);
});

test('muted by the host: none of their speech reaches the transcript; after they unmute, it does again', async () => {
  await pageH.getByTestId('call-people').click();
  const r = pageH.getByTestId('call-people-row').filter({ hasText: `Speaker${RUN}` });
  await r.getByTestId('host-mute-one').click({ timeout: 30_000 });
  await pageH.getByTestId('host-confirm').getByRole('button', { name: 'Mute', exact: true }).click();
  await expect(pageS.getByTestId('call-host-muted')).toBeVisible({ timeout: 20_000 });
  // A slice already on its way when the mute landed may still be written: give it 15 s, then watch for 45 s.
  await pageS.waitForTimeout(15_000);
  const quietFrom = (await serverNow()) - 1_000; // header time is rounded down: never later than now
  await pageS.waitForTimeout(45_000);
  expect(await linesAfter(quietFrom), 'transcript lines from the speaker while host-muted').toEqual([]);
  // Still muted: a slice from the window above that is written late lands here, and is caught too.
  await pageS.waitForTimeout(15_000);
  expect(await linesAfter(quietFrom), 'transcript lines from the muted stretch, written late').toEqual([]);

  await pageS.getByRole('button', { name: 'Unmute', exact: true }).first().click();
  await expect(pageS.getByTestId('call-host-muted')).toHaveCount(0, { timeout: 20_000 });
  const back = (await serverNow()) + 1_000; // never earlier than the unmute
  await expect.poll(() => linesAfter(back).then((l) => l.length), { timeout: 90_000, intervals: [3_000] }).toBeGreaterThan(0);
});

/** Loudness (RMS of 16-bit samples, 0..1) of each whole second of a media file's sound. */
function loudnessPerSecond(file: string): number[] {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], { maxBuffer: 256 * 1024 * 1024 });
  const out: number[] = [];
  for (let s = 0; (s + 1) * 32_000 <= raw.length; s += 1) {
    let sum = 0;
    for (let i = s * 32_000; i < (s + 1) * 32_000; i += 2) { const v = raw.readInt16LE(i) / 32768; sum += v * v; }
    out.push(Math.sqrt(sum / 16_000));
  }
  return out;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

test('muted by the host: the speaker\'s own recorded track is silent for the muted stretch, loud before and after', async () => {
  test.setTimeout(30 * 60_000);
  await ok(supabaseAdmin.from('plan_exempt').insert({ user_id: H.user.id }).select('user_id'), 'no plan limits');
  // The host starts a studio recording (the transcription box in its panel left as it is).
  await pageH.getByTestId('call-more').click();
  await pageH.getByTestId('call-more-record').click();
  await pageH.getByTestId('record-panel').getByTestId('record-panel-start').click();
  await pageH.getByTestId('record-start-confirm').click();
  await expect(pageH.getByTestId('call-recording-pill').getByTestId('call-recording-pill-label')).toHaveText('Recording', { timeout: 30_000 });
  const rec = await supabaseAdmin.from('call_recordings').select('id').eq('conversation_id', conv).order('started_at', { ascending: false }).limit(1).single();
  if (rec.error) throw new Error(`recording: ${rec.error.message}`);
  const recordingId = rec.data.id as string;

  await pageS.waitForTimeout(15_000); // speaking
  if (!(await pageH.getByTestId('call-people-panel').isVisible())) await pageH.getByTestId('call-people').click();
  await pageH.getByTestId('call-people-row').filter({ hasText: `Speaker${RUN}` }).getByTestId('host-mute-one').click({ timeout: 30_000 });
  await pageH.getByTestId('host-confirm').getByRole('button', { name: 'Mute', exact: true }).click();
  await expect(pageS.getByTestId('call-host-muted')).toBeVisible({ timeout: 20_000 });
  const mutedAt = await serverNow();
  await pageS.waitForTimeout(30_000); // host-muted
  await pageS.getByRole('button', { name: 'Unmute', exact: true }).first().click();
  await expect(pageS.getByTestId('call-host-muted')).toHaveCount(0, { timeout: 20_000 });
  const unmutedAt = await serverNow();
  await pageS.waitForTimeout(15_000); // speaking again

  const stop = pageH.getByTestId('call-recording-pill').getByTestId('call-recording-stop');
  await expect(async () => {
    if ((await pageH.getByTestId('call-activity').getAttribute('data-shrunk')) === 'true' && !(await stop.isVisible())) await pageH.getByTestId('call-activity-toggle').click({ timeout: 2_000 });
    await stop.click({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await pageH.getByTestId('record-stop-confirm').click();
  // The speaker's browser has the stop before anyone leaves, so its last piece is sent.
  await expect(pageS.getByTestId('call-recording-pill')).toHaveCount(0, { timeout: 30_000 });
  for (const p of [pageH, pageS]) {
    await p.getByTestId('chat-call-leave').click();
    await expect(p.getByTestId('call-screen')).toHaveAttribute('data-mode', 'left', { timeout: 20_000 });
  }
  // Everything uploaded, then the server's own minute check combines it.
  const deadline = Date.now() + 20 * 60_000;
  let outputs: Array<{ kind?: string; user_id?: string }> = [];
  let state = '';
  while (Date.now() < deadline) {
    const row = await supabaseAdmin.from('call_recordings').select('combine_state, outputs').eq('id', recordingId).single();
    state = (row.data?.combine_state as string) ?? '';
    outputs = (row.data?.outputs as typeof outputs) ?? [];
    if (state === 'done' || state === 'failed') break;
    await new Promise((r) => setTimeout(r, 10_000));
  }
  expect(state, 'combine finished').toBe('done');
  const index = outputs.findIndex((o) => o.kind === 'track' && o.user_id === S.user.id);
  expect(index, "the speaker's own track is listed").toBeGreaterThanOrEqual(0);
  const { data: signed, error: signErr } = await (await signIn(H)).client.functions.invoke('call-recording', { body: { mode: 'sign-download', recording_id: recordingId, index } });
  expect(signErr, 'sign-download').toBeNull();
  const file = await fetch((signed as { url: string }).url);
  expect(file.status).toBe(200);
  const local = path.join(path.dirname(wav), 'speaker-track');
  fs.writeFileSync(local, Buffer.from(await file.arrayBuffer()));
  const spans = await supabaseAdmin.from('call_recording_spans').select('started_server, span').eq('recording_id', recordingId).eq('user_id', S.user.id).eq('track', 'audio').order('span');
  if (spans.error) throw new Error(`spans: ${spans.error.message}`);
  expect(spans.data.length, 'the speaker has a recorded audio span').toBeGreaterThan(0);
  const start = Date.parse(spans.data[0].started_server as string);
  const level = loudnessPerSecond(local);
  const at = (t: number) => Math.max(0, Math.min(level.length, Math.floor((t - start) / 1000)));
  const c = (n: number) => Math.max(0, n); // a negative bound would count from the end of the file
  const before = level.slice(c(at(mutedAt) - 12), c(at(mutedAt) - 2));
  const muted = level.slice(c(at(mutedAt) + 5), c(at(unmutedAt) - 5));
  const after = level.slice(c(at(unmutedAt) + 3), c(at(unmutedAt) + 12));
  console.log(`P1865 recording: spans ${spans.data.length}, seconds ${level.length}, before ${mean(before).toFixed(4)}, muted ${mean(muted).toFixed(4)} (max ${Math.max(...muted).toFixed(4)}), after ${mean(after).toFixed(4)}`);
  expect(before.length, 'seconds before the mute in the file').toBeGreaterThan(5);
  expect(muted.length, 'seconds of the muted stretch in the file').toBeGreaterThan(15);
  expect(after.length, 'seconds after the unmute in the file').toBeGreaterThan(5);
  expect(mean(before), 'speech before the mute is recorded (the control)').toBeGreaterThan(0.01);
  expect(mean(after), 'speech after the unmute is recorded').toBeGreaterThan(0.01);
  expect(Math.max(...muted), 'no sound recorded while host-muted').toBeLessThan(0.003);
});
