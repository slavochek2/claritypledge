/**
 * @file p1857-round12.spec.ts
 * @description P1857 round 12 (founder's look at round 11, 2026-12-23): the walk of D128 to D132 in one real meeting on TEST.
 * Two people, one on a phone and one on a computer, then a third who comes in during their round and watches it on a phone.
 * The pictures are for a separate reviewer and go to test-results/p1857-round12-walk (git-ignored). No model runs: one spoken
 * line is written to the room, and a draft's run is answered here.
 *
 * Run: npx playwright test --project=chromium e2e/p1857-round12.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, type Page } from '@playwright/test';
import { DESKTOP, FAKE, NARROW, PHONE, STEP, ask, boxOf, fits, isFilled, makeWalk, notice, oneFilled, rate, size, tiles, toTen, visible, wholePressable, type Size, type Walk } from './helpers/p1857-walk';
import { confirmStart } from './helpers/confirm-start';
import { RUN, ok } from './helpers/test-chat';
import { supabaseAdmin as admin } from './helpers/supabase-admin';

const TALL: Size = { width: 390, height: 844 };
const WATCHER_SIZES: Size[] = [NARROW, { width: 370, height: 674 }, PHONE, TALL];
const CALL_BUTTONS = ['chat-call-mute', 'chat-call-camera', 'call-chat', 'call-more', 'chat-call-leave'];
const ONLY_YOU = 'Only you see this';
/** The live read comes every 15 s. */
const READ = 45_000;

test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: STEP, launchOptions: { args: FAKE } });
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });

let w: Walk;
let max: Page; // the host, on a computer
let kon: Page; // on a phone
let kim: Page; // comes in later and watches

const clarify = (p: Page) => p.locator('[data-testid="call-transcribe"]:visible, [data-testid="call-clarify"]:visible').first();
const question = (p: Page) => p.getByTestId('transcribe-start-dialog');
const started = (p: Page) => visible(p, 'call-transcribing-notice');
const rooms = async () => (await ok<{ id: string }[]>(admin.from('transcribe_rooms').select('id').eq('conversation_id', w.conv), 'rooms')).length;
const mirrorTab = (p: Page) => visible(p, 'call-mirror-tab');

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  w = await makeWalk('p1857-round12', browser, { max: `Maximiliana Example ${RUN}`, kon: `Konstantinos Example ${RUN}`, kim: `Kim Example ${RUN}` });
});
test.afterAll(async () => { test.setTimeout(240_000); await w?.cleanup(); });
// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, info) => { if (info.status !== info.expectedStatus) await w.failedShots(); });

test('smoke, D128: nobody transcribes: Clarify and More ask first, on a phone and a computer; Cancel starts nothing and opens nothing', async () => {
  max = await w.start('max', DESKTOP);
  // Why an automatic join of the transcript failed, when it does (D85 then offers Join).
  max.on('console', (m) => { if (/\[calls\]|transcri/i.test(m.text()) && m.type() !== 'log') console.log(`host: ${m.text().slice(0, 300)}`); });
  kon = await w.join('kon', max, PHONE);
  for (const p of [max, kon]) {
    if ((await ask(p).innerText()).includes('Review principle')) {
      await ask(p).click();
      await p.getByTestId('principle-opt-in-yes').click();
      await expect(p.getByTestId('in-call-principle-overlay')).toHaveCount(0);
    }
    await expect(clarify(p)).toHaveText('Clarify', { timeout: STEP });
  }
  await clarify(kon).click();
  await expect(question(kon)).toContainText('Start AI transcription for everyone?', { timeout: STEP });
  await expect(question(kon)).toContainText('Everyone in the call is told. Ask them before you start.');
  for (const s of [NARROW, PHONE]) {
    await size(kon, s);
    for (const id of ['transcribe-start-cancel', 'transcribe-start-confirm']) await wholePressable(kon.getByTestId(id), `D128 ${s.width}: ${id}`);
    await fits(kon, `D128 ${s.width}`);
    await w.shot(kon, `10-question-${s.width}`);
  }
  await kon.getByTestId('transcribe-start-cancel').click();
  await expect(question(kon)).toHaveCount(0);
  await expect(mirrorTab(kon), 'Cancel: Your Mirror does not open').toHaveCount(0);

  await kon.getByTestId('call-more').click();
  await kon.getByTestId('more-transcription').click();
  await expect(question(kon), 'More > Transcription asks too').toBeVisible({ timeout: STEP });
  await kon.getByTestId('transcribe-start-cancel').click();
  await expect(question(kon)).toHaveCount(0);
  await expect(kon.getByTestId('call-more-menu'), 'Cancel leaves you where you were: in More').toBeVisible();
  await kon.keyboard.press('Escape');
  await expect(kon.getByTestId('call-more-menu')).toHaveCount(0);

  await clarify(max).click();
  await expect(question(max)).toBeVisible({ timeout: STEP });
  await w.shot(max, '10-question-1280');
  await max.keyboard.press('Escape');
  await expect(question(max)).toHaveCount(0);
  await expect(mirrorTab(max)).toHaveCount(0);
  expect(await rooms(), 'nothing was started').toBe(0);
});

test('D128: one starts while the other\'s question is open: Start opens Your Mirror, the other\'s question closes by itself, and only the other is told', async () => {
  await clarify(max).click();
  await expect(question(max)).toBeVisible({ timeout: STEP });
  await clarify(kon).click();
  await confirmStart(kon);
  await expect(mirrorTab(kon), 'Start opens Your Mirror').toBeVisible({ timeout: STEP });
  await expect(visible(kon, 'call-mirror-listening')).toBeVisible({ timeout: 40_000 });
  // D129: nothing to list yet: the words stand at the top of the explanation.
  await expect(visible(kon, 'call-mirror-listening').locator('> :first-child')).toHaveText(ONLY_YOU);
  await expect(kon.getByTestId('call-mirror-line')).toHaveCount(0);

  await expect(started(max)).toHaveText('Konstantinos started AI transcription', { timeout: READ });
  expect((await boxOf(started(max))).y, 'at the top, with the other notices').toBeLessThan(140);
  for (const [s, name] of [[DESKTOP, '1280'], [PHONE, '375'], [NARROW, '320']] as const) {
    await size(max, s);
    await started(max).hover(); // it stays while the pointer rests on it
    await fits(max, `D128 the notice ${name}`);
    await max.screenshot({ path: `${w.shots}/11-started-notice-${name}.png` });
  }
  await size(max, DESKTOP);
  await expect(question(max), 'the other question closed by itself').toHaveCount(0);
  await expect(mirrorTab(max), 'and opened nothing').toHaveCount(0);
  await expect(started(kon), 'the one who started is not told').toHaveCount(0);
  expect(await rooms(), 'one transcript').toBe(1);
  for (const [s, name] of [[NARROW, '320'], [PHONE, '375']] as const) { await size(kon, s); await w.shot(kon, `12-mirror-empty-${name}`); }
});

test('D129: "Only you see this" is the first thing in the list and in a thread, and scrolls away with it', async () => {
  // A draft's run is answered here (no model); "is Clarify on?" goes to the server.
  await kon.route('**/functions/v1/clarify-draft', (r) => (r.request().postData()?.includes('draft_id') ? r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }) : r.continue()));
  const room = await ok<{ id: string }>(admin.from('transcribe_rooms').select('id').eq('conversation_id', w.conv).is('ended_at', null).single(), 'room');
  const seat = await ok<{ id: string }>(admin.from('transcribe_room_members').select('id').eq('room_id', room.id).eq('profile_id', w.people.kon!.user.id).single(), 'seat');
  await ok(admin.from('transcribe_messages').insert({ room_id: room.id, member_id: seat.id, text: 'I think we should hire before we cut the budget', spoken_at: new Date().toISOString() }), 'line');
  await visible(kon, 'mirror-clarify').click({ timeout: 40_000 });
  await expect(mirrorTab(kon).getByText(/^Recording · up to/)).toBeVisible({ timeout: 30_000 });
  await ok(admin.from('clarify_drafts').update({ state: 'failed', error_code: 'e2e' }).eq('owner_id', w.people.kon!.user.id).in('state', ['queued', 'running']), 'finish drafts');

  /** Where the words stand: once, inside the part that scrolls, over everything else in it, and gone once it is scrolled. */
  const goesWithTheList = async (what: string) => {
    const words = mirrorTab(kon).getByText(ONLY_YOU);
    await expect(words, what).toHaveCount(1);
    const seen = await words.evaluate((e) => {
      let box: HTMLElement | null = e.parentElement;
      while (box && getComputedStyle(box).overflowY !== 'auto' && getComputedStyle(box).overflowY !== 'scroll') box = box.parentElement;
      if (!box) return null;
      box.scrollTop = 0;
      const mine = e.getBoundingClientRect();
      const first = [...box.querySelectorAll('*')].filter((o) => !o.contains(e) && !e.contains(o) && o.childElementCount === 0 && (o.textContent ?? '').trim() && o.getBoundingClientRect().height > 1).map((o) => o.getBoundingClientRect().top);
      const over = first.every((top) => top >= mine.bottom - 1);
      // Made low enough to scroll, whatever it holds.
      const was = box.style.maxHeight;
      box.style.maxHeight = `${Math.max(40, box.firstElementChild!.getBoundingClientRect().height - 60)}px`;
      box.scrollTop = 60;
      const away = e.getBoundingClientRect().top < mine.top - 20;
      box.style.maxHeight = was;
      box.scrollTop = 0;
      return { over, away };
    });
    expect(seen, what).toEqual({ over: true, away: true });
  };
  await goesWithTheList('the open thread');
  for (const s of [NARROW, PHONE, DESKTOP]) { await size(kon, s); await w.shot(kon, `13-mirror-thread-${s.width}`); }
  await size(kon, PHONE);
  await size(kon, NARROW);
  await wholePressable(visible(kon, 'thread-back'), 'D129 320: the way back');
  await size(kon, PHONE);
  await visible(kon, 'thread-back').click();
  await expect(mirrorTab(kon).getByTestId('call-mirror-threads')).toBeVisible({ timeout: STEP });
  await expect(kon.getByTestId('call-mirror-line'), 'the list has no fixed row').toHaveCount(0);
  await goesWithTheList('the list');
  for (const s of [NARROW, PHONE, DESKTOP]) { await size(kon, s); await w.shot(kon, `13-mirror-list-${s.width}`); }
  await size(kon, PHONE);
  await kon.locator('[data-testid="call-chat-close"]:visible').click();
});

test('D130: a guest waits while the host gives a number: Admit and Submit are both filled, and nothing changes colour', async () => {
  // The host joins the transcript by themself; where that failed once, Join is offered and is the one filled button (D85), so
  // a button that comes after it is blue-bordered (D110). It is not what this test is about: pressed, it goes.
  const join = max.getByTestId('call-live-session').getByRole('button');
  await expect(visible(max, 'call-clarify').or(join).first()).toBeVisible({ timeout: READ });
  if (await join.isVisible()) await join.click();
  await expect(join).toHaveCount(0, { timeout: READ });
  await ask(max).click();
  await visible(max, 'listening-draft-ask').click();
  await notice(kon).getByTestId('listening-accept').click();
  const submit = max.locator('[data-testid$="-rating-card"]:visible').getByRole('button', { name: 'Submit' });
  await expect(submit).toBeVisible({ timeout: STEP });
  kim = await w.open('kim', `/m/${w.code}`, PHONE);
  await kim.getByRole('button', { name: 'Ask to join' }).click({ timeout: 60_000 });
  const popup = max.getByTestId('meeting-waiting-popup');
  const admit = popup.getByRole('button', { name: 'Admit' });
  await expect(admit).toBeVisible({ timeout: 60_000 });
  for (const s of [DESKTOP, PHONE, NARROW]) {
    await size(max, s);
    await expect(submit).toBeVisible({ timeout: STEP });
    await expect.poll(() => isFilled(admit), { message: `D130 ${s.width}: Admit is filled` }).toBe(true);
    await expect.poll(() => isFilled(submit), { message: `D130 ${s.width}: Submit keeps its fill` }).toBe(true);
    await wholePressable(admit, `D130 ${s.width}`);
    await oneFilled(max, `D130 ${s.width}: one other filled button at most`);
    await w.shot(max, `20-admit-and-submit-${s.width}`);
  }
  await size(max, DESKTOP);
  await admit.click();
  await expect(kim.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
});

/** D132 at every phone size: the sheet ends where the call's buttons begin, all five can be pressed, and the pair stays in view. */
async function overTheButtons(step: string, picture: string) {
  const sheet = kim.getByTestId('call-mobile-drawer');
  for (const s of WATCHER_SIZES) {
    await size(kim, s);
    const when = `D132 ${step}, ${s.width}x${s.height}`;
    for (const id of CALL_BUTTONS) await wholePressable(kim.getByTestId(id), `${when}: ${id}`);
    await expect.poll(async () => { const b = await boxOf(sheet); return b.y + b.height - (await boxOf(kim.getByTestId('call-controls-bar'))).y; }, { message: `${when}: over the buttons` }).toBeLessThanOrEqual(1);
    // Polled: the pictures follow the sheet's height a moment later. Both have to be there: none on screen is not "in view".
    const inView = async () => {
      const top = (await boxOf(sheet)).y;
      return (await tiles(kim)).slice(0, 2).map((t) => (t.h < 71 ? `${Math.round(t.h)} px high` : t.y + t.h > top + 1 ? 'under the sheet' : 'in view'));
    };
    await expect.poll(inView, { message: `${when}: each of the pair at least 72 px high, above the sheet`, timeout: STEP }).toEqual(['in view', 'in view']);
    await fits(kim, when);
    await w.shot(kim, `${picture}-${s.width}x${s.height}`);
    // Coming in, the pictures and the transcript's line arrive one after the other: it settles by itself, with no resize.
    await expect.poll(inView, { message: `${when}: still, after the picture was taken` }).toEqual(['in view', 'in view']);
  }
}

test('D132, D128: the watcher\'s sheet stands above the call\'s buttons, which all work; coming in later they are not told who started', async () => {
  await expect(kim.getByTestId('call-round-line')).toBeVisible({ timeout: STEP });
  await kim.getByTestId('call-see-round').click();
  const sheet = kim.getByTestId('call-mobile-drawer');
  await expect(sheet).toBeVisible({ timeout: STEP });
  await expect(kim.getByTestId('call-screen').getByText('Connecting...')).toHaveCount(0, { timeout: READ });
  await expect(visible(kim, 'call-activity').or(kim.getByTestId('call-live-session')).first()).toBeVisible({ timeout: READ });
  await overTheButtons('waiting for a number', '30-watcher-sheet');
  // They work with the sheet open.
  await size(kim, PHONE);
  await kim.getByTestId('chat-call-mute').click();
  await expect(kim.getByTestId('chat-call-mute')).toHaveAccessibleName(/^Unmute/, { timeout: STEP });
  await kim.getByTestId('call-more').click();
  await expect(kim.getByTestId('call-more-menu')).toBeVisible({ timeout: STEP });
  await kim.keyboard.press('Escape');
  await expect(started(kim), 'D128: whoever comes in later is not told').toHaveCount(0);
});

test('D131: the watcher\'s own small picture has no name and no mark, the muted microphone shows; More has "Review principle", on a phone and a computer', async () => {
  await size(kim, TALL); // a phone has the strip from 720 px high (D116)
  if (await kim.getByTestId('call-mobile-drawer').isVisible()) await kim.getByTestId('call-mobile-drawer').getByTestId('listening-panel-close').click();
  const strip = kim.locator('[data-testid="call-strip"]:visible');
  await expect(strip.getByTestId('call-tile')).toHaveCount(1, { timeout: STEP });
  await expect(strip.getByTestId('call-tile-name')).toHaveCount(0);
  await expect(strip.getByTestId('tile-review-principle')).toHaveCount(0);
  await expect(strip.getByTestId('call-tile-muted')).toBeVisible();
  await w.shot(kim, '40-own-small-picture-390');
  for (const s of [NARROW, PHONE, DESKTOP]) {
    await size(kim, s);
    await kim.getByTestId('call-more').click();
    const row = kim.getByTestId('more-review-principle');
    await expect(row).toHaveText('Review principle', { timeout: STEP });
    await w.shot(kim, `41-more-${s.width}`);
    await row.click();
    await expect(kim.getByTestId('call-more-menu')).toHaveCount(0);
    await expect(kim.getByTestId('in-call-principle-overlay')).toBeVisible({ timeout: STEP });
    await kim.keyboard.press('Escape');
    await expect(kim.getByTestId('in-call-principle-overlay')).toHaveCount(0, { timeout: STEP });
  }
  // A computer's strip keeps the name and the mark.
  await expect(strip.getByTestId('tile-review-principle')).toHaveCount(1);
  await w.shot(kim, '42-own-picture-1280');
});

test('D132: the same once both answered and at 10/10; then the call ends and nothing crashed', async () => {
  await size(kim, PHONE);
  await kim.getByTestId('call-see-round').click();
  await expect(kim.getByTestId('call-mobile-drawer')).toBeVisible({ timeout: STEP });
  await rate(max, 'speaker', 1);
  await rate(kon, 'listener', 2);
  await expect(visible(kim, 'listening-shared-understanding')).toContainText('/10', { timeout: STEP });
  await overTheButtons('both answered', '31-watcher-both-answered');
  for (const p of [max, kon]) await toTen(p);
  await expect(visible(kon, 'listening-end-round-main')).toBeVisible({ timeout: STEP });
  await expect(visible(kim, 'listening-shared-understanding').or(visible(kim, 'listening-good-news')).first()).toContainText('10', { timeout: STEP });
  await overTheButtons('10/10', '32-watcher-ten');
  for (const p of [kim, kon, max]) await p.getByTestId('chat-call-leave').click();
  expect(w.crashes).toEqual([]);
});
