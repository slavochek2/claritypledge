/**
 * @file p1767-listening-polish.spec.ts
 * @description P1767 measured in a real browser on the gate fixture: the number moves nothing, the end question is
 * reachable and moves nothing, a 10/10 ends without it, and the tablet and 90-person stage. What P1767 said about the
 * strap and the cards on the pictures went with them (P1857, D5, D6, D10); asking is in p1857-calm-call-screen.spec.ts.
 */
import { test, expect, type Page } from '@playwright/test';

const open = async (page: Page, w: number, h: number, query: string) => {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`/tree/_gate/listening-game?${query}`);
  await expect(page.getByTestId('p1725-gate-fixture')).toBeVisible();
  expect(await page.evaluate(() => window.innerWidth)).toBe(w);
};

const panelEnd = (page: Page) => page.getByTestId('listening-round-thread').getByRole('button', { name: 'End round' });

/** Waits until two reads 300ms apart agree (the stage sizes itself after the first paint). */
const settled = async <T>(page: Page, read: () => Promise<T>): Promise<T> => {
  let last = await read();
  for (let i = 0; i < 20; i += 1) {
    await page.waitForTimeout(300);
    const now = await read();
    if (JSON.stringify(now) === JSON.stringify(last)) return now;
    last = now;
  }
  throw new Error('layout never settled');
};

/** The sealed card's parts, in page pixels. */
const cardParts = (page: Page) => page.evaluate(() => {
  const slider = document.querySelector('[role=slider]')!;
  const card = slider.closest('.bg-white')!;
  const submit = [...card.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Submit')!;
  const scale = card.querySelector('[data-testid="rating-scale"]')!;
  const box = (e: Element) => { const b = e.getBoundingClientRect(); return [b.top, b.left, b.width, b.height].map((n) => Math.round(n)); };
  return { card: box(card), question: box(card.querySelector('h2')!), scale: box(scale), slider: box(slider), submit: box(submit) };
});

const WIDTHS = [[375, 667], [320, 640], [768, 1024], [1280, 800]] as const;

for (const [w, h] of WIDTHS) {
  test(`${w}x${h} listener-answer: the hint and the first move move nothing on the card`, async ({ page }) => {
    await open(page, w, h, 'phase=listener-answer&tiles=4');
    const slider = page.getByRole('slider');
    const submit = page.getByRole('button', { name: 'Submit' });
    await submit.scrollIntoViewIfNeeded();
    const untouched = await settled(page, () => cardParts(page));
    await submit.click();
    await expect(page.getByTestId('rating-empty-hint')).toBeVisible();
    const hintFits = await page.getByTestId('rating-empty-hint').evaluate((el) => el.scrollWidth <= el.clientWidth);
    expect(hintFits).toBe(true);
    expect(await cardParts(page)).toEqual(untouched);
    const b = (await slider.boundingBox())!;
    await slider.click({ position: { x: b.width * 0.7, y: b.height / 2 } });
    await expect(page.getByTestId('slider-thumb-value')).toHaveText('7');
    await expect(page.getByTestId('rating-empty-hint')).toHaveCount(0);
    expect(await cardParts(page)).toEqual(untouched);
  });

  test(`${w}x${h}: a round about a point or story: the list stands in the panel under "What about? (optional)" (P1857 D55, D63: no "Nothing specific" row), all reachable above Send`, async ({ page }) => {
    await page.route('**/rest/v1/chat_messages*', (r) => r.fulfill({ json: [] }));
    await page.route('**/rest/v1/stories*', (r) => r.fulfill({ json: [2, 3, 4].map((n) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, content: `How we chose date ${n}`, tags: [], system_tags: [] })) }));
    await open(page, w, h, 'phase=drafting&tiles=4');
    await expect(page.getByTestId('listening-topic-none')).toHaveCount(0); // D63
    await expect(page.getByText('What about? (optional)')).toBeInViewport({ ratio: 1 });
    const stories = page.locator('[data-testid^="listening-topic-story-"]');
    await expect(stories).toHaveCount(3);
    // P1857 D82: on a phone the choice stands above the call's buttons, so on the lowest one in a call of four the first story
    // shows in part and a scroll brings the rest.
    await expect(stories.first()).toBeInViewport({ ratio: 0.25 });
    const below = await page.getByTestId('listening-topic-sheet').evaluate((el) =>
      el.getBoundingClientRect().top >= document.querySelector('[data-testid="listening-panel-header"]')!.getBoundingClientRect().bottom);
    expect(below, 'the list starts under the header').toBe(true);
    await stories.first().scrollIntoViewIfNeeded();
    await expect(stories.first()).toBeInViewport({ ratio: 1 });
    // A longer list scrolls in the panel: its last one is reachable, with the header and Send still on screen.
    await stories.last().scrollIntoViewIfNeeded();
    const [last, send] = [(await stories.last().boundingBox())!, (await page.getByTestId('listening-draft-ask').boundingBox())!];
    expect(last.y + last.height, 'the last one stands above Send').toBeLessThanOrEqual(send.y);
    await expect(page.getByTestId('listening-panel-header')).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('listening-draft-ask')).toBeInViewport({ ratio: 1 });
  });

  test(`${w}x${h}: at 10/10 the main End round is on screen and ends with no question`, async ({ page }) => {
    await open(page, w, h, 'phase=verified-10&tiles=4');
    const end = page.getByTestId('listening-end-round-button');
    await expect(page.getByText('understood you perfectly')).toBeInViewport();
    await expect(panelEnd(page)).toHaveCount(1);
    await expect(end).toHaveCount(0);
    const main = page.getByTestId('listening-end-round-main');
    const seen = await main.evaluate((el) => {
      const b = el.getBoundingClientRect();
      return b.height >= 40 && b.bottom <= window.innerHeight && [b.top + 4, b.bottom - 4].every((y) => el.contains(document.elementFromPoint(b.left + b.width / 2, y)));
    });
    expect(seen, 'End round fully visible with no scrolling').toBe(true);
    await main.click();
    await expect(page.getByTestId('listening-end-confirm')).toHaveCount(0);
    await expect(page.getByTestId('listening-verified-10')).toHaveCount(0);
  });
}

for (const [w, h] of [...WIDTHS, [844, 390]] as const) {
  for (const phase of ['active-round', 'speaker-waiting', 'host-watcher']) {
    test(`${w}x${h} ${phase}: the end question is reachable, moves nothing, and Escape keeps the round`, async ({ page }) => {
      await open(page, w, h, `phase=${phase}&tiles=4`);
      const end = page.getByTestId('listening-round-footer').getByTestId('listening-end-round-button'); // P1857 D53: the bottom edge
      await expect(panelEnd(page)).toHaveCount(1);
      const places = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="listening-round-thread"] [data-testid]')]
        .filter((e) => !e.closest('[data-testid="listening-end-confirm"]'))
        .map((e) => { const b = e.getBoundingClientRect(); return `${e.getAttribute('data-testid')} ${Math.round(b.top)} ${Math.round(b.left)} ${Math.round(b.height)}`; }));
      const before = await settled(page, places);
      await end.click();
      for (const id of ['listening-end-confirm-yes', 'listening-end-confirm-no']) {
        const btn = page.getByTestId(id);
        await btn.scrollIntoViewIfNeeded();
        const onTop = await btn.evaluate((el) => {
          const b = el.getBoundingClientRect();
          return b.bottom <= window.innerHeight && b.height >= 40
            && [b.top + 4, b.top + b.height / 2, b.bottom - 4].every((y) => el.contains(document.elementFromPoint(b.left + b.width / 2, y)));
        });
        expect(onTop, `${id} fully visible`).toBe(true);
      }
      // The one line you read while you wait is shorter than the question, so on a phone that card grows (P1857).
      // A sheet whose height is not a whole pixel may round one pixel either way: that is not a move.
      if (phase !== 'speaker-waiting' || w >= 1024) {
        const after = await settled(page, places);
        const parts = (line: string) => { const [id, ...n] = line.split(' '); return { id, n: n.map(Number) }; };
        expect(after.map((l) => parts(l).id)).toEqual(before.map((l) => parts(l).id));
        const moved = after.filter((l, i) => parts(l).n.some((v, k) => Math.abs(v - parts(before[i]).n[k]) > 1));
        expect(moved).toEqual([]);
      }
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('listening-end-confirm')).toHaveCount(0);
      await expect(end).toBeFocused();
    });
  }
}

for (const phase of ['mobile-drawer', 'verified-10']) {
  test(`768x1024 ${phase}: with the round's card open the pair is visible, no stage scroll, no clipped card`, async ({ page }) => {
    await open(page, 768, 1024, `phase=${phase}&tiles=6`);
    const drawer = (await page.getByTestId('listening-round-thread').boundingBox())!;
    const stage = await page.getByTestId('call-stage-viewport').evaluate((el) => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth]);
    expect(Math.max(...stage)).toBeLessThanOrEqual(1);
    const pair = page.getByTestId('meeting-pinned-tile');
    await expect(pair).toHaveCount(2);
    for (const i of [0, 1]) {
      const b = (await pair.nth(i).boundingBox())!;
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(768);
      expect(b.y + b.height).toBeLessThanOrEqual(drawer.y + 1);
    }
    const cards = page.getByTestId('tile-role-card');
    await expect(cards).toHaveCount(2);
    const clipped = await cards.evaluateAll((els) => els.some((el) => {
      const c = el.getBoundingClientRect();
      const t = el.closest('[data-testid="meeting-pinned-tile"]')!.getBoundingClientRect();
      return el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2
        || c.top < t.top - 1 || c.bottom > t.bottom + 1 || c.left < t.left - 1 || c.right > t.right + 1;
    }));
    expect(clipped).toBe(false);
  });
}

// P1857, D3: during a round everyone else stands in a strip beside the large pair, instead of on pages. Round 7, D102: a phone
// has the strip from 720 px high, so 375 is measured at 812 (at 667 the strip is left out: p1857-call-layout's pair checks).
for (const [w, h] of [[1280, 800], [768, 1024], [375, 812]] as const) {
  test(`${w}x${h}: 90 people, the pair stays whole while the strip reaches the last person`, async ({ page }) => {
    await open(page, w, h, 'phase=active-round&tiles=90');
    const pair = page.getByTestId('meeting-pinned-tile');
    const places = () => pair.evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return [b.top, b.left, b.bottom, b.right].map(Math.round); }));
    const before = await settled(page, places);
    expect(before).toHaveLength(2);
    for (const [top, left, bottom, right] of before) expect(top >= 0 && left >= 0 && bottom <= h && right <= w).toBe(true);
    const others = page.getByTestId('call-strip').getByTestId('call-tile');
    await expect(others).toHaveCount(88);
    await others.last().scrollIntoViewIfNeeded();
    await expect(others.last()).toBeInViewport({ ratio: 0.9 });
    await expect(others.first()).not.toBeInViewport();
    expect(await places()).toEqual(before);
  });
}

for (const [w, h] of [[375, 667], [390, 844], [768, 1024], [1280, 800]] as const) {
  test(`${w}x${h}: the Listener's number and Submit are on screen without scrolling`, async ({ page }) => {
    await open(page, w, h, 'phase=listener-answer&tiles=4');
    await expect(page.getByRole('slider')).toBeVisible();
    await settled(page, () => cardParts(page));
    const fits = await page.getByRole('button', { name: 'Submit' }).evaluate((el) => {
      const b = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(b.left + b.width / 2, b.bottom - 1));
    });
    expect(fits).toBe(true);
  });
}

// P1857 D53: the bottom edge there too.
test('844x390: a phone held sideways has End round at the bottom edge at 10/10, and it ends at once', async ({ page }) => {
  await open(page, 844, 390, 'phase=verified-10&tiles=4');
  await expect(page.getByText('understood you perfectly')).toBeInViewport();
  const end = page.getByTestId('listening-round-footer').getByTestId('listening-end-round-main');
  await expect(end).toHaveCSS('background-color', 'rgb(37, 99, 235)');
  await end.click();
  await expect(page.getByTestId('listening-end-confirm')).toHaveCount(0);
  await expect(page.getByTestId('listening-verified-10')).toHaveCount(0);
});

for (const [w, h] of [[370, 674], [320, 640]] as const) {
  test(`${w}x${h}: during a round the shared number, both people's numbers and the slider fit without scrolling`, async ({ page }) => {
    await open(page, w, h, 'phase=active-round&tiles=2');
    const box = await page.getByTestId('listening-journey-section').evaluate((el) => {
      const b = el.getBoundingClientRect();
      const info = document.querySelector('[data-testid="listening-round-info"]')!.getBoundingClientRect();
      return { top: b.top >= info.top - 1, bottom: b.bottom <= info.bottom + 1 };
    });
    expect(box).toEqual({ top: true, bottom: true });
    await expect(page.getByTestId('listening-shared-understanding')).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('slider')).toBeInViewport();
  });
}

for (const [w, h] of [[320, 640], [375, 667], [768, 1024], [1280, 800]] as const) {
  test(`${w}x${h}: the Listener's Submit is on screen without scrolling`, async ({ page }) => {
    await open(page, w, h, 'phase=listener-answer&tiles=2');
    await expect(page.getByRole('button', { name: 'Submit' })).toBeInViewport({ ratio: 1 });
  });
}

for (const [w, h] of [[370, 674], [320, 640]] as const) {
  test(`${w}x${h}: the 10/10 view fits without scrolling`, async ({ page }) => {
    await open(page, w, h, 'phase=verified-10&tiles=2');
    const over = await page.getByTestId('listening-verified-10').evaluate((el) => [el, ...el.querySelectorAll('div'), el.parentElement!.parentElement!]
      .some((d) => ['auto', 'scroll'].includes(getComputedStyle(d).overflowY) && d.scrollHeight > d.clientHeight + 1));
    expect(over).toBe(false);
    await expect(page.getByText('understood you perfectly')).toBeInViewport();
  });
}

for (const [w, h] of [...WIDTHS, [844, 390]] as const) {
  test(`${w}x${h}: messages that arrive show a count on Chat and a short preview that covers no control, then only the count`, async ({ page }) => {
    await open(page, w, h, 'phase=incoming-request&tiles=2&unread=3');
    const notice = page.getByTestId('call-chat-notice');
    await expect(notice).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('round-button-count')).toHaveText('3');
    await expect(page.getByTestId('call-chat')).toHaveAccessibleName(/3 new messages/);
    const covered = await settled(page, () => notice.evaluate((n) => {
      const a = n.getBoundingClientRect();
      return [...document.querySelectorAll('[data-testid="call-controls-bar"] button, [data-testid="listening-accept"], [data-testid="listening-not-now"], [data-testid="call-top-row"] button')]
        .filter((b) => { if (b === n) return false; const r = b.getBoundingClientRect(); return r.width > 0 && r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top; })
        .map((b) => b.getAttribute('data-testid') ?? b.textContent);
    }));
    expect(covered).toEqual([]);
    await expect(notice).toHaveCount(0, { timeout: 12_000 }); // P1857 D113: 8 seconds, was 6
    await expect(page.getByTestId('round-button-count')).toHaveText('3');
  });
}

for (const [w, h] of [[375, 667], [320, 640]] as const) {
  test(`${w}x${h}: a round about a point shows it as one line that opens on a tap`, async ({ page }) => {
    const text = 'We should write down what the other person said before we answer it';
    await page.route('**/rest/v1/rpc/lg_get_round_topic_preview*', (r) => r.fulfill({ json: { kind: 'point', id: '00000000-0000-4000-8000-000000000001', text } }));
    // As the server answers for a point this person cannot read: the card falls back to the preview's text.
    await page.route('**/rest/v1/points*', (r) => r.fulfill({ status: 406, json: { code: 'PGRST116', message: 'no rows', details: null, hint: null } }));
    await open(page, w, h, 'phase=active-round&tiles=2&point=1');
    const line = page.getByTestId('listening-topic-line');
    await expect(line).toContainText(text);
    expect((await line.boundingBox())!.height).toBeLessThanOrEqual(44);
    await expect(line).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('listening-shared-understanding')).toBeInViewport({ ratio: 1 });
    // 320x640 has no room for both tiles, the long question and the point: there the point is one scroll away.
    if (w > 340) await expect(line).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('slider')).toBeInViewport();
    await line.click();
    await expect(line).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('listening-round-topic').getByText(text).nth(1)).toBeVisible();
    await expect(page.getByText(/position on this point\?$/)).toBeVisible();
  });
}

test('375x667: the Listener of a round about a point has Submit on screen', async ({ page }) => {
  await page.route('**/rest/v1/rpc/lg_get_round_topic_preview*', (r) => r.fulfill({ json: { kind: 'point', id: '00000000-0000-4000-8000-000000000001', text: 'We should write it down' } }));
  await page.route('**/rest/v1/points*', (r) => r.fulfill({ status: 406, json: { code: 'PGRST116', message: 'no rows', details: null, hint: null } }));
  await open(page, 375, 667, 'phase=listener-answer&tiles=2&point=1');
  await expect(page.getByTestId('listening-topic-line')).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Submit' })).toBeInViewport({ ratio: 1 });
});

/** A real, long point the server lets this person read, and both people's positions on it. */
async function withRealPoint(page: Page) {
  const id = '00000000-0000-4000-8000-000000000001';
  const text = 'Listeners should have equal power to terminate a round rather than leaving control solely to the speaker, because a round that only one person can end is a lecture and not a conversation between two people.';
  const position = (user: string, name: string, p: string) => ({ id: `pos-${user}`, point_id: id, user_id: user, position: p, reasoning: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', user: { id: user, name, slug: null, avatar_color: null, avatar_url: null, ears_count: 0, has_pledged: true } });
  await page.route('**/rest/v1/rpc/lg_get_round_topic_preview*', (r) => r.fulfill({ json: { kind: 'point', id, text } }));
  await page.route('**/rest/v1/points*', (r) => r.fulfill({ json: { id, statement: text, first_validator_id: 'user-id-1', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', tags: [], system_tags: [], visibility: 'public', creator: null } }));
  await page.route('**/rest/v1/point_positions*', (r) => r.fulfill({ json: [position('user-id-1', 'Test Speaker', 'agree'), position('user-id-2', 'Test Listener', 'disagree')] }));
}

for (const [w, h] of [[1024, 720], [1280, 737], [1440, 800], [1280, 600], [768, 1024]] as const) {
  for (const phase of ['active-round', 'listener-answer', 'speaker-waiting']) {
    test(`${w}x${h} ${phase}: a round about a long point has no scrollbar`, async ({ page }) => {
      await withRealPoint(page);
      await open(page, w, h, `phase=${phase}&tiles=2&point=1`);
      // P1857 D83: below 1024 px the call has its phone layout, so the point is one line that opens to all of it.
      if (w < 1024) await page.getByTestId('listening-topic-line').click();
      if (h > 700) await expect(page.getByTestId('listening-round-point-card')).toBeVisible();
      else await expect(page.getByTestId('listening-topic-line')).toBeVisible();
      const scrolls = await settled(page, () => page.getByTestId('listening-round-thread').evaluate((el) =>
        [el, ...el.querySelectorAll('*')].filter((n) => /auto|scroll/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight + 1)
          .map((n) => `${n.getAttribute('data-testid') ?? n.className}: ${n.scrollHeight} in ${n.clientHeight}`)));
      expect(scrolls).toEqual([]);
    });
  }
}
