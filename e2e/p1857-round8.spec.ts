/**
 * @file p1857-round8.spec.ts
 * @description P1857 round 8 (founder's look, 2026-12-22): the walk of D105 to D109 on TEST. The meeting-link page with a real
 * browser answering about the microphone and a recorded voice speaking into it; then one real call: the opt-in marks, the
 * request notice, "Review principle", and the rating step on low phones. The pictures are for a separate reviewer.
 * They go to test-results/p1857-round8-walk (git-ignored). No model runs.
 *
 * Run: npx playwright test --project=chromium e2e/p1857-round8.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, chromium, type Browser, type Locator, type Page } from '@playwright/test';
import { DESKTOP, FAKE, NARROW, PHONE, STEP, ask, boxOf, fits, isFilled, makeWalk, notice, oneFilled, rate, sheetOf, size, tiles, visible, wholePressable, type Walk } from './helpers/p1857-walk';
import { writeSpeechWav } from './helpers/p1688-proof';
import { RUN } from './helpers/test-chat';

const POINT = 'Listeners should have equal power to end a round rather than leaving control solely to the speaker, because a round that only one person can end is a lecture; the very last word is lighthouse.';
const FOUNDERS_PHONE = { width: 384, height: 643 };

test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: STEP, launchOptions: { args: FAKE } });
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });

let w: Walk;
let speaking: Browser; // says yes when asked, and a recorded voice speaks into its microphone
let refusing: Browser; // Chrome's stand-in for "Block" at its own question
let host: Page;
let ben: Page;
let kim: Page;
let lee: Page;
let pointId = '';

const mic = (p: Page) => p.getByRole('button', { name: /^(Turn on|Turn off|Allow) microphone$/ });
const dots = (p: Page) => p.getByTestId('call-mute-speaking');
const asked = (p: Page) => p.evaluate(() => (window as unknown as { askedBrowser: number }).askedBrowser);

/** The browser's own setting for this site, as the address bar's menu writes it. */
async function setting(page: Page, value: 'denied' | 'granted' | 'prompt') {
  const own = await page.context().newCDPSession(page);
  const { targetInfo } = await own.send('Target.getTargetInfo');
  const all = await page.context().browser()!.newBrowserCDPSession();
  for (const name of ['microphone', 'camera']) await all.send('Browser.setPermission', { permission: { name }, setting: value, origin: new URL(host.url()).origin, browserContextId: targetInfo.browserContextId });
}

/** Never on: not said to be on, and crossed out. */
async function crossedOut(p: Page, when: string) {
  await expect(p.getByTestId('guest-hint').first(), `${when}: says what stands in the way`).toHaveText('Allow microphone', { timeout: STEP });
  await expect(mic(p), `${when}: not shown on`).toHaveAttribute('aria-pressed', 'false');
  await expect(mic(p).locator('.lucide-mic-off'), `${when}: crossed out`).toBeVisible();
  await expect(dots(p)).toHaveCount(0);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  speaking = await chromium.launch({ args: [...FAKE, `--use-file-for-fake-audio-capture=${writeSpeechWav()}`] });
  refusing = await chromium.launch({ args: ['--use-fake-ui-for-media-stream=deny', '--use-fake-device-for-media-stream'] });
  w = await makeWalk('p1857-round8', browser, { host: `Ada Example ${RUN}`, ben: `Ben Example ${RUN}`, kim: `Kim Example ${RUN}`, lee: `Lee Example ${RUN}` });
  pointId = await w.point(['host', 'ben'], POINT);
});
test.afterAll(async () => {
  test.setTimeout(240_000);
  await w?.cleanup();
  for (const b of [speaking, refusing]) await b?.close().catch(() => undefined);
});
// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, info) => { if (info.status !== info.expectedStatus) await w.failedShots(); });

test('smoke, D105: the ask step asks as it opens, shows the microphone crossed out until it is allowed, then on with moving dots', async () => {
  host = await w.start('host', DESKTOP);
  ben = await w.open('ben', `/m/${w.code}`, PHONE, { browser: speaking, allowed: false });
  await expect(ben.getByTestId('mic-question-allow'), 'the question is there with no press').toHaveText('Allow microphone and camera', { timeout: 60_000 });
  expect(await asked(ben), 'the browser itself was not asked').toBe(0);
  for (const s of [NARROW, PHONE, DESKTOP]) {
    await size(ben, s);
    await crossedOut(ben, `not asked yet, ${s.width}`);
    await oneFilled(ben, `D105 not asked, ${s.width}`);
    await fits(ben, `D105 not asked, ${s.width}`);
    await w.shot(ben, `01-ask-step-not-allowed-${s.width}`);
  }
  await ben.getByTestId('mic-question-allow').click();
  await ben.getByRole('button', { name: 'Cancel' }).click({ timeout: STEP }); // P1955: the answer asked to join; taken back, the ask step is there again with the yes
  await expect(mic(ben), 'on once sound comes in').toHaveAttribute('aria-pressed', 'true', { timeout: STEP });
  await expect(ben.getByTestId('mic-question')).toHaveCount(0);
  await expect(ben.getByRole('button', { name: 'Turn on camera' }), 'the camera stays off').toBeVisible();
  for (const s of [NARROW, PHONE, DESKTOP]) {
    await size(ben, s);
    await expect(dots(ben), `${s.width}: the dots move while the voice speaks`).toBeVisible({ timeout: STEP });
    await w.shot(ben, `02-ask-step-on-dots-${s.width}`);
  }
  await mic(ben).click();
  await expect(mic(ben)).toHaveAttribute('aria-pressed', 'false');
  await expect(dots(ben), 'off: no dots').toHaveCount(0);
  await mic(ben).click();
  await expect(mic(ben)).toHaveAttribute('aria-pressed', 'true', { timeout: STEP });
});

test('D105: blocked, or refused at the browser\'s question: crossed out with "Allow microphone", and a press says how to allow it', async () => {
  // The browser that refuses: the other one's switch says yes for the person even where the site is blocked.
  kim = await w.open('kim', `/m/${w.code}`, PHONE, { browser: refusing, allowed: false, first: (p) => setting(p, 'denied') });
  await expect(kim.getByRole('button', { name: 'Ask to join' })).toBeVisible({ timeout: 60_000 });
  await crossedOut(kim, 'blocked');
  await mic(kim).click();
  await expect(kim.getByTestId('guest-unblock')).toContainText('allow the microphone');
  await expect(kim.getByTestId('guest-unblock'), 'it stands out after the press').toHaveAttribute('role', 'alert');
  for (const s of [NARROW, PHONE, DESKTOP]) {
    await size(kim, s);
    await crossedOut(kim, `blocked, ${s.width}`);
    await oneFilled(kim, `D105 blocked, ${s.width}`);
    await fits(kim, `D105 blocked, ${s.width}`);
    await w.shot(kim, `03-blocked-pressed-${s.width}`);
  }

  lee = await w.open('lee', `/m/${w.code}`, PHONE, { browser: refusing, allowed: false });
  await lee.getByTestId('mic-question-allow').click({ timeout: 60_000 });
  await expect(lee.getByTestId('mic-question')).toHaveCount(0, { timeout: STEP });
  await expect(mic(lee)).toHaveAttribute('aria-pressed', 'false');
  await crossedOut(lee, 'refused');
  // P1955: the answer asks to join, also when the browser then says no. Taken back here: the next test asks again.
  await lee.getByRole('button', { name: 'Cancel' }).click({ timeout: STEP });
  await expect(lee.getByRole('button', { name: 'Ask to join' }), 'they can still ask to join').toBeVisible();
});

test('D105: the wait step keeps it, and in the call the button is on only while the browser gives sound, with moving dots', async () => {
  const waits = (p: Page) => expect(p.getByText('Please wait until a meeting host brings you into the call')).toBeVisible({ timeout: 30_000 });
  await ben.getByRole('button', { name: 'Ask to join' }).click();
  await waits(ben);
  for (const s of [NARROW, PHONE, DESKTOP]) {
    await size(ben, s);
    await expect(mic(ben)).toHaveAttribute('aria-pressed', 'true', { timeout: STEP });
    await expect(dots(ben), `${s.width}: heard while waiting`).toBeVisible({ timeout: STEP });
    await w.shot(ben, `04-wait-step-on-dots-${s.width}`);
  }
  await size(ben, PHONE);
  await w.admit(host);
  await expect(ben.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
  const mute = ben.getByTestId('chat-call-mute');
  await expect(mute).toHaveAccessibleName('Mute', { timeout: STEP });
  await expect(dots(ben), 'in the call: the dots move').toBeVisible({ timeout: STEP });
  await w.shot(ben, '05-in-call-dots-375');

  // Refused at the browser's question, and let in: never on, also after a press.
  await lee.getByRole('button', { name: 'Ask to join' }).click();
  await waits(lee);
  await crossedOut(lee, 'waiting, refused');
  await w.shot(lee, '06-wait-step-refused-375');
  await w.admit(host);
  await expect(lee.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
  await expect(lee.getByTestId('chat-call-mute')).toHaveAccessibleName('Unmute', { timeout: STEP });
  await lee.getByTestId('chat-call-mute').click();
  await lee.waitForTimeout(2_000);
  await expect(lee.getByTestId('chat-call-mute'), 'in the call: a refusal never shows it on').toHaveAccessibleName('Unmute');
  await expect(dots(lee)).toHaveCount(0);
  await w.shot(lee, '07-in-call-refused-375');

  // Blocked in the browser while it was on.
  await setting(ben, 'denied');
  await expect.poll(async () => (await mute.count()) === 0 || (await mute.getAttribute('aria-label')) !== 'Mute', { message: 'in the call: blocked meanwhile, it is not shown on', timeout: STEP }).toBe(true);
  await expect(dots(ben)).toHaveCount(0);
  await w.shot(ben, '08-in-call-blocked-meanwhile-375');
  await setting(ben, 'granted');
  expect(w.crashes).toEqual([]);
});

test('D106, D121: each picture\'s mark has its icon; your own undecided one is as everyone\'s and still opens the principle; nothing is red but Leave', async () => {
  // The host opts in, Lee opts out, Ben has not answered.
  const answer = async (p: Page, yes: boolean) => {
    await p.locator('[data-testid="tile-review-principle"]:visible').first().click();
    await expect(p.getByTestId('in-call-principle-overlay')).toBeVisible({ timeout: STEP });
    await p.getByTestId(yes ? 'principle-opt-in-yes' : 'principle-opt-in-no').click();
    await expect(p.getByTestId('in-call-principle-overlay')).toHaveCount(0, { timeout: STEP });
  };
  const own = ben.locator('[data-testid="tile-review-principle"]:visible').first();
  await size(ben, DESKTOP);
  await expect(own).toHaveText('Undecided', { timeout: STEP });
  const look = (l: Locator) => l.evaluate((e) => { const c = getComputedStyle(e.querySelector('span') ?? e); return [c.color, c.backgroundColor, c.borderTopWidth, c.borderTopColor]; });
  // Both read each time: a picture drawn again between finding and reading it has no look at all ('').
  const others = ben.locator('[data-testid="tile-opt-in-word"][data-opt-in="undecided"]:visible').first();
  await expect.poll(async () => { const [mine, theirs] = [await look(own), await look(others)]; return mine[0] !== '' && JSON.stringify(mine) === JSON.stringify(theirs) ? 'same' : `${mine} / ${theirs}`; }, { message: 'D121: the same grey as another person\'s Undecided', timeout: STEP }).toBe('same');
  await expect(own.locator('.lucide-circle-question-mark, .lucide-circle-help')).toBeVisible();
  await own.click();
  await expect(ben.getByTestId('in-call-principle-overlay'), 'it opens the principle').toBeVisible({ timeout: STEP });
  await ben.keyboard.press('Escape');
  await expect(ben.getByTestId('in-call-principle-overlay')).toHaveCount(0, { timeout: STEP });
  await answer(host, true);
  await answer(lee, false);
  await size(host, DESKTOP);
  const seen = (state: string) => host.locator(`[data-opt-in="${state}"]:visible`);
  for (const [state, icon] of [['in', '.lucide-check'], ['out', '.lucide-x'], ['undecided', '.lucide-circle-question-mark, .lucide-circle-help']] as const) {
    await expect(seen(state).first(), state).toBeVisible({ timeout: STEP });
    await expect(seen(state).first().locator(icon), `${state}: its icon`).toBeVisible();
  }
  for (const [name, p] of [['host', host], ['ben', ben], ['lee', lee]] as const) {
    for (const s of [NARROW, PHONE, DESKTOP]) {
      await size(p, s);
      const red = await p.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-testid="call-screen"] *')].filter((e) => {
        if (e.offsetParent === null) return false;
        const c = getComputedStyle(e).backgroundColor.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
        return c.length >= 3 && (c[3] ?? 1) > 0 && c[0]! > 180 && c[1]! < 90 && c[2]! < 90;
      }).map((e) => e.closest('button')?.dataset.testid ?? e.dataset.testid ?? e.tagName));
      expect(red.filter((id) => id !== 'chat-call-leave'), `${name} ${s.width}: nothing is red but Leave`).toEqual([]);
      await oneFilled(p, `D106 ${name} ${s.width}`);
      await w.shot(p, `10-marks-${name}-${s.width}`);
    }
  }
});

test('D107, D108: the notice reads "See the point" and "Review principle"; opting in starts the round', async () => {
  await size(host, PHONE); // a phone's choice shows the first line; a desktop's stands open in full (D94)
  await size(ben, PHONE);
  await ask(host).click();
  await visible(host, `listening-partner-chip-${w.people.ben!.user.id}`).click();
  await visible(host, 'listening-topic-search').fill('equal power');
  await visible(host, `listening-topic-point-${pointId}`).click();
  await expect(visible(host, 'topic-open-mark').first(), 'part of the text shows there: "Show all" stays').toHaveText('Show all', { timeout: STEP });
  await visible(host, 'listening-draft-ask').click();
  await size(host, DESKTOP);
  const n = notice(ben);
  await expect(n).toBeVisible({ timeout: STEP });
  await expect(n.getByTestId('request-topic')).toHaveText('See the point');
  await expect(n.getByTestId('listening-accept')).toHaveText('Review principle');
  await expect(n, 'no explaining line').not.toContainText('opens the principle');
  expect(await isFilled(n.getByTestId('listening-accept')), 'filled: nothing else is').toBe(true);
  for (const s of [NARROW, PHONE, DESKTOP]) { await size(ben, s); await oneFilled(ben, `D108 ${s.width}`); await w.shot(ben, `20-notice-review-principle-${s.width}`); }
  await n.getByTestId('request-topic').click();
  await expect(n.getByTestId('request-topic-body')).toContainText('Listeners should have equal power');
  await expect(n.getByTestId('request-topic')).toHaveText('Show less');
  for (const s of [NARROW, PHONE, DESKTOP]) { await size(ben, s); await w.shot(ben, `21-notice-point-open-${s.width}`); }
  await size(ben, PHONE);
  await n.getByTestId('listening-accept').click();
  await expect(ben.getByTestId('in-call-principle-overlay')).toBeVisible({ timeout: STEP });
  await ben.getByTestId('principle-opt-in-yes').click();
  await expect(sheetOf(ben).getByTestId('listening-listener-rating-card'), 'D108: the yes accepts, and the round starts').toBeVisible({ timeout: STEP });
});

test('D109: at the rating step on a low phone the point\'s first line and the slider show without scrolling, the pair still in view', async () => {
  await lee.getByTestId('chat-call-leave').click();
  await expect(host.getByTestId('call-tile')).toHaveCount(2, { timeout: 60_000 }); // a call of two, as the founder's
  // The microphone was blocked and allowed again above, so the call says it was lost, under the pictures: that line takes its
  // room from the sheet, not from the pictures, and Submit still shows whole.
  await size(ben, NARROW);
  const again = ben.getByTestId('chat-call-mic-again');
  await expect(again).toBeVisible({ timeout: STEP });
  const kept = await tiles(ben);
  expect(kept.length).toBe(2);
  for (const t of kept) expect(t.h, 'with a line under the pictures each is still at least 72 px high').toBeGreaterThanOrEqual(71);
  await wholePressable(sheetOf(ben).getByRole('button', { name: 'Submit' }), 'with a line under the pictures: Submit');
  await w.shot(ben, '29-rating-step-mic-lost-320x568');
  await again.click();
  await expect(again).toHaveCount(0, { timeout: STEP });
  // Ben opened the point in the notice, so it arrives open (D83). Closed is the state D109 describes.
  const line = sheetOf(ben).getByTestId('listening-topic-line');
  await expect(line).toHaveAttribute('aria-expanded', 'true');
  await w.shot(ben, '30-arrived-open-320x568');
  await line.click();
  await expect(line).toHaveAttribute('aria-expanded', 'false');
  for (const s of [NARROW, FOUNDERS_PHONE, PHONE]) {
    await size(ben, s);
    const card = sheetOf(ben).getByTestId('listening-listener-rating-card');
    const text = card.getByTestId('listening-topic-text');
    await expect(text, `${s.width}: the point stands in the rating card`).toBeVisible();
    await expect(text, `${s.width}: closed, it holds the point's words`).toContainText('Listeners should have equal power');
    await expect.poll(() => text.evaluate((e) => {
      const r = e.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 3, r.top + 10);
      return top !== null && e.closest('button')!.contains(top); // the button takes the press over its words
    }), { message: `${s.width}x${s.height}: the point's first line shows without scrolling` }).toBe(true);
    const slider = await boxOf(card.getByRole('slider'));
    const submit = card.getByRole('button', { name: 'Submit' });
    expect(slider.y + 16, `${s.width}: the slider stands above Submit`).toBeLessThan((await boxOf(submit)).y);
    await wholePressable(submit, `D109 ${s.width}x${s.height} Submit`);
    const all = await tiles(ben);
    expect(all.length).toBe(2);
    const sheet = await boxOf(sheetOf(ben));
    for (const t of all) {
      expect(t.h, `${s.width}: each picture at least 72 px high`).toBeGreaterThanOrEqual(71);
      expect(t.y + t.h, `${s.width}: above the sheet`).toBeLessThanOrEqual(sheet.y + 1);
    }
    await expect(ben.getByTestId('role-card-job'), `${s.width}: both role cards keep their instruction (D115)`).toHaveCount(2);
    await oneFilled(ben, `D109 ${s.width}`);
    await fits(ben, `D109 ${s.width}`);
    await w.shot(ben, `30-rating-step-${s.width}x${s.height}`);
    await line.click();
    await expect(line).toHaveAttribute('aria-expanded', 'true');
    await w.shot(ben, `31-show-all-${s.width}x${s.height}`);
    await line.click();
  }
  await size(ben, DESKTOP);
  await w.shot(ben, '30-rating-step-1280x800');
  await size(ben, PHONE);
  await rate(ben, 'listener', 3);
  await expect(sheetOf(ben).getByTestId('listening-waiting-reveal')).toBeVisible({ timeout: STEP });
  expect(w.crashes).toEqual([]);
});
