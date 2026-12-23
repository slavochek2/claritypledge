/**
 * @file p1857-round9.spec.ts
 * @description P1857 round 9 (founder's look, 2026-12-22, second call): the walk of D110 to D118 in one real meeting on TEST that
 * grows from one person to five. Two people play a round on phones; a third comes in by the link in the middle of it, then two
 * more. The pictures are for a separate reviewer. They go to test-results/p1857-round9-walk (git-ignored). No model runs:
 * nothing is said, so AI transcription is started and stopped with no speech.
 *
 * Run: npx playwright test --project=chromium e2e/p1857-round9.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { DESKTOP, FAKE, NARROW, PHONE, STEP, ask, boxOf, fits, isFilled, makeWalk, notice, oneFilled, panelOf, rate, sheetOf, size, tiles, toTen, visible, wholePressable, type Size, type Walk } from './helpers/p1857-walk';
import { RUN } from './helpers/test-chat';
import { confirmStart } from './helpers/confirm-start';

const STORY = `The first line of this story is the harbour. ${'It took me weeks to see it clearly, and I told nobody, because I was not sure that it would hold once I was back at my desk. '.repeat(9)}The very last word is lighthouse.`;
const POINT = 'Listeners should have equal power to end a round rather than leaving control solely to the speaker, because a round that only one person can end is a lecture; the very last word is lighthouse.';
/** D115's sizes. */
const SIZES: Size[] = [NARROW, PHONE, { width: 384, height: 643 }, { width: 426, height: 725 }, { width: 375, height: 740 }, { width: 412, height: 780 }];
const WIDE_PHONE = SIZES[3]!;

test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: STEP, launchOptions: { args: FAKE } });
test.describe.configure({ mode: 'serial', retries: 0, timeout: 300_000 });

let w: Walk;
let max: Page; // the host and speaker
let kon: Page; // the listener
let kim: Page; // comes in during the round and watches it
let storyId = '';
let pointId = '';

const knock = (p: Page) => p.getByTestId('meeting-waiting-popup');
const transient = (p: Page, kind: string) => p.locator(`[data-call-notice="${kind}"]:visible`).first();
const lineOf = (round: string | Locator, p: Page) => (typeof round === 'string' ? visible(p, round) : round);

/** The look of a button: its fill, border, text colour, height and roundness. */
const lookOf = (l: Locator) => l.first().evaluate((e) => {
  const c = getComputedStyle(e);
  return { fill: c.backgroundColor, text: c.color, border: `${c.borderTopWidth} ${c.borderTopColor}`, round: c.borderTopLeftRadius, weight: c.fontWeight };
});

/** Records every change of a button's fill from now on. */
async function watchFill(l: Locator) {
  await l.first().evaluate((e) => {
    const w2 = window as unknown as { fills: string[] };
    w2.fills = [getComputedStyle(e).backgroundColor];
    const look = () => { if (!e.isConnected) return; const now = getComputedStyle(e).backgroundColor; if (now !== w2.fills.at(-1)) w2.fills.push(now); requestAnimationFrame(look); };
    look();
  });
  return () => l.page().evaluate(() => (window as unknown as { fills: string[] }).fills);
}

/** D115 at every size: the filled button whole and pressable, the pair in view with its instructions, and (D116) nobody hidden. */
async function everySize(p: Page, button: () => Locator, step: string, picture: string, people: number) {
  for (const s of SIZES) {
    await size(p, s);
    const when = `${step}, ${people} people, ${s.width}x${s.height}`;
    await wholePressable(button(), when);
    const sheet = await boxOf(sheetOf(p));
    const pair = (await tiles(p)).slice(0, 2);
    for (const t of pair) {
      expect(t.h, `${when}: each of the pair at least 72 px high`).toBeGreaterThanOrEqual(71);
      expect(t.y + t.h, `${when}: above the sheet`).toBeLessThanOrEqual(sheet.y + 1);
    }
    await expect(p.locator('[data-testid="role-card-job"]:visible'), `${when}: the role cards keep their full instruction`).toHaveCount(2);
    if (people > 2) await othersSeen(p, people - 2, when);
    await oneFilled(p, when);
    await fits(p, when);
    await w.shot(p, `${picture}-${people}p-${s.width}x${s.height}`);
  }
  await size(p, PHONE);
}

/** D116: everyone outside the pair shows, as the strip or, on a low phone, as the thin row; the first of them is on screen. */
async function othersSeen(p: Page, others: number, when: string) {
  const strip = p.locator('[data-testid="call-strip"]:visible [data-testid="call-tile"]');
  const thin = visible(p, 'call-thin-person');
  await expect.poll(async () => (await strip.count()) + (await thin.count()), { message: `${when}: nobody in the call is hidden (D116)`, timeout: STEP }).toBe(others);
  const first = (await thin.count()) ? thin.first() : strip.first();
  await expect(first, `${when}: and is on screen`).toBeInViewport({ ratio: 0.9 });
  if (await thin.count()) await expect(thin.first(), `${when}: a name for screen readers`).toHaveAccessibleName(/\S/);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  // D117: two long first names. The last two only make the call five.
  w = await makeWalk('p1857-round9', browser, { max: `Maximiliana Example ${RUN}`, kon: `Konstantinos Example ${RUN}`, kim: `Kim Example ${RUN}`, lee: `Lee Example ${RUN}`, mia: `Mia Example ${RUN}` });
  storyId = await w.story('max', STORY);
  pointId = await w.point(['max', 'kon'], POINT);
});
test.afterAll(async () => { test.setTimeout(240_000); await w?.cleanup(); });
// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, info) => { if (info.status !== info.expectedStatus) await w.failedShots(); });

test('smoke, D110: with no round Admit arrives filled; "Your meeting\'s ready" has a blue-bordered Add others and closes when the second person comes in', async () => {
  max = await w.start('max', DESKTOP);
  const ready = max.getByTestId('meeting-ready-card');
  await expect(ready).toBeVisible({ timeout: STEP });
  expect(await isFilled(ready.getByRole('button', { name: /Add others/ })), 'Add others is blue-bordered').toBe(false);
  await w.shot(max, '01-meeting-ready-1280');
  kon = await w.open('kon', `/m/${w.code}`, PHONE);
  await kon.getByRole('button', { name: 'Ask to join' }).click({ timeout: 60_000 });
  const admit = knock(max).getByRole('button', { name: 'Admit' });
  await expect(admit).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => isFilled(admit), { message: 'D110: Admit arrives filled with no round running' }).toBe(true);
  expect(await oneFilled(max, 'D130: Admit does not count'), 'D130').toHaveLength(0);
  await w.shot(max, '02-admit-filled-no-round-1280');
  await size(max, PHONE);
  await oneFilled(max, 'D110 Admit on a phone');
  // Alone, the picture runs on under the top bar: your own mark stands below the bar, not behind its arrow.
  const mark = await visible(max, 'tile-review-principle').boundingBox();
  const minimise = await visible(max, 'call-minimise').boundingBox();
  expect(mark!.y, 'your opt-in mark is under the top bar').toBeGreaterThanOrEqual(minimise!.y + minimise!.height);
  await w.shot(max, '02-admit-filled-no-round-375');
  await size(max, DESKTOP);
  await admit.click();
  await expect(kon.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
  await expect(ready, 'D110: the ready card closes by itself').toHaveCount(0, { timeout: STEP });
});

test('D113: someone joined: said at the top, one size, at least 8 seconds, longer while the pointer rests on it', async () => {
  const joined = transient(max, 'people');
  await expect(joined).toBeVisible({ timeout: STEP });
  const from = Date.now();
  await expect(joined).toContainText(/ joined$/);
  const box = await boxOf(joined);
  expect(box.y, 'at the top, under the header').toBeLessThan(140);
  await max.screenshot({ path: `${w.shots}/10-someone-joined-1280.png` });
  await joined.hover();
  await max.waitForTimeout(9_000);
  await expect(joined, 'it stays while the pointer rests on it').toBeVisible();
  await max.mouse.move(2, 2);
  await expect(joined, 'and goes once the pointer left').toHaveCount(0, { timeout: 12_000 });
  expect(Date.now() - from).toBeGreaterThan(9_000);
});

test('D114, D128: with live text off a press on "Clarify" asks, and Start starts it and opens Your Mirror, which says it is listening; the same name on the phone and the desktop', async () => {
  for (const p of [max, kon]) {
    if ((await ask(p).innerText()).includes('Review principle')) {
      await ask(p).click();
      await p.getByTestId('principle-opt-in-yes').click({ timeout: STEP });
      await expect(p.getByTestId('in-call-principle-overlay')).toHaveCount(0);
    }
    await expect(ask(p)).toHaveText('Request to listen', { timeout: STEP });
  }
  const clarify = (p: Page) => p.locator('[data-testid="call-transcribe"]:visible, [data-testid="call-clarify"]:visible').first();
  await expect(clarify(max), 'the desktop\'s name for it').toHaveText('Clarify', { timeout: STEP });
  await expect(clarify(kon), 'the phone\'s').toHaveText('Clarify', { timeout: STEP });
  for (const s of [NARROW, PHONE, WIDE_PHONE]) { await size(kon, s); await oneFilled(kon, `D114 before ${s.width}`); await w.shot(kon, `20-clarify-before-${s.width}`); }
  await w.shot(max, '20-clarify-before-1280');
  await size(kon, PHONE);
  await clarify(kon).click();
  await confirmStart(kon);
  await expect(visible(kon, 'call-mirror-listening'), 'started: it is listening').toBeVisible({ timeout: 40_000 });
  await expect(visible(kon, 'call-mirror-listening')).toContainText('everyone');
  for (const s of [NARROW, PHONE, WIDE_PHONE]) { await size(kon, s); await oneFilled(kon, `D114 listening ${s.width}`); await fits(kon, `D114 ${s.width}`); await w.shot(kon, `21-clarify-listening-${s.width}`); }
  await size(kon, PHONE);
  await kon.getByTestId('call-chat-close').click();
  // The other person's press while it runs already: the same view, nothing asked.
  // Once this screen knows it runs (the read is up to 15 s late); before that the press would ask (D128).
  await expect(visible(max, 'call-activity')).toBeVisible({ timeout: 45_000 });
  await clarify(max).click();
  await expect(visible(max, 'call-mirror-listening')).toBeVisible({ timeout: STEP });
  await w.shot(max, '21-clarify-listening-1280');
  await max.getByTestId('call-chat-close').click();
});

test('D111, D118: the choice\'s sheet hugs what is picked, and a long story shows its top', async () => {
  await kon.locator('[data-testid="call-chat-close"]:visible').click().catch(() => undefined);
  await size(max, PHONE);
  await ask(max).click();
  const drawer = max.getByTestId('call-mobile-drawer');
  await expect(drawer).toBeVisible({ timeout: STEP });
  await visible(max, 'listening-topic-search').fill('harbour');
  await visible(max, `listening-topic-story-${storyId}`).click();
  const top = max.locator('[data-testid="listening-topic-selected"]:visible');
  for (const s of [NARROW, PHONE, WIDE_PHONE]) {
    await size(max, s);
    await expect(top).toContainText('The first line of this story is the harbour', { timeout: STEP });
    const change = await boxOf(visible(max, 'listening-topic-change'));
    const send = await boxOf(visible(max, 'listening-draft-ask'));
    expect(send.y - (change.y + change.height), `D111 ${s.width}: Send sits right under the choice`).toBeLessThanOrEqual(32);
    expect(send.y, 'and not over it').toBeGreaterThan(change.y + change.height - 1);
    await wholePressable(visible(max, 'listening-draft-ask'), `D111 ${s.width}`);
    await oneFilled(max, `D111 ${s.width}`);
    await w.shot(max, `30-picked-hugs-${s.width}`);
  }
  await size(max, PHONE);
  // D118: open the whole story, pick it again (it stays open, D83): its top is what shows.
  await visible(max, 'listening-topic-selected-line').click();
  await expect(visible(max, 'listening-topic-selected-line')).toHaveAttribute('aria-expanded', 'true', { timeout: STEP });
  await visible(max, 'listening-topic-change').click();
  await visible(max, 'listening-topic-search').fill('harbour');
  await visible(max, `listening-topic-story-${storyId}`).click();
  const firstLine = max.locator('[data-testid="listening-topic-selected"]:visible').getByText(/The first line of this story is the harbour/).first();
  await expect(firstLine, 'D118: the top of the story is on screen after the pick').toBeInViewport({ timeout: STEP });
  await expect.poll(() => firstLine.evaluate((e) => {
    const r = document.createRange();
    r.setStart(e.firstChild ?? e, 0);
    r.setEnd(e.firstChild ?? e, Math.min(5, e.textContent?.length ?? 0));
    const b = r.getBoundingClientRect();
    const hit = document.elementFromPoint(b.x + 2, b.y + b.height / 2);
    return hit !== null && (e.contains(hit) || hit.contains(e));
  }), { message: 'D118: its first word can be read' }).toBe(true);
  expect(await top.evaluate((e) => {
    let el: Element | null = e.parentElement;
    while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement;
    return el ? { from: el.scrollTop, scrolls: el.scrollHeight > el.clientHeight } : null;
  }), 'D118: the opened story is longer than the sheet, and the sheet is at its top').toEqual({ from: 0, scrolls: true });
  await w.shot(max, '31-story-top-375');
  const phoneSend = await lookOf(visible(max, 'listening-draft-ask'));
  await visible(max, 'listening-panel-close').click();

  // D110: the desktop's Send looks the same.
  await size(max, DESKTOP);
  await ask(max).click();
  await visible(max, 'listening-topic-search').fill('equal power');
  await visible(max, `listening-topic-point-${pointId}`).click();
  await max.mouse.move(2, 2);
  await expect.poll(() => lookOf(visible(max, 'listening-draft-ask')), { message: 'D110: Send looks the same on the phone and the desktop' }).toEqual(phoneSend);
  expect(await isFilled(visible(max, 'listening-draft-ask'))).toBe(true);
  await w.shot(max, '32-send-1280');
});

test('D112: waiting is one line with a small Cancel, what happens on top; "Not now" is said at the top of the asker\'s call', async () => {
  await visible(max, 'listening-draft-ask').click();
  const line = visible(max, 'listening-pending-waiting');
  await expect(line).toContainText('Waiting for Konstantinos to accept', { timeout: STEP });
  const cancel = visible(max, 'listening-waiting-cancel');
  await expect(cancel).toHaveText('Cancel');
  for (const s of [DESKTOP, NARROW, PHONE, WIDE_PHONE]) {
    await size(max, s);
    // Polled: for a moment after a resize the panel and the sheet swap, and neither stands to be measured.
    const boxes = async () => [await line.locator('p').first().boundingBox(), await cancel.boundingBox()] as const;
    await expect.poll(async () => (await boxes())[1]?.width ?? 999, { message: `${s.width}: a small Cancel` }).toBeLessThan(100);
    await expect.poll(async () => { const [l, c] = await boxes(); return l && c ? Math.abs((c.y + c.height / 2) - (l.y + l.height / 2)) : 999; },
      { message: `${s.width}: beside the line` }).toBeLessThanOrEqual(8);
    expect(await cancel.evaluate((e) => getComputedStyle(e).borderTopWidth), `${s.width}: a text button`).toBe('0px');
    await oneFilled(max, `D112 waiting ${s.width}`);
    await fits(max, `D112 waiting ${s.width}`);
    await w.shot(max, `40-waiting-one-line-${s.width}`);
  }
  await size(max, DESKTOP);
  await expect(notice(kon)).toBeVisible({ timeout: STEP });
  await notice(kon).getByTestId('listening-not-now').click();
  const said = visible(max, 'listening-not-now-notice');
  await expect(said).toBeVisible({ timeout: STEP });
  expect((await boxOf(transient(max, 'not-now'))).y, 'D113: the same place').toBeLessThan(140);
  await w.shot(max, '41-not-now-1280');
  await max.waitForTimeout(6_000);
  await expect(said, 'D113: still there after 6 seconds').toBeVisible();
});

test('D115 (two people, six phone sizes): the round\'s filled button is whole and pressable at every step', async () => {
  await ask(max).click();
  await visible(max, 'listening-topic-search').fill('equal power');
  await visible(max, `listening-topic-point-${pointId}`).click();
  await visible(max, 'listening-draft-ask').click();
  const accept = notice(kon).getByTestId('listening-accept');
  await expect(accept).toBeVisible({ timeout: STEP });
  for (const s of SIZES) { await size(kon, s); await wholePressable(accept, `Accept ${s.width}x${s.height}`); }
  await size(kon, PHONE);
  await accept.click();
  const card = (p: Page, who: string) => visible(p, `listening-${who}-rating-card`);
  await expect(card(kon, 'listener')).toBeVisible({ timeout: STEP });
  await expect(card(max, 'speaker')).toBeVisible({ timeout: STEP });
  // D112: End round is a blue text button. D110: Submit looks the same on the desktop and the phone.
  const end = visible(max, 'listening-end-round-button');
  await max.mouse.move(2, 2); // off the button, which shows a hover look
  await max.waitForTimeout(400);
  expect(await end.evaluate((e) => ({ border: getComputedStyle(e).borderTopWidth, bg: getComputedStyle(e).backgroundColor, color: getComputedStyle(e).color }))).toEqual({ border: '0px', bg: 'rgba(0, 0, 0, 0)', color: 'rgb(29, 78, 216)' });
  const submit = (p: Page) => p.locator('[data-testid$="-rating-card"]:visible').getByRole('button', { name: 'Submit' });
  await max.mouse.move(2, 2);
  await kon.mouse.move(2, 2);
  const [d, m] = [await lookOf(submit(max)), await lookOf(submit(kon))];
  expect(d, 'D110: Submit looks the same on the desktop and the phone').toEqual(m);
  expect(await isFilled(submit(max))).toBe(true);
  await w.shot(max, '50-rating-1280');
  await everySize(kon, () => submit(kon), 'number needed', '51-number-needed', 2);
});

test('D110, D116: a third person knocks during the rating step and comes in: Admit arrives filled too (D130), Submit keeps its fill, and the pair sees them at once', async () => {
  const submit = panelOf(max).getByRole('button', { name: 'Submit' });
  const fills = await watchFill(submit);
  kim = await w.open('kim', `/m/${w.code}`, PHONE);
  await kim.getByRole('button', { name: 'Ask to join' }).click({ timeout: 60_000 });
  const admit = knock(max).getByRole('button', { name: 'Admit' });
  await expect(admit).toBeVisible({ timeout: 60_000 });
  await max.waitForTimeout(1_000);
  expect(await isFilled(admit), 'D130: Admit is filled during the round too').toBe(true);
  expect(await fills(), 'D110: Submit never changed').toHaveLength(1);
  expect(await isFilled(submit)).toBe(true);
  expect(await oneFilled(max, 'D110 knock during the rating step')).toHaveLength(1);
  await w.shot(max, '60-knock-during-rating-1280');
  await size(max, PHONE);
  await oneFilled(max, 'D110 knock on a phone');
  await w.shot(max, '60-knock-during-rating-375');
  await size(max, DESKTOP);
  await admit.click();
  await expect(kim.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
  await size(kon, PHONE);
  await othersSeen(kon, 1, 'the listener\'s phone, the round still running');
  await expect(max.locator('[data-testid="call-strip"]:visible [data-testid="call-tile"]'), 'the speaker\'s desktop').toHaveCount(1, { timeout: STEP });
  await w.shot(max, '61-third-person-1280');
  const mark = sheetOf(kon).getByRole('button', { name: 'Submit' });
  await everySize(kon, () => mark, 'number needed', '61-number-needed', 3);
});

test('D117, D116: the watcher\'s line is one line with both names, and the watcher sees everyone, themself too', async () => {
  const line = kim.getByTestId('call-round-line');
  await expect(line).toBeVisible({ timeout: STEP });
  for (const s of [NARROW, PHONE, WIDE_PHONE, DESKTOP]) {
    await size(kim, s);
    const names = line.locator('[data-testid="call-round-line-name"]:visible');
    if (s.width < 1024) {
      await expect(names).toHaveCount(2);
      for (const [i, start] of [[0, 'Max'], [1, 'Kon']] as const) {
        await expect(names.nth(i)).toHaveText(new RegExp(`^${start}`));
        expect((await boxOf(names.nth(i))).width, `${s.width}: ${start}… begins to show`).toBeGreaterThanOrEqual(24);
      }
      expect(Math.abs((await boxOf(names.nth(0))).y - (await boxOf(names.nth(1))).y), `${s.width}: one line`).toBeLessThanOrEqual(1);
    }
    expect((await boxOf(line.getByTestId('call-round-line-text'))).height, `${s.width}: one line`).toBeLessThanOrEqual(24);
    await expect(line.locator('.sr-only').first()).toHaveText('Maximiliana and Konstantinos are in a listening round');
    for (const id of ['call-see-round', 'remind-roles']) {
      const b = await boxOf(line.getByTestId(id));
      expect(b.height, `${s.width}: ${id} keeps its size`).toBeGreaterThanOrEqual(40);
      expect(b.x + b.width, `${s.width}: ${id} on screen`).toBeLessThanOrEqual(s.width);
    }
    await othersSeen(kim, 1, `the watcher, ${s.width}`);
    const own = kim.locator('[data-testid="call-strip"]:visible [data-testid="tile-review-principle"]');
    if (await own.count()) { // D106: whole inside its small picture, not cut at the edge
      const [mark, tile] = [await boxOf(own), await boxOf(kim.locator('[data-testid="call-strip"]:visible [data-testid="call-tile"]'))];
      expect(mark.x + mark.width, `${s.width}: your own mark is whole`).toBeLessThanOrEqual(tile.x + tile.width);
    }
    await oneFilled(kim, `D117 ${s.width}`);
    await fits(kim, `D117 ${s.width}`);
    await w.shot(kim, `70-watcher-line-${s.width}`);
  }
  await size(kim, PHONE);
});

test('D113: the reminder shows at the top for the pair and the person who sent it, and stays at least 8 seconds', async () => {
  await size(kon, PHONE);
  await kim.getByTestId('call-round-line').getByTestId('remind-roles').click();
  const said = { max: visible(max, 'listening-reminder-notice'), kon: visible(kon, 'listening-reminder-notice'), kim: visible(kim, 'listening-reminder-notice') };
  await expect(said.max).toHaveText('Kim reminds you both of your roles.', { timeout: STEP });
  const from = Date.now();
  await expect(said.kon).toHaveText('Kim reminds you both of your roles.', { timeout: STEP });
  await expect(said.kim).toHaveText('Reminder sent.', { timeout: STEP });
  for (const [name, p] of [['speaker-1280', max], ['listener-375', kon], ['presser-375', kim]] as const) {
    const b = await boxOf(transient(p, 'reminder'));
    expect(b.y, `${name}: at the top`).toBeLessThan(140);
    expect(b.width, `${name}: the notices' one size`).toBeGreaterThanOrEqual(300);
    await p.screenshot({ path: `${w.shots}/80-reminder-${name}.png` });
  }
  await max.waitForTimeout(Math.max(0, 7_000 - (Date.now() - from)));
  await expect(said.max, 'still there after 7 seconds').toBeVisible();
  await expect(said.max, 'and gone by itself').toHaveCount(0, { timeout: 10_000 });
  expect(Date.now() - from, 'about 8 seconds').toBeLessThan(13_000);
});

test('D115 (three people): both answered and 10/10; End round becomes the filled button there', async () => {
  await rate(max, 'speaker', 1);
  await rate(kon, 'listener', 2);
  await expect(visible(kon, 'listening-shared-understanding')).toContainText('/10', { timeout: STEP });
  await everySize(kon, () => visible(kon, 'listening-end-round-button'), 'both answered', '62-both-answered', 3);
  for (const p of [max, kon]) await toTen(p);
  const end = lineOf('listening-end-round-main', kon);
  await expect(end).toBeVisible({ timeout: STEP });
  expect(await isFilled(end), 'D110: End round is the filled button at 10/10').toBe(true);
  await everySize(kon, () => lineOf('listening-end-round-main', kon), '10/10', '63-ten', 3);
  await w.shot(max, '63-ten-1280');
});

test('D116: five in the call: the pair on a phone and a desktop, and a watcher, see everyone', async () => {
  const lee = await w.join('lee', max, PHONE);
  const mia = await w.join('mia', max, PHONE);
  await expect(max.getByTestId('call-tile')).toHaveCount(5, { timeout: 60_000 });
  for (const s of SIZES) {
    await size(kon, s);
    await othersSeen(kon, 3, `five people, the listener, ${s.width}x${s.height}`);
    await fits(kon, `five people ${s.width}`);
    await w.shot(kon, `64-five-listener-${s.width}x${s.height}`);
  }
  for (const s of [NARROW, PHONE, WIDE_PHONE, DESKTOP]) {
    await size(kim, s);
    await othersSeen(kim, 3, `five people, a watcher, ${s.width}`);
    await w.shot(kim, `64-five-watcher-${s.width}`);
  }
  await w.shot(max, '64-five-speaker-1280');
  await size(kon, PHONE);
  await size(kim, PHONE);
  // D113: someone leaves.
  await mia.getByTestId('chat-call-leave').click();
  await expect(transient(max, 'people').filter({ hasText: 'Mia left' })).toBeVisible({ timeout: 60_000 });
  await max.screenshot({ path: `${w.shots}/81-someone-left-1280.png` });
  await lee.getByTestId('chat-call-leave').click();
});

test('D113: the round\'s end is said at the top; then the call ends and nothing crashed', async () => {
  await max.getByTestId('round-hide').click();
  await visible(kon, 'listening-end-round-main').click();
  const over = transient(max, 'round-over');
  await expect(over, 'the speaker had the round hidden: its end is said at the top').toBeVisible({ timeout: STEP });
  expect((await boxOf(over)).y).toBeLessThan(140);
  await max.screenshot({ path: `${w.shots}/82-round-over-1280.png` });
  await expect(kim.getByTestId('call-round-line')).toHaveCount(0, { timeout: STEP });
  for (const p of [max, kon, kim]) await oneFilled(p, 'after the round');
  await expect.poll(() => visible(max, 'remind-roles').count()).toBe(0);
  for (const p of [max, kon, kim]) await p.getByTestId('chat-call-leave').click().catch(() => undefined);
  expect(w.crashes).toEqual([]);
});
