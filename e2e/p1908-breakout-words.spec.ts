/**
 * @file p1908-breakout-words.spec.ts
 * @description P1908: spoken words end in the thread of the room they were said in. A real call on TEST with three people whose
 * microphones each loop a script of their own (macOS `say`), transcription on, two rooms, the host in the main call, and the
 * real cleanup afterwards. On the way: the call engine's own listing (as the sweep records it) has each person in one room, and
 * a draft left in a room's composer is still in that thread. About 12 participant-minutes and one cleanup. Opt-in:
 *   P1908_WORDS=1 E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1908-breakout-words.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { test, expect, type Browser, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { RUN, ok, signIn, purgeChatFor } from './helpers/test-chat';
import { confirmStart } from './helpers/confirm-start';
import { inRoom, openRooms } from './helpers/p1908-rooms';
import { writeSpeechWav } from './helpers/p1688-proof';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });
test.skip(process.env.P1908_WORDS !== '1', 'opt-in: spends real call-engine minutes and a transcript cleanup (P1908_WORDS=1)');

const SCRIPTS = {
  host: 'The gardener waters the tomatoes every morning before breakfast. Then the gardener sweeps the path beside the greenhouse.',
  one: 'The penguin walked slowly over the frozen harbour. A second penguin followed with a silver fish.',
  two: 'The violin was repaired by an old carpenter in the village. Every violin in his workshop had a number.',
};
type Who = keyof typeof SCRIPTS;
const OWN: Record<Who, RegExp> = { host: /gardener|tomato|greenhouse/i, one: /penguin|harbou?r/i, two: /violin|carpenter|workshop/i };
interface Person { u: TestUser; id: string; first: string; browser: Browser; page: Page }
const all = {} as Record<Who, Person>;
const wavs: string[] = [];
let conv = '';
let code = '';
let roots: string[] = [];

async function open(p: Person, at: string) {
  const context = await p.browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone', 'camera'] });
  p.page = await context.newPage();
  p.page.setDefaultTimeout(60_000);
  await setTestSession(p.page, p.u.email);
  await p.page.goto(at);
}
const host = () => all.host.page;


test.beforeAll(async ({ playwright }) => {
  test.setTimeout(180_000);
  if (!isTestProjectUrl(process.env.VITE_SUPABASE_URL ?? '')) throw new Error('p1908: not the TEST server; refusing to run');
  for (const who of Object.keys(SCRIPTS) as Who[]) {
    const wav = writeSpeechWav(`${SCRIPTS[who]} `.repeat(4)); // the helper wants a longer piece
    wavs.push(wav);
    const browser = await playwright.chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`] });
    const first = `W${who}${RUN}`;
    const u = await createTestUser({ name: `${first} Tester` });
    all[who] = { u, id: u.user.id, first, browser, page: undefined as unknown as Page };
  }
  const r = await ok<{ conversation_id: string; code: string }>((await signIn(all.host.u)).client.rpc('circle_create', {}), 'circle_create');
  [conv, code] = [r.conversation_id, r.code];
  await ok(supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv).select('id'), 'switch on');
  await ok(supabaseAdmin.from('chat_call_allow').insert(Object.values(all).map((p) => ({ user_id: p.id }))).select('user_id'), 'allow');
  await ok(supabaseAdmin.from('plan_exempt').insert({ user_id: all.host.id }).select('user_id'), 'premium');
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  for (const p of Object.values(all)) await p.browser.close().catch(() => undefined);
  for (const wav of wavs) fs.rmSync(path.dirname(wav), { recursive: true, force: true });
  const ids = Object.values(all).map((p) => p.id);
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
    await supabaseAdmin.from('transcribe_rooms').delete().eq('conversation_id', conv);
  }
  if (!ids.length) return;
  await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
  await supabaseAdmin.from('plan_exempt').delete().in('user_id', ids);
  await supabaseAdmin.from('clarity_sessions').delete().in('creator_profile_id', ids);
  await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids);
  await purgeChatFor(ids, conv ? [conv] : []);
  await deleteTestUsers(ids).catch(() => undefined);
});

test('smoke: three people in the call, transcription on, then two rooms', async () => {
  const { host: h, one, two } = all;
  await open(h, `/chats/c/${conv}`);
  await host().getByTestId('chat-call-control').click({ timeout: 30_000 });
  await expect(host().getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  for (const p of [one, two]) {
    await open(p, `/m/${code}`);
    await p.page.getByRole('button', { name: 'Ask to join' }).click({ timeout: 30_000 });
  }
  await host().getByTestId('call-people').click();
  await expect(host().getByTestId('call-waiting-row')).toHaveCount(2, { timeout: 30_000 });
  await host().getByTestId('call-waiting-section').getByRole('button', { name: 'Admit all' }).click();
  for (const p of [one, two]) await expect(p.page.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await host().getByTestId('call-people-close').click();
  await host().getByTestId('call-transcribe').click();
  await confirmStart(host());
  for (const p of [one, two]) await expect(p.page.getByTestId('call-transcribe-pill-status')).toHaveText('Transcribing', { timeout: 60_000 });
  await host().waitForTimeout(25_000); // words in the main call first

  await host().getByTestId('call-more').click();
  await host().getByTestId('more-breakouts').click();
  await host().getByTestId('breakout-set-up').click();
  for (const [i, p] of [one, two].entries()) {
    const add = host().getByTestId('breakout-plan-room').nth(i).getByTestId('breakout-add');
    if (await host().getByTestId('breakout-plan-room').nth(i).getByTestId('breakout-chip').filter({ hasText: p.first }).count()) continue;
    await add.fill(p.first);
    await add.press('Enter');
  }
  await host().getByTestId('breakout-save').click();
  for (const [i, p] of [one, two].entries()) {
    await p.page.getByTestId('breakout-invite-join').click({ timeout: 20_000 });
    await inRoom(p.page, `Breakout ${i + 1}`);
  }
});

test("the engine's own listing has each person in one room, the right one", async () => {
  const call = await ok<{ id: string; breakout: { rooms: { id: string; root: string }[] } }>(supabaseAdmin.from('chat_calls').select('id, breakout').eq('conversation_id', conv).is('ended_at', null).single(), 'call');
  roots = call.breakout.rooms.map((r) => r.root);
  const want = Object.fromEntries([[all.host.id, [null]], [all.one.id, [call.breakout.rooms[0].id]], [all.two.id, [call.breakout.rooms[1].id]]]);
  // One row per live connection the sweep found in the engine; the sweep runs once a minute.
  await expect.poll(async () => {
    const rows = await ok<{ user_id: string; room_id: string | null }[]>(supabaseAdmin.from('chat_call_seen').select('user_id, room_id').eq('call_id', call.id).is('gone_at', null), 'seen');
    return Object.fromEntries(Object.keys(want).map((id) => [id, rows.filter((r) => r.user_id === id).map((r) => r.room_id)]));
  }, { timeout: 150_000, intervals: [5_000] }).toEqual(want);
  const panel = host().getByTestId('call-sheet-breakouts');
  await expect(panel.getByTestId('breakout-room').nth(0)).toContainText(all.one.first);
  await expect(panel.getByTestId('breakout-room').nth(1)).toContainText(all.two.first);
});

/** The spoken lines the newest Clarify press of this person was given, with who said each. */
async function givenTo(who: Who): Promise<{ who: Who | undefined; text: string }[]> {
  const read = async () => (await ok<{ sent_ids: string[]; state: string }[]>(supabaseAdmin.from('clarify_drafts').select('sent_ids, state').eq('owner_id', all[who].id).order('created_at', { ascending: false }).limit(1), 'draft'))[0];
  await expect.poll(async () => (await read())?.sent_ids.length ?? 0, { timeout: 60_000 }).toBeGreaterThan(0);
  const { sent_ids: ids } = await read();
  const lines = await ok<{ text: string; member_id: string }[]>(supabaseAdmin.from('transcribe_messages').select('text, member_id').in('id', ids), 'lines');
  const seats = await ok<{ id: string; profile_id: string }[]>(supabaseAdmin.from('transcribe_room_members').select('id, profile_id').in('id', lines.map((l) => l.member_id)), 'seats');
  return lines.map((l) => ({ text: l.text, who: (Object.keys(SCRIPTS) as Who[]).find((w) => all[w].id === seats.find((x) => x.id === l.member_id)?.profile_id) }));
}

test('Clarify pressed in a room is given only what was said in that room, and in the main call only what was said there', async () => {
  await host().waitForTimeout(30_000); // live lines of all three places
  const spoken = await ok<{ text: string }[]>(supabaseAdmin.from('transcribe_messages').select('text, transcribe_rooms!inner(conversation_id)').eq('transcribe_rooms.conversation_id', conv), 'spoken');
  for (const who of Object.keys(OWN) as Who[]) expect(spoken.some((l) => OWN[who].test(l.text)), `control: ${who} is heard in the recording`).toBe(true);
  await all.one.page.getByTestId('call-clarify').click({ timeout: 30_000 });
  const inRed = await givenTo('one');
  await host().getByTestId('call-clarify').click({ timeout: 30_000 });
  const inMain = await givenTo('host');
  console.log(`P1908 clarify: room ${JSON.stringify(inRed.map((l) => [l.who, l.text.slice(0, 40)]))}; main ${JSON.stringify(inMain.map((l) => [l.who, l.text.slice(0, 40)]))}`);
  expect(new Set(inRed.map((l) => l.who))).toEqual(new Set(['one']));
  expect(inRed.map((l) => l.text).join(' ')).toMatch(OWN.one);
  expect(inMain.some((l) => l.who === 'host' && OWN.host.test(l.text))).toBe(true);
  // The others were in the main call too, before the rooms opened; nothing they said since is in it.
  const opened = (await ok<{ breakout: { opened_at: string } }>(supabaseAdmin.from('chat_calls').select('breakout').eq('conversation_id', conv).is('ended_at', null).single(), 'opened')).breakout.opened_at;
  const { sent_ids: ids } = (await ok<{ sent_ids: string[] }[]>(supabaseAdmin.from('clarify_drafts').select('sent_ids').eq('owner_id', all.host.id).order('created_at', { ascending: false }).limit(1), 'draft'))[0];
  const late = await ok<{ member_id: string }[]>(supabaseAdmin.from('transcribe_messages').select('member_id').in('id', ids).gt('spoken_at', new Date(Date.parse(opened) + 40_000).toISOString()), 'late lines');
  const mine = await ok<{ id: string }[]>(supabaseAdmin.from('transcribe_room_members').select('id').eq('profile_id', all.host.id), 'my seats');
  expect(late.filter((l) => !mine.some((x) => x.id === l.member_id))).toEqual([]);
});

test('a draft left in the room is still in that thread after the rooms close', async () => {
  const { one, two } = all;
  await one.page.getByTestId('call-tab-chat').click(); // Clarify left the panel on Your Mirror, and it stays on the tab it was left on (P1857 D57)
  await one.page.getByTestId('call-panel-breakout').getByTestId('composer').locator('textarea').fill(`unsent ${RUN}`);
  await openRooms(host()); // the host's own Clarify closed it: one panel at a time
  await host().getByTestId('breakout-close').click();
  await host().getByTestId('breakout-close-all').click();
  for (const p of [one, two]) await expect(p.page.getByTestId('breakout-back')).toBeVisible({ timeout: 45_000 });
  for (const p of [one, two]) await p.page.getByTestId('breakout-got-it').click(); // the dialog covers Leave
  await one.page.getByRole('button', { name: 'Unmute', exact: true }).first().click();
  await one.page.waitForTimeout(25_000); // words in the main call again
  for (const p of Object.values(all)) {
    await p.page.getByRole('button', { name: 'Leave', exact: true }).first().click();
    await expect(p.page.getByTestId('call-screen')).toHaveAttribute('data-mode', 'left', { timeout: 20_000 });
  }
  // Inside the app, as a press on the thread goes: a reload drops every unsent text in the app, rooms or not.
  await one.page.evaluate((at) => { history.pushState({}, '', at); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, `/chats/c/${conv}/t/${roots[0]}`);
  await expect(one.page.getByRole('textbox', { name: 'Reply in thread' }).last()).toHaveValue(`unsent ${RUN}`, { timeout: 20_000 });
});

test('after the cleanup every spoken line is in the thread of the room it was said in, and nowhere else', async () => {
  test.setTimeout(25 * 60_000);
  const jobs = async () => (await ok<{ status: string }[]>(supabaseAdmin.from('transcribe_round_clean_jobs').select('status').eq('conversation_id', conv), 'jobs')).map((j) => j.status);
  await expect.poll(async () => { const s = await jobs(); return s.length > 0 && s.every((x) => x === 'completed' || x === 'failed') ? s.join() : 'waiting'; }, { timeout: 22 * 60_000, intervals: [10_000] }).toMatch(/^completed/);
  const rows = await ok<{ author_id: string; body: string; thread_root_id: string }[]>(supabaseAdmin.from('chat_messages').select('author_id, body, thread_root_id').eq('conversation_id', conv).eq('is_transcription', true).order('created_at'), 'lines');
  const lines = (who: Who, at: string | 'main') => rows.filter((r) => r.author_id === all[who].id && (at === 'main' ? !roots.includes(r.thread_root_id) : r.thread_root_id === at)).map((r) => r.body);
  console.log(`P1908 words: ${(Object.keys(SCRIPTS) as Who[]).map((w) => `${w} main ${lines(w, 'main').length} r1 ${lines(w, roots[0]).length} r2 ${lines(w, roots[1]).length}`).join('; ')}`);
  expect(lines('one', roots[0]).join(' ')).toMatch(OWN.one);
  expect(lines('two', roots[1]).join(' ')).toMatch(OWN.two);
  expect(lines('host', 'main').join(' ')).toMatch(OWN.host);
  expect(lines('one', 'main').join(' ')).toMatch(OWN.one); // said before and after the rooms
  expect([lines('host', roots[0]), lines('host', roots[1]), lines('one', roots[1]), lines('two', roots[0])]).toEqual([[], [], [], []]);
  expect(rows.every((r) => r.thread_root_id)).toBe(true);
  for (const who of Object.keys(SCRIPTS) as Who[]) for (const other of Object.keys(SCRIPTS) as Who[]) if (who !== other) expect(rows.filter((r) => r.author_id === all[who].id).map((r) => r.body).join(' ')).not.toMatch(OWN[other]);
});
