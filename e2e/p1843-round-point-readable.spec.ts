/**
 * @file p1843-round-point-readable.spec.ts
 * @description P1843: on a phone the round's point can be read. Closed, its line is whole; opened, the whole card shows
 * and the round's panel scrolls as one, so Submit is a scroll away and comes back on close. Gate fixture, one-on-one
 * call with video, in the three states that show a point: Listener answering, Speaker waiting, both sliders live.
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

for (const [w, h] of [[370, 674], [375, 667], [320, 640], [390, 844]] as const) {
  for (const phase of ['listener-answer', 'speaker-waiting', 'active-round']) {
    test(`${w}x${h} ${phase}: the point's line is whole, and opening it shows the whole point`, async ({ page }) => {
      await open(page, w, h, phase);
      const line = page.getByTestId('listening-topic-line');
      // 320x640 has no room for the scores, the closed line and the slider: there the line is one scroll away (P1767).
      if (w === 320 && phase === 'active-round') await line.scrollIntoViewIfNeeded();
      await expect.poll(async () => { const s = await shownInPanel(page, 'listening-topic-line'); return s.whole - s.shown; }).toBeLessThanOrEqual(1);
      await line.click({ timeout: 5_000 });
      await expect(line).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByTestId('listening-round-point-card')).toBeVisible();
      const card = () => shownInPanel(page, 'listening-round-topic');
      await expect.poll(async () => (await card()).whole).toBeGreaterThan(80);
      await expect.poll(async () => { const s = await card(); return s.whole - s.shown; }).toBeLessThanOrEqual(1);
      // What is below the point is a scroll away, not lost.
      if (phase === 'listener-answer') {
        const submit = page.getByRole('button', { name: 'Submit' });
        await submit.scrollIntoViewIfNeeded();
        await expect(submit).toBeInViewport({ ratio: 1 });
      }
      if (phase === 'active-round') {
        await page.getByRole('slider').scrollIntoViewIfNeeded();
        await expect(page.getByRole('slider')).toBeInViewport();
      }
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

test('opened in a short window, then enlarged: the card scrolls in its own area again and the actions stay on screen', async ({ page }) => {
  await open(page, 1280, 640, 'listener-answer');
  const area = page.getByTestId('listening-round-info');
  const overflow = () => area.evaluate((el) => getComputedStyle(el).overflowY);
  await page.getByTestId('listening-topic-line').click();
  await expect.poll(overflow).toBe('visible');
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
