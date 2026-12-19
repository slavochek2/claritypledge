/**
 * @file p1843-round-point-readable.spec.ts
 * @description P1843: on a phone the round's point can be read. Closed, its line is whole; opened, one press shows every
 * word, in the part above what to do, which scrolls while Submit or the slider stays at the edge (P1857 D83; before that
 * the whole panel scrolled and Submit was a scroll away). Gate fixture, one-on-one call with video, in the three states
 * that show a point: Listener answering, Speaker waiting, both sliders live.
 * A camera held upright (a phone) must not make the pinned tiles taller and push the round off the screen.
 */
import { test, expect, type Page } from '@playwright/test';

const ID = '00000000-0000-4000-8000-000000000001';
const TEXT = 'Listeners should have equal power to terminate a round rather than leaving control solely to the speaker, because a round that only one person can end is a lecture and not a conversation between two people.';

/** Gives every tile a moving picture of this shape, as a real camera would (the fixture's own track has no frames). */
const feedCameras = (page: Page, shape: readonly [number, number]) => page.evaluate(async ([vw, vh]) => {
  await Promise.all([...document.querySelectorAll<HTMLVideoElement>('[data-testid="call-video"]')].map(async (v) => {
    const c = document.createElement('canvas');
    c.width = vw;
    c.height = vh;
    const g = c.getContext('2d')!;
    setInterval(() => { g.fillStyle = '#4a8'; g.fillRect(0, 0, vw, vh); }, 50);
    v.srcObject = c.captureStream(20);
    await v.play();
  }));
}, shape);

async function open(page: Page, w: number, h: number, phase: string, shape: readonly [number, number] = [640, 360]) {
  await page.route('**/rest/v1/rpc/lg_get_round_topic_preview*', (r) => r.fulfill({ json: { kind: 'point', id: ID, text: TEXT } }));
  await page.route('**/rest/v1/points*', (r) => r.fulfill({ json: { id: ID, statement: TEXT, first_validator_id: 'user-id-1', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', tags: [], system_tags: [], visibility: 'public', creator: null } }));
  await page.route('**/rest/v1/point_positions*', (r) => r.fulfill({ json: [] }));
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`/tree/_gate/listening-game?kind=dm&video=1&point=1&phase=${phase}`);
  await expect(page.getByTestId('listening-topic-line')).toContainText('Listeners should');
  expect(await page.evaluate(() => window.innerWidth)).toBe(w);
  await expect(page.getByTestId('call-video')).toHaveCount(2);
  await feedCameras(page, shape);
  await expect.poll(() => page.getByTestId('call-video').evaluateAll((vs) => vs.map((v) => (v as HTMLVideoElement).videoWidth))).toEqual([shape[0], shape[0]]);
}

/** Height of the element left after every scrolling or clipping ancestor below the round's own panel has cut it. */
const shownInPanel = (page: Page, testId: string) => page.getByTestId(testId).evaluate((el) => {
  const r = el.getBoundingClientRect();
  let top = r.top;
  let bottom = r.bottom;
  const panel = el.closest('[data-testid="listening-round-panel-scroll"]');
  for (let p = el.parentElement; p && p !== panel && p.dataset.testid !== 'listening-round-thread'; p = p.parentElement) {
    // The panel itself may scroll; a box inside it must not cut the point.
    if (getComputedStyle(p).overflowY === 'visible') continue;
    const b = p.getBoundingClientRect();
    top = Math.max(top, b.top);
    bottom = Math.min(bottom, b.bottom);
  }
  return { shown: Math.max(0, bottom - top), whole: r.height };
});

/** Scrolls the point's last word into view and says whether it is drawn there, with nothing over it. */
const lastWordShown = (page: Page) => page.getByTestId('listening-round-point-card').evaluate((card) => {
  const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const at = (n.textContent ?? '').indexOf('two people.');
    if (at < 0) continue;
    const word = document.createRange();
    word.setStart(n, at);
    word.setEnd(n, at + 'two people.'.length);
    n.parentElement!.scrollIntoView({ block: 'end' });
    const r = word.getBoundingClientRect();
    if (r.width === 0) continue; // a copy of the text that is not drawn
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return top !== null && n.parentElement!.contains(top);
  }
  return false;
});

for (const [w, h] of [[370, 674], [375, 667], [320, 640], [390, 844]] as const) {
  for (const phase of ['listener-answer', 'speaker-waiting', 'active-round']) {
    test(`${w}x${h} ${phase}: the point's line is whole; opened, its last word can be read while what to do stays in view (D83)`, async ({ page }) => {
      await open(page, w, h, phase);
      const line = page.getByTestId('listening-topic-line');
      // 320x640 has no room for the scores, the closed line and the slider: there the line is one scroll away (P1767).
      if (w === 320 && phase === 'active-round') await line.scrollIntoViewIfNeeded();
      await expect.poll(async () => { const s = await shownInPanel(page, 'listening-topic-line'); return s.whole - s.shown; }).toBeLessThanOrEqual(1);
      await line.click({ timeout: 5_000 });
      await expect(line).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByTestId('listening-round-point-card')).toBeVisible();
      // What to do stays at the edge when it opens, before anything scrolls.
      const atEdge = async () => {
        if (phase === 'active-round') return expect(page.getByRole('slider')).toBeInViewport();
        const action = phase === 'listener-answer' ? page.getByRole('button', { name: 'Submit' }) : page.getByTestId('listening-end-round-button');
        await expect(action).toBeInViewport({ ratio: 1 });
        // And nothing lies over it.
        expect(await action.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBe(true);
      };
      await atEdge();
      // Every word is there with the one press: nothing is clamped, and a scroll of the part above reaches the last one.
      await expect.poll(() => lastWordShown(page)).toBe(true);
      await atEdge();
      await line.scrollIntoViewIfNeeded();
      await line.click();
      await expect(line).toHaveAttribute('aria-expanded', 'false');
      if (w > 320 && phase === 'listener-answer') await expect(page.getByRole('button', { name: 'Submit' })).toBeInViewport({ ratio: 1 });
      if (phase === 'active-round') await expect(page.getByRole('slider')).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(w);
    });
  }
}

for (const [w, h] of [[370, 674], [320, 640], [390, 844]] as const) {
  test(`${w}x${h}: an upright camera leaves the tiles as tall as a landscape one, and the round stays on screen`, async ({ page }) => {
    const heights = () => page.getByTestId('call-tile').evaluateAll((ts) => ts.map((t) => Math.round(t.getBoundingClientRect().height)));
    await open(page, w, h, 'listener-answer', [640, 360]);
    const landscape = await heights();
    await open(page, w, h, 'listener-answer', [360, 640]);
    await expect.poll(heights).toEqual(landscape);
    await expect(page.getByTestId('listening-topic-line')).toBeInViewport({ ratio: 1 });
    // At 320x640 the long question fills the panel with either camera: the slider is one scroll away.
    if (w === 320) await page.getByRole('slider').scrollIntoViewIfNeeded();
    await expect(page.getByRole('slider')).toBeInViewport();
  });
}

test('opened in a short window, then enlarged: the card scrolls in its own area and the actions stay on screen in both (D83)', async ({ page }) => {
  await open(page, 1280, 640, 'listener-answer');
  const area = page.getByTestId('listening-round-info');
  const overflow = () => area.evaluate((el) => getComputedStyle(el).overflowY);
  await page.getByTestId('listening-topic-line').click();
  await expect.poll(overflow).toBe('auto');
  await expect(page.getByRole('button', { name: 'Submit' })).toBeInViewport({ ratio: 1 });
  // P1857 D67: with room to spare, what to do still ends at the bottom, right above End round.
  await expect.poll(async () => {
    const [submit, footer] = [await page.getByRole('button', { name: 'Submit' }).boundingBox(), await page.getByTestId('listening-round-footer').boundingBox()];
    return Math.round(footer!.y - (submit!.y + submit!.height));
  }).toBeLessThanOrEqual(24);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByTestId('listening-topic-line')).toBeHidden();
  await expect.poll(overflow).toBe('auto');
  await expect(page.getByRole('button', { name: 'Submit' })).toBeInViewport({ ratio: 1 });
});
