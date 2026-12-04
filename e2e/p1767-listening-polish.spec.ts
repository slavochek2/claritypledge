/**
 * @file p1767-listening-polish.spec.ts
 * @description P1767 measured in a real browser on the gate fixture: the number moves nothing, one possible listener is
 * picked, the end question is reachable and moves nothing, a 10/10 ends without it, and the tablet and 90-person stage.
 */
import { test, expect, type Page } from '@playwright/test';

const open = async (page: Page, w: number, h: number, query: string) => {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`/tree/_gate/listening-game?${query}`);
  await expect(page.getByTestId('p1725-gate-fixture')).toBeVisible();
  expect(await page.evaluate(() => window.innerWidth)).toBe(w);
};

/** Inside the panel only: the strap on your own tile also ends the round and carries the same name. */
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
  for (const phase of ['drafting', 'listener-answer']) {
    test(`${w}x${h} ${phase}: the hint and the first move move nothing on the card`, async ({ page }) => {
      await open(page, w, h, `phase=${phase}&tiles=4`);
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
      await expect(page.getByTestId('rating-number-row')).toHaveText('7/10');
      await expect(page.getByTestId('rating-empty-hint')).toHaveCount(0);
      expect(await cardParts(page)).toEqual(untouched);
    });
  }

  test(`${w}x${h}: with one possible listener the strap goes straight to the panel, no one to choose`, async ({ page }) => {
    await open(page, w, h, 'phase=two-idle&tiles=2');
    await page.locator('button[data-testid="tile-card-down"]').click();
    await expect(page.getByTestId('listening-draft-rating')).toBeVisible();
    await expect(page.getByText('Select as listener')).toHaveCount(0);
    await expect(page.getByTestId('listening-draft-partners')).toHaveCount(0);
    // The number and Submit are on screen and on top, with no scrolling (two stacked tiles used to push them under the bar).
    await settled(page, () => cardParts(page));
    for (const target of [page.getByTestId('listening-topic-open'), page.getByRole('slider'), page.getByRole('button', { name: 'Submit' })]) {
      const onTop = await target.evaluate((el) => {
        const b = el.getBoundingClientRect();
        return b.bottom <= window.innerHeight && el.contains(document.elementFromPoint(b.left + b.width / 2, b.bottom - 3));
      });
      expect(onTop).toBe(true);
    }
  });

  for (const tiles of [4, 6]) {
    for (const picked of [false, true]) {
      test(`${w}x${h}, ${tiles} people, ${picked ? 'one picked' : 'nobody picked'}: every listener label is whole and inside its tile`, async ({ page }) => {
        await open(page, w, h, `phase=${picked ? 'drafting' : 'two-idle'}&tiles=${tiles}`);
        if (!picked) await page.locator('button[data-testid="tile-card-down"]').click();
        const badges = page.getByTestId('tile-select-partner-badge');
        await expect(badges.first()).toBeVisible();
        await expect(page.getByTestId('tile-choose-dim')).toHaveCount(picked ? 0 : await badges.count());
        const bad = await badges.evaluateAll((els) => els.filter((el) => {
          const b = el.getBoundingClientRect();
          const t = el.closest('[data-testid="call-tile"]')!.getBoundingClientRect();
          const label = [...el.querySelectorAll('span')].filter((s) => s.offsetWidth > 0);
          return label.length !== 1 || label[0].scrollWidth > label[0].clientWidth || b.left < t.left - 1 || b.right > t.right + 1 || b.top < t.top - 1 || b.bottom > t.bottom + 1;
        }).map((el) => el.textContent));
        expect(bad).toEqual([]);
      });
    }
  }

  test(`${w}x${h}: "Add a point or story" sits at the top, centred, and its search opens inside the panel`, async ({ page }) => {
    await open(page, w, h, 'phase=drafting&tiles=4');
    const add = page.getByTestId('listening-topic-open');
    await expect(add).toBeVisible();
    const [off, gap] = await add.evaluate((el) => {
      const a = el.getBoundingClientRect();
      const head = document.querySelector('[data-testid="listening-panel-header"]')!.getBoundingClientRect();
      return [Math.abs((a.left + a.right - head.left - head.right) / 2), a.top - head.bottom];
    });
    expect(off).toBeLessThanOrEqual(2);
    // Optional, so a little down from the header where there is room (founder, second live test).
    expect(gap).toBeGreaterThanOrEqual(h > 700 ? 30 : 0);
    expect(gap).toBeLessThanOrEqual(h > 700 ? 64 : 20);
    await add.click();
    await expect(page.getByTestId('listening-panel-header')).toBeInViewport();
    const box = await page.getByTestId('listening-topic-sheet').evaluate((el) => {
      const b = el.getBoundingClientRect();
      const head = document.querySelector('[data-testid="listening-panel-header"]')!.getBoundingClientRect();
      const rating = document.querySelector('[data-testid="listening-draft-rating"]')!.getBoundingClientRect();
      return { below: b.top >= head.bottom, above: rating.height === 0 || b.bottom <= rating.top + 1, tall: b.height };
    });
    expect(box.below && box.above).toBe(true);
    expect(box.tall).toBeGreaterThanOrEqual(160);
    await page.getByRole('button', { name: 'Close search' }).click();
    await expect(add).toBeFocused();
    await expect(page.getByRole('slider')).toBeVisible();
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
      const header = page.getByTestId('listening-panel-header');
      const end = header.getByTestId('listening-end-round-button');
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
      expect(await settled(page, places)).toEqual(before);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('listening-end-confirm')).toHaveCount(0);
      await expect(end).toBeFocused();
    });
  }
}

for (const phase of ['mobile-drawer', 'verified-10']) {
  test(`768x1024 ${phase}: with the drawer open the pair is visible, no stage scroll, no clipped card`, async ({ page }) => {
    await open(page, 768, 1024, `phase=${phase}&tiles=6`);
    const drawer = (await page.getByTestId('call-mobile-drawer').boundingBox())!;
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
    const cards = page.locator('[data-testid="role-card-speaker"], [data-testid="role-card-listener"]');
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

for (const [w, h] of [[1280, 800], [768, 1024], [375, 667]] as const) {
  test(`${w}x${h}: 90 people, the same pair stays visible on the first, a middle and the last page`, async ({ page }) => {
    await open(page, w, h, 'phase=ring-active&tiles=90');
    const pages = Number((await page.getByTestId('meeting-page-indicator').innerText()).match(/of (\d+)/)![1]);
    expect(pages).toBeGreaterThan(2);
    const pair = page.getByTestId('meeting-pinned-tile');
    const names = () => pair.evaluateAll((els) => els.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ')));
    const others = () => page.getByTestId('call-group-grid').evaluate((e) => (e as HTMLElement).innerText);
    const firstPair = await names();
    expect(firstPair).toHaveLength(2);
    const seen = new Set<string>();
    const visible = async () => {
      for (const i of [0, 1]) {
        const b = (await pair.nth(i).boundingBox())!;
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.y + b.height).toBeLessThanOrEqual(h);
        expect(b.x + b.width).toBeLessThanOrEqual(w);
      }
      expect(await names()).toEqual(firstPair);
      seen.add(await others());
    };
    await visible();
    const middle = Math.ceil(pages / 2);
    for (let n = 1; n < pages; n += 1) {
      await page.getByTestId('meeting-page-next').click();
      if (n + 1 === middle || n + 1 === pages) await visible();
    }
    expect(seen.size).toBe(3);
    await page.getByTestId('meeting-page-prev').click();
    await expect(page.getByTestId('meeting-page-indicator')).toContainText(`Page ${pages - 1} of`);
    expect(await names()).toEqual(firstPair);
  });
}

for (const [w, h] of [[375, 667], [390, 844], [768, 1024], [1280, 800]] as const) {
  test(`${w}x${h}: the Listener's number and Submit are on screen without scrolling`, async ({ page }) => {
    await open(page, w, h, 'phase=listener-answer&tiles=4');
    await settled(page, () => cardParts(page));
    const fits = await page.getByRole('button', { name: 'Submit' }).evaluate((el) => {
      const b = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(b.left + b.width / 2, b.bottom - 1));
    });
    expect(fits).toBe(true);
  });
}

for (const [w, h] of [[375, 667], [1280, 800]] as const) {
  test(`${w}x${h}: idle cards hide only during a round, and come back when it ends`, async ({ page }) => {
    // user-id-3 opted in and is outside the pair.
    const bystander = page.locator('[data-testid="call-tile"][data-participant-id="user-id-3"]').first();
    await open(page, w, h, 'phase=incoming-request&tiles=4');
    await expect(bystander).toHaveAttribute('data-card-state', 'down');
    await open(page, w, h, 'phase=verified-10&tiles=4');
    // A phone's round shows only the pair beside the panel, so the bystander has no tile there at all.
    if (w >= 768) await expect(bystander).toHaveAttribute('data-card-state', 'none');
    else await expect(bystander).toHaveCount(0);
    await expect(page.getByTestId('tile-card-down')).toHaveCount(0);
    await page.getByTestId('listening-end-round-main').click();
    await expect(bystander).toHaveAttribute('data-card-state', 'down');
    // Mid-round with the panel closed, every tile is on the stage (phones too).
    await open(page, w, h, 'phase=ring-active&tiles=4');
    await expect(bystander).toHaveAttribute('data-card-state', 'none');
    await expect(page.getByTestId('tile-card-down')).toHaveCount(0);
  });
}

test('844x390: a phone held sideways keeps End round in the header at 10/10, and it ends at once', async ({ page }) => {
  await open(page, 844, 390, 'phase=verified-10&tiles=4');
  await expect(page.getByText('understood you perfectly')).toBeInViewport();
  await expect(page.getByTestId('listening-end-round-main')).toHaveCount(0);
  const end = page.getByTestId('listening-end-round-button');
  await expect(end).toHaveCSS('background-color', 'rgb(37, 99, 235)');
  await end.click();
  await expect(page.getByTestId('listening-end-confirm')).toHaveCount(0);
  await expect(page.getByTestId('listening-verified-10')).toHaveCount(0);
});

test('1280x800: a watcher\'s own idle card hides during a round, and the bell stays', async ({ page }) => {
  await open(page, 1280, 800, 'phase=watcher-thread&tiles=4');
  const own = page.locator('[data-testid="call-tile"][data-participant-id="user-id-3"]').first();
  await expect(own).toHaveAttribute('data-local', 'true');
  await expect(own).toHaveAttribute('data-card-state', 'none');
  await expect(own.getByTestId('tile-ring')).toBeVisible();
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
  test(`${w}x${h}: Accept to listen and Not now are whole inside the tile, and the button never fades`, async ({ page }) => {
    await open(page, w, h, 'phase=incoming-request&tiles=2');
    const bad = await page.getByTestId('tile-card-incoming').evaluate((el) => {
      const t = el.closest('[data-testid="call-tile"]')!.getBoundingClientRect();
      return [el.querySelector('[data-testid="tile-accept-round"] > span')!, el.querySelector('[data-testid="tile-not-now"]')!]
        .filter((e) => { const b = e.getBoundingClientRect(); return b.top < t.top || b.bottom > t.bottom || b.left < t.left || b.right > t.right; }).length;
    });
    expect(bad).toBe(0);
    // Bigger than the 11px idle cue on every size, phones included (founder, second live test).
    const font = await page.getByTestId('tile-accept-round').locator('> span').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(font).toBeGreaterThanOrEqual(14);
    for (let i = 0; i < 5; i++) {
      expect(await page.getByTestId('tile-accept-round').locator('> span').first().evaluate((e) => getComputedStyle(e).opacity)).toBe('1');
      await page.waitForTimeout(250);
    }
  });

  test(`${w}x${h}: the Listener's Submit is on screen without scrolling`, async ({ page }) => {
    await open(page, w, h, 'phase=listener-answer&tiles=2');
    await expect(page.getByRole('button', { name: 'Submit' })).toBeInViewport({ ratio: 1 });
  });
}

test('375x667: an incoming request says Accept', async ({ page }) => {
  await open(page, 375, 667, 'phase=incoming-request&tiles=2');
  const accept = page.getByTestId('tile-accept-round');
  await expect(accept).toHaveAccessibleName('Accept to listen');
  await expect(accept.getByText('Accept', { exact: true })).toBeVisible();
});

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
      return [...document.querySelectorAll('[data-testid="call-controls-bar"] button, [data-testid="tile-accept-round"], [data-testid="tile-not-now"], [data-testid="call-floating-top-row"] button')]
        .filter((b) => { if (b === n) return false; const r = b.getBoundingClientRect(); return r.width > 0 && r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top; })
        .map((b) => b.getAttribute('data-testid') ?? b.textContent);
    }));
    expect(covered).toEqual([]);
    await expect(notice).toHaveCount(0, { timeout: 8_000 });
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
      if (h > 700) await expect(page.getByTestId('listening-round-point-card')).toBeVisible();
      else await expect(page.getByTestId('listening-topic-line')).toBeVisible();
      const scrolls = await settled(page, () => page.getByTestId('listening-round-thread').evaluate((el) =>
        [el, ...el.querySelectorAll('*')].filter((n) => /auto|scroll/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight + 1)
          .map((n) => `${n.getAttribute('data-testid') ?? n.className}: ${n.scrollHeight} in ${n.clientHeight}`)));
      expect(scrolls).toEqual([]);
    });
  }
}
