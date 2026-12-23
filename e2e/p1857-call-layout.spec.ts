/**
 * @file p1857-call-layout.spec.ts
 * @description P1857: the new call screen measured in a real browser on the gate fixture, every round state at every
 * size. The call buttons and the next step are whole and reachable without scrolling, nothing scrolls the page, one
 * filled button at a time, and the words in the cards are never cut. The flow itself is p1857-calm-call-screen.spec.ts.
 */
import { test, expect, type Page } from '@playwright/test';

const SIZES = [[320, 568], [375, 667], [390, 844], [780, 360], [768, 1024], [1024, 768], [1280, 720]] as const;

/** Each state, and what the person must be able to press in it without scrolling. */
const STATES: Record<string, string[]> = {
  'cards-down': ['call-request-to-listen'],
  'before-yes': ['call-request-to-listen'],
  alone: [],
  asked: ['listening-waiting-cancel'],
  'incoming-request': ['listening-accept', 'listening-not-now'],
  'number-needed': ['listening-end-round-button', 'submit'],
  'listener-answer': ['listening-end-round-button', 'submit'],
  'speaker-waiting': ['listening-end-round-button'],
  'active-round': ['listening-end-round-button', 'slider'],
  'verified-10': ['listening-end-round-main'],
  // Round 7, D99: two others' round is a line under the top bar, with "See the round" and "Remind roles".
  others: ['call-see-round', 'remind-roles'],
};

async function open(page: Page, w: number, h: number, query: string) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`/tree/_gate/listening-game?${query}`);
  await expect(page.getByTestId('p1725-gate-fixture')).toBeVisible();
  await expect(page.getByTestId('call-tile').first()).toBeVisible();
  expect(await page.evaluate(() => window.innerWidth)).toBe(w);
}

const byName = (page: Page, name: string) => {
  if (name === 'submit') return page.getByRole('button', { name: 'Submit' });
  if (name === 'slider') return page.getByRole('slider');
  return page.getByTestId(name);
};

/** Whole on screen and on top: pressing anywhere on it presses it. */
async function expectPressable(page: Page, name: string) {
  const el = byName(page, name);
  await expect(el, name).toHaveCount(1);
  await expect.poll(() => el.evaluate((node) => {
    const b = node.getBoundingClientRect();
    if (b.top < 0 || b.left < 0 || b.bottom > window.innerHeight || b.right > window.innerWidth) return 'off the screen';
    const hit = [b.top + 4, b.top + b.height / 2, b.bottom - 4].every((y) => node.contains(document.elementFromPoint(b.left + b.width / 2, y)));
    return hit ? 'pressable' : 'covered';
  }), { message: name, timeout: 5_000 }).toBe('pressable');
}

const problems = (page: Page) => page.evaluate(() => {
  const out: string[] = [];
  const doc = document.documentElement;
  if (doc.scrollWidth > window.innerWidth) out.push(`page scrolls sideways: ${doc.scrollWidth}`);
  if (doc.scrollHeight > window.innerHeight + 1) out.push(`page scrolls down: ${doc.scrollHeight}`);
  const shown = (e: Element) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  // Founder rule (D19): one filled blue button at a time. The call's own round buttons are not actions of the step.
  const bar = document.querySelector('[data-testid="call-controls-bar"]');
  const filled = [...document.querySelectorAll('button, a')].filter((b) => shown(b) && !bar?.contains(b) && getComputedStyle(b).backgroundColor === 'rgb(37, 99, 235)');
  if (filled.length > 1) out.push(`filled buttons: ${filled.map((b) => b.textContent).join(' + ')}`);
  for (const card of document.querySelectorAll('[data-testid="tile-role-card"]')) {
    // Round 11, D127: the coloured card inside hides what does not fit, so its own scroll size never told: the words' box does.
    const box = card.querySelector('[data-testid^="role-card-"]')?.getBoundingClientRect();
    if (!shown(card) || !box) continue;
    const words = [...card.querySelectorAll('p, span')].filter(shown).map((e) => e.getBoundingClientRect());
    if (words.some((b) => b.bottom > box.bottom + 0.1 || b.right > box.right + 0.1)) out.push(`card words cut: ${card.textContent?.slice(0, 20)}`);
  }
  return out;
});

for (const [w, h] of SIZES) {
  for (const kind of ['dm', 'group'] as const) {
    test(`${w}x${h} ${kind}: in every state the step and the call buttons are whole, and nothing scrolls`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      for (const [phase, needed] of Object.entries(STATES)) {
        await test.step(phase, async () => {
          if (kind === 'dm' && phase === 'others') return;
          await open(page, w, h, `phase=${phase}&${kind === 'dm' ? 'kind=dm' : 'tiles=5'}`);
          for (const name of [...needed, 'call-chat', 'call-more']) await expectPressable(page, name);
          if (needed.includes('submit')) {
            const [handle, submit] = [(await byName(page, 'slider').boundingBox())!, (await byName(page, 'submit').boundingBox())!];
            expect(submit.y, `${phase}: a finger on the slider cannot press Submit`).toBeGreaterThanOrEqual(handle.y + handle.height - 0.5);
          }
          await expect.poll(() => problems(page), { message: phase, timeout: 5_000 }).toEqual([]);
        });
      }
      expect(errors).toEqual([]);
    });
  }
}

for (const [w, h] of SIZES) {
  test(`${w}x${h}: the end question is whole, Escape keeps the round and gives the button back its focus`, async ({ page }) => {
    for (const phase of ['active-round', 'speaker-waiting', 'host-watcher']) {
      await open(page, w, h, `phase=${phase}&tiles=4`);
      const end = page.getByTestId('listening-end-round-button');
      await end.click();
      for (const id of ['listening-end-confirm-yes', 'listening-end-confirm-no']) await expectPressable(page, id);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('listening-end-confirm')).toHaveCount(0);
      await expect(end).toBeFocused();
    }
  });
}

// Review r2 (D102): only a panel that can end the round keeps the end question's room in a watcher's phone sheet; someone who
// only watches has no question, so closing the point gives all the room back. A host who watches can end it, and keeps the room.
// Round 9, D112 put Cancel beside "Waiting for …", inside the part that scrolls, so a long point took it out of reach (D83).
test('the asker\'s Cancel stays in reach while the point under it scrolls to its end', async ({ page }) => {
  for (const [w, h] of [[320, 568], [320, 640], [375, 667]] as const) {
    await open(page, w, h, 'phase=asked&tiles=2&point=1');
    const line = page.getByTestId('listening-topic-line').filter({ visible: true });
    if ((await line.getAttribute('aria-expanded')) === 'false') await line.click();
    const info = page.getByTestId('listening-round-info').filter({ visible: true });
    await expect.poll(() => info.evaluate((e) => { e.scrollTop = e.scrollHeight; return e.scrollTop; }), { message: `${w}x${h}: it scrolls` }).toBeGreaterThan(0);
    await expect(page.getByTestId('listening-waiting-cancel').filter({ visible: true })).toBeInViewport({ ratio: 1 });
    await expectPressable(page, 'listening-waiting-cancel');
  }
});

test('375x667: a watcher\'s sheet keeps the end question\'s room only when the watcher can end the round', async ({ page }) => {
  await open(page, 375, 667, 'phase=watcher-thread&tiles=4');
  await expect(page.getByTestId('listening-round-thread')).toBeVisible();
  await expect(page.getByTestId('listening-end-round-button')).toHaveCount(0);
  await expect(page.locator('[data-round-area]')).toHaveCount(0);
  // Review r3: nothing else in the plain watcher's sheet keeps the question's floor (the host's end question moving nothing is p1767's).
  const floors = await page.getByTestId('call-mobile-drawer').evaluate((el) =>
    [el, ...el.querySelectorAll('*')].filter((n) => parseFloat(getComputedStyle(n).minHeight) >= 180).length);
  expect(floors).toBe(0);
  await open(page, 375, 667, 'phase=host-watcher&tiles=4');
  await expect(page.getByTestId('listening-end-round-button')).toHaveCount(1);
  await expect(page.locator('[data-round-area]')).toHaveCount(1);
  expect(await page.locator('[data-round-area]').evaluate((el) => getComputedStyle(el).minHeight)).toBe('180px');
});

test('a person who only watches can end nothing and has no slider', async ({ page }) => {
  await open(page, 1280, 720, 'phase=watcher-thread&tiles=4');
  await expect(page.getByTestId('listening-round-thread')).toBeVisible();
  await expect(page.getByTestId('listening-end-round-button')).toHaveCount(0);
  await expect(page.getByRole('slider')).toHaveCount(0);
});

for (const [w, h] of [[320, 568], [375, 667], [1280, 720]] as const) {
  test(`${w}x${h}: a new message's preview covers no button, and the count stays after it goes`, async ({ page }) => {
    await open(page, w, h, 'phase=incoming-request&tiles=2&unread=3');
    const notice = page.getByTestId('call-chat-notice');
    await expect(notice).toBeInViewport({ ratio: 1 });
    for (const id of ['listening-accept', 'listening-not-now', 'call-chat', 'call-minimise']) await expectPressable(page, id);
    await expect(notice).toHaveCount(0, { timeout: 12_000 }); // round 9, D113: 8 seconds, was 6
    await expect(page.getByTestId('round-button-count')).toHaveText('3');
  });
}

/** During a round: the pair whole on screen, and no words or card sticking out of a picture. Cards slide in, so poll. */
const pairProblems = (page: Page) => page.getByTestId('meeting-pinned-tile').evaluateAll((tiles) => {
  const out = tiles.length === 2 ? [] : [`${tiles.length} in the pair`];
  for (const tile of tiles) {
    const t = tile.getBoundingClientRect();
    if (t.top < 0 || t.left < 0 || t.bottom > window.innerHeight + 1 || t.right > window.innerWidth + 1 || t.height < 40) out.push('a person is not whole on screen');
    for (const el of tile.querySelectorAll('*')) {
      if (el.closest('.sr-only') || ![...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim())) continue;
      const b = el.getBoundingClientRect();
      if (b.width > 0 && (b.left < t.left - 1 || b.right > t.right + 1 || b.top < t.top - 1 || b.bottom > t.bottom + 1)) out.push(`sticks out: ${el.textContent?.trim().slice(0, 30)}`);
    }
    // Round 3 visual check, round 4 D50: a camera-off picture's initials never sit on the name row (a 320 px group pair's
    // rows are ~28 px).
    const wave = tile.querySelector('[data-testid="tile-avatar"]');
    const name = tile.querySelector('[data-testid="call-tile-name"]');
    if (wave && name && getComputedStyle(wave).display !== 'none') {
      const [a, n] = [wave.getBoundingClientRect(), name.getBoundingClientRect()];
      if (a.bottom > n.top + 1 && a.top < n.bottom - 1 && a.right > n.left + 1 && a.left < n.right - 1) out.push('the initials cover a name');
    }
  }
  return out;
});

for (const [w, h] of [...SIZES, [667, 375], [640, 500], [600, 400]] as const) {
  test(`${w}x${h}: in a round with six people the pair is whole, and Remind roles covers nobody`, async ({ page }) => {
    for (const phase of ['active-round', 'verified-10', 'watcher-thread', 'others']) {
      await open(page, w, h, `phase=${phase}&tiles=6`);
      // Round 7, D100 (it replaced D39's "a watcher's pictures do not change"): a watcher's window has the pair too.
      await expect.poll(() => pairProblems(page), { message: phase, timeout: 5_000 }).toEqual([]);
      const stage = await page.getByTestId('call-stage-viewport').evaluate((el) => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth]);
      expect(Math.max(...stage), `${phase}: the stage scrolls`).toBeLessThanOrEqual(1);
      // Round 7, D99: "Remind roles" for everyone while the round runs (the round's panel, or the line under the top bar),
      // where it covers no picture of the pair (D99: "nothing covers a picture").
      if (phase === 'verified-10') continue;
      await expectPressable(page, 'remind-roles');
      // D102: held sideways a watcher's round sheet covers the call (round 6, D82), Remind roles with it: the sheet starts under the
      // top bar and holds Remind roles (review r3: the overlap check it replaces).
      if (phase === 'watcher-thread' && h <= 500) {
        // Review r4: it starts right under the top bar (top-12) and reaches the bottom of the call, so it covers the pictures.
        const sheet = (await page.getByTestId('call-mobile-drawer').boundingBox())!;
        expect(sheet.y, `${phase}: the sheet starts under the top bar`).toBeGreaterThanOrEqual(47);
        expect(sheet.y, `${phase}: the sheet starts under the top bar`).toBeLessThanOrEqual(49);
        expect(sheet.y + sheet.height, `${phase}: the sheet reaches the bottom`).toBeGreaterThanOrEqual(h - 1);
        await expect(page.getByTestId('call-mobile-drawer').getByTestId('remind-roles')).toBeVisible();
        continue;
      }
      const bell = (await page.getByTestId('remind-roles').boundingBox())!;
      for (const tile of await page.getByTestId('meeting-pinned-tile').all()) {
        const t = (await tile.boundingBox())!;
        const over = bell.x < t.x + t.width && bell.x + bell.width > t.x && bell.y < t.y + t.height && bell.y + bell.height > t.y;
        expect(over, `${phase}: Remind roles covers a person`).toBe(false);
      }
    }
  });
}

// The separate visual check, round 4: what stood behind something else in the pictures. 650 px high is a 720 px window
// with the call's plan notice showing, which takes room from the pictures.
for (const [w, h, tiles] of [[1024, 768, 4], [1280, 650, 3], [1280, 720, 6], [1440, 900, 6]] as const) {
  // Round 7, D99: the card about two others' round became a line under the top bar, which the pictures make room for.
  test(`${w}x${h}, ${tiles} people: a watcher sees both role cards whole under the line about two others' round`, async ({ page }) => {
    await open(page, w, h, `phase=others&tiles=${tiles}`);
    const card = (await page.getByTestId('call-round-line').locator('> div').boundingBox())!;
    const roles = page.getByTestId('tile-role-card');
    await expect(roles).toHaveCount(2);
    for (const role of await roles.all()) {
      const b = (await role.boundingBox())!;
      const over = card.x < b.x + b.width && card.x + card.width > b.x && card.y < b.y + b.height && card.y + card.height > b.y;
      expect(over, 'the card covers a role card').toBe(false);
    }
  });
}

for (const [w, h] of [[667, 375], [780, 360], [844, 390]] as const) {
  test(`${w}x${h}: held sideways, both people's numbers show without scrolling`, async ({ page }) => {
    await open(page, w, h, 'phase=active-round&kind=dm');
    await expect(page.getByTestId('journey-row')).toHaveCount(2);
    for (const row of await page.getByTestId('journey-row').all()) await expect(row).toBeInViewport({ ratio: 1 });
  });
}

// Round 7, D102: a phone shows the strip during a round only from 720 px high (it was 600, D53), so 375 is measured at 812.
for (const [w, h] of [[375, 812], [390, 844]] as const) {
  test(`${w}x${h}: in the small pictures of the others, the name stands under the person`, async ({ page }) => {
    await open(page, w, h, 'phase=active-round&tiles=5');
    const tiles = page.getByTestId('call-strip').getByTestId('call-tile');
    await expect(tiles).toHaveCount(3);
    for (const tile of await tiles.all()) {
      const person = (await tile.locator('.rounded-full').first().boundingBox())!;
      const name = (await tile.getByTestId('call-tile-name').locator('xpath=..').boundingBox())!;
      expect(person.y + person.height).toBeLessThanOrEqual(name.y + 1);
    }
  });
}

/** What of a shared screen the top bar's own buttons and words cover. */
const underTopBar = (page: Page) => page.evaluate(() => {
  const out: string[] = [];
  const row = document.querySelector('[data-testid="call-top-row"]')!;
  const bar = [...row.querySelectorAll('button, [data-testid="call-title"], [data-testid="call-screen-status"]')].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 1);
  const parts = ['call-share', 'call-share-line', 'call-sharer-notice', 'call-share-strip', 'meeting-pinned-tile'];
  let seen = 0;
  for (const el of document.querySelectorAll(parts.map((id) => `[data-testid="${id}"]`).join(','))) {
    const b = el.getBoundingClientRect();
    if (b.width < 1) continue;
    seen += 1;
    if (b.width < 40 || b.height < 40) out.push(`${el.getAttribute('data-testid')} is ${Math.round(b.width)}x${Math.round(b.height)}`);
    if (bar.some((t) => t.left < b.right - 1 && t.right > b.left + 1 && t.top < b.bottom - 1 && t.bottom > b.top + 1)) out.push(`${el.getAttribute('data-testid')} under the top bar`);
  }
  for (const strip of document.querySelectorAll('[data-testid="call-share-strip"]')) {
    const s = strip.getBoundingClientRect();
    for (const tile of strip.querySelectorAll('[data-testid="call-tile"]')) {
      const t = tile.getBoundingClientRect();
      if (t.top < s.top - 1 || t.bottom > s.bottom + 1 || t.left < s.left - 1 || t.right > s.right + 1) out.push('a person sticks out of the strip');
    }
  }
  return seen && bar.length ? out : ['nothing to measure'];
});

for (const [w, h] of [...SIZES, [667, 375]] as const) {
  test(`${w}x${h}: a shared screen, its line and the people beside it are never under the top bar`, async ({ page }) => {
    for (const share of ['them', 'me']) {
      for (const phase of ['before-yes', 'active-round']) {
        await open(page, w, h, `phase=${phase}&tiles=4&share=${share}`);
        await expect.poll(() => underTopBar(page), { message: `${share}, ${phase}`, timeout: 5_000 }).toEqual([]);
      }
    }
  });
}

for (const [w, h] of [[320, 568], [375, 667]] as const) {
  test(`${w}x${h}: a long name stops before your own small picture`, async ({ page }) => {
    await open(page, w, h, 'phase=before-yes&kind=dm');
    const name = page.getByTestId('call-duo').getByTestId('call-tile-name').first();
    await name.evaluate((el) => { el.textContent = 'Example Person With A Very Long Family Name'; });
    const row = (await name.locator('xpath=../..').boundingBox())!;
    const mine = (await page.getByTestId('call-self-view').boundingBox())!;
    expect(row.x + row.width).toBeLessThanOrEqual(mine.x);
  });
}

/** P1857 round 7, D103: on a phone the transcription is a mark beside the time, but a recording's note still shows in full,
 *  on a line of its own (the build note under D103), so with a recording the labels are the full ones on a phone too. */
for (const [w, h] of [[320, 568], [375, 667], [1024, 768]] as const) {
  test(`${w}x${h}: Recording never covers Join while someone else transcribes`, async ({ page }) => {
    await open(page, w, h, 'phase=before-yes&kind=dm&video=1&other=1&recording=1');
    const join = page.getByTestId('call-live-session').getByRole('button');
    await expect(page.getByTestId('call-activity-labels')).toBeVisible();
    const free = await join.evaluate((node) => {
      const b = node.getBoundingClientRect();
      return [b.left + 6, b.left + b.width / 2, b.right - 6].every((x) => node.contains(document.elementFromPoint(x, b.top + b.height / 2)));
    });
    expect(free, 'Join can be pressed').toBe(true);
  });
}

for (const [w, h] of [[320, 568], [375, 667]] as const) {
  for (const [share, line] of [['them', 'call-share-line'], ['me', 'call-sharer-notice']] as const) {
    test(`${w}x${h}, shared by ${share}: the sharing line and the Join line stand one under the other`, async ({ page }) => {
      await open(page, w, h, `phase=number-needed&kind=dm&video=1&other=1&share=${share}`);
      const join = (await page.getByTestId('call-live-session').boundingBox())!;
      const sharing = (await page.getByTestId(line).boundingBox())!;
      expect(sharing.y).toBeGreaterThanOrEqual(join.y + join.height - 1);
      const tile = (await page.getByTestId('meeting-pinned-tile').first().boundingBox())!;
      expect(tile.y).toBeGreaterThanOrEqual(sharing.y + sharing.height - 1);
      await expectPressable(page, share === 'me' ? 'call-sharer-stop' : 'call-share-line');
    });
  }
}

for (const [w, h] of [[320, 568], [375, 667]] as const) {
  // Round 7, D103 (it replaced "Recording has its own line under the sharing line"): the mark is in the top bar, above both.
  test(`${w}x${h}: Recording, Join and the sharing line each have their own line`, async ({ page }) => {
    await open(page, w, h, 'phase=number-needed&kind=dm&video=1&other=1&share=them&recording=1');
    const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
    const [join, sharing, label] = [await box('call-live-session'), await box('call-share-line'), await box('call-activity-labels')];
    expect(sharing.y).toBeGreaterThanOrEqual(join.y + join.height - 1);
    expect(label.y).toBeGreaterThanOrEqual(sharing.y + sharing.height - 1);
  });
}

for (const [w, h] of [[320, 568], [375, 667], [1280, 800]] as const) {
  test(`${w}x${h}: your own round has the one filled button, Join is outlined (D19)`, async ({ page }) => {
    for (const phase of ['incoming-request', 'number-needed', 'verified-10']) {
      await open(page, w, h, `phase=${phase}&kind=dm&video=1&other=1`);
      await expectPressable(page, 'call-live-session');
      const join = (await page.getByTestId('call-live-session').boundingBox())!;
      // P1857 D56: while a request only waits nothing is laid out for a round, so the other person still fills the stage
      // behind the top bar's lines, as outside a round.
      if (phase !== 'incoming-request') for (const tile of await page.getByTestId('call-tile').all()) expect((await tile.boundingBox())!.y, phase).toBeGreaterThanOrEqual(join.y + join.height - 1);
      await expect.poll(() => problems(page), { message: phase, timeout: 5_000 }).toEqual([]);
    }
  });
}

// Round 11, D122 replaces "your own small picture shows your whole first name beside the connection bars": on a phone it has no
// name, bars only while weak, and more room for a wide camera (it was 81 x 46 px).
for (const [w, h] of [[320, 568], [375, 667], [370, 674]] as const) {
  test(`${w}x${h}: D122: your own small picture has no name, and a wide camera draws 144 x 81 px`, async ({ page }) => {
    await open(page, w, h, 'phase=before-yes&kind=dm&video=1');
    const mine = page.getByTestId('call-self-view');
    await expect(mine.getByTestId('call-tile-name')).toHaveCount(0);
    await expect(mine.getByTestId('connection-bars')).toHaveCount(0);
    await open(page, w, h, 'phase=before-yes&kind=dm&video=1&bars=1');
    await expect(mine.getByTestId('connection-bars'), 'a weak connection shows').toHaveCount(1);
    await open(page, w, h, 'phase=before-yes&kind=dm&video=1');
    for (const [size, drawn] of [[[1280, 720], [144, 81]], [[720, 1280], [81, 144]]] as const) {
      await mine.locator('video').evaluate((v: HTMLVideoElement, [vw, vh]) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: vw, height: vh });
        const draw = () => { canvas.getContext('2d')?.fillRect(0, 0, vw, vh); requestAnimationFrame(draw); };
        draw();
        v.srcObject = canvas.captureStream(10); v.muted = true; void v.play().catch(() => undefined);
      }, size);
      await expect.poll(async () => { const b = (await mine.getByTestId('call-tile').boundingBox())!; return [Math.round(b.width), Math.round(b.height)]; }, { message: size.join('x'), timeout: 8_000 }).toEqual(drawn);
      const [b, bar] = [(await mine.boundingBox())!, (await page.getByTestId('call-controls-bar').boundingBox())!];
      expect(b.x + b.width).toBeLessThanOrEqual(w);
      expect(b.y + b.height, 'above the call\'s buttons').toBeLessThanOrEqual(bar.y + 1);
      await expect.poll(() => problems(page), { timeout: 5_000 }).toEqual([]);
    }
  });
}

// Round 11, D123: a story round says "See the story" and nothing of the story, at every size; a point round keeps its text line.
for (const [w, h] of [[320, 568], [375, 667], [1280, 720], [1440, 900]] as const) {
  test(`${w}x${h}: D123: a story is one quiet line that can be pressed, in every step`, async ({ page }) => {
    for (const phase of ['asked', 'number-needed', 'speaker-waiting', 'active-round']) {
      await open(page, w, h, `phase=${phase}&kind=dm&story=1`);
      const line = page.getByTestId('listening-topic-line');
      await expect(line, phase).toHaveText('See the story');
      await expect(page.getByTestId('listening-round-topic'), phase).toHaveText('See the story');
      await line.scrollIntoViewIfNeeded(); // 320 x 568 with both answers: below the fold of the part that scrolls, as a point's line is
      await expectPressable(page, 'listening-topic-line');
      const reach = await line.evaluate((e) => {
        const b = e.getBoundingClientRect(); const x = b.left + 30; let [top, bottom] = [b.top, b.bottom];
        while (e.contains(document.elementFromPoint(x, top - 1))) top -= 1;
        while (e.contains(document.elementFromPoint(x, bottom + 1))) bottom += 1;
        return bottom - top;
      });
      if (phase !== 'active-round' || h > 600) expect(reach, `${phase}: 40 px to tap`).toBeGreaterThanOrEqual(39);
      for (const name of STATES[phase]!) await expectPressable(page, name);
      await expect.poll(() => problems(page), { message: phase, timeout: 5_000 }).toEqual([]);
    }
  });
}

// Round 11, D124: at 10/10 the card goes. D126: the ends of the scale stand under the slider and over nothing else.
for (const [w, h] of [[320, 568], [320, 700], [375, 667], [375, 812], [1280, 720]] as const) {
  test(`${w}x${h}: D124: at 10/10 the point and the story are gone; D126: the ends stand under the slider`, async ({ page }) => {
    for (const about of ['point=1', 'story=1']) {
      await open(page, w, h, `phase=verified-10&kind=dm&${about}`);
      await expect(page.getByTestId('listening-verified-10')).toBeVisible();
      await expect(page.getByTestId('listening-round-topic'), about).toHaveCount(0);
    }
    for (const [phase, id] of [['number-needed', 'rating-label-row'], ['active-round', 'listening-slider-ends']] as const) {
      await open(page, w, h, `phase=${phase}&kind=dm&point=1`);
      const ends = page.getByTestId(id);
      const slider = (await page.getByRole('slider').boundingBox())!;
      const shows = h > (phase === 'number-needed' ? 600 : 700); // a shorter screen has no room for them, as before the round
      for (const word of ['Not at all', 'Complete cognitive understanding']) {
        const label = ends.getByText(word);
        await expect(label, `${phase}, ${word}`).toBeVisible({ visible: shows });
        if (!shows) continue;
        const row = (await label.boundingBox())!;
        expect(row.y, `${phase}, ${word}: clear of the slider's thumb`).toBeGreaterThanOrEqual(slider.y + slider.height / 2 + 11);
        expect(row.x, `${phase}, ${word}: from the slider's start`).toBeGreaterThanOrEqual(slider.x - 12);
        expect(row.x + row.width, `${phase}, ${word}: to the slider's end`).toBeLessThanOrEqual(slider.x + slider.width + 12);
        if (phase === 'number-needed') expect((await page.getByRole('button', { name: 'Submit' }).boundingBox())!.y, 'over Submit').toBeGreaterThanOrEqual(row.y + row.height - 0.5);
      }
      if (phase === 'number-needed') { // Submit with no number: the line that says why stands clear of the slider and moves nothing
        const submit = page.getByRole('button', { name: 'Submit' });
        const before = (await submit.boundingBox())!.y;
        await submit.click();
        const hint = (await page.getByTestId('rating-empty-hint').boundingBox())!;
        const middle = slider.y + slider.height / 2;
        expect(hint.y >= middle + 11 || hint.y + hint.height <= middle - 8, `the hint is clear of the slider (${hint.y}, ${middle})`).toBe(true);
        expect((await submit.boundingBox())!.y).toBe(before);
      }
    }
  });
}

// Round 11, D127 (the founder's 370 x 674 window): a card a fraction of a pixel narrower than its rounded width wrapped one line
// more when drawn than when measured, and lost its last line. Every half pixel round that size, and the size itself.
test('370x674: D127: the role cards show all their words, at every fraction of a pixel round the size that cut them', async ({ page }) => {
  // The founder's screenshot was taken while transcribing. The job itself must show: the role alone would also "fit".
  for (const about of ['point=1', 'story=1', 'other=1', 'point=1&transcribe=on', 'story=1&transcribe=on']) {
    await open(page, 370, 674, `phase=number-needed&kind=dm&video=1&${about}`);
    await expect(page.getByTestId('role-card-speaker'), about).toContainText('Ask questions to test understanding.');
    await expect(page.getByTestId('role-card-listener'), about).toContainText('Ask open questions.');
    await expect.poll(() => problems(page), { message: about, timeout: 5_000 }).toEqual([]);
  }
  const cut = await page.evaluate(async () => {
    const cards = [...document.querySelectorAll<HTMLElement>('[data-testid="tile-role-card"]')];
    const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const out: string[] = [];
    let [measured, withJob] = [0, 0];
    for (let w = 156; w < 164; w += 0.5) for (let h = 104; h <= 124; h += 2) {
      for (const c of cards) Object.assign(c.style, { width: `${w}px`, maxWidth: 'none', height: `${h}px`, flex: 'none' });
      await frame();
      for (const c of cards) {
        const bottom = Math.min(c.getBoundingClientRect().bottom, c.querySelector('[data-testid^="role-card-"]')!.getBoundingClientRect().bottom);
        const over = Math.max(...[...c.querySelectorAll('p, span')].map((e) => e.getBoundingClientRect().bottom)) - bottom;
        measured += 1;
        if (/understanding\.|open questions\./.test(c.textContent!)) withJob += 1;
        if (over > 0.1) out.push(`${w}x${h} ${c.textContent!.slice(0, 8)} ${over.toFixed(1)}`);
      }
    }
    return { out, measured, withJob };
  });
  expect(cut.measured).toBeGreaterThan(300);
  expect(cut.withJob, 'the job shows in every one of them').toBe(cut.measured);
  expect(cut.out).toEqual([]);
});

for (const [w, h] of [[375, 667], [768, 1024]] as const) {
  test(`${w}x${h}: with no round, a shared screen starts under the Join line`, async ({ page }) => {
    await open(page, w, h, 'phase=before-yes&kind=dm&video=1&other=1&share=them');
    const join = (await page.getByTestId('call-live-session').boundingBox())!;
    for (const id of ['call-share', 'call-share-strip']) {
      expect((await page.getByTestId(id).boundingBox())!.y, id).toBeGreaterThanOrEqual(join.y + join.height - 1);
    }
  });
}

for (const [w, h] of [[320, 568], [375, 667]] as const) {
  test(`${w}x${h}: the Recording label alone covers neither Minimise nor the people button`, async ({ page }) => {
    await open(page, w, h, 'phase=before-yes&kind=dm&video=1&recording=1');
    await expect(page.getByTestId('call-activity-labels')).toBeVisible();
    await expectPressable(page, 'call-minimise');
    await expectPressable(page, 'call-people');
    const label = (await page.getByTestId('call-activity-labels').boundingBox())!;
    expect(label.x).toBeGreaterThanOrEqual(0);
    expect(label.x + label.width).toBeLessThanOrEqual(w);
  });
}

test('1280x720: a point or story that loads late cannot move the buttons from under a press', async ({ page }) => {
  await open(page, 1280, 720, 'phase=incoming-request&kind=dm&video=1&point=1');
  const accept = page.getByTestId('listening-accept');
  const before = (await accept.boundingBox())!;
  // D72: the notice says only "See the point" until you press it, so what loads has no place in it to grow. Round 8, D107:
  // the one control replaced "About a point" and "Show all".
  await expect(page.getByTestId('request-topic')).toHaveText('See the point');
  await expect(page.getByTestId('listening-round-topic')).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect((await accept.boundingBox())!.y).toBe(before.y);
});

for (const [w, h] of [[1024, 768], [1280, 720]] as const) {
  for (const opener of ['call-people', 'call-more']) {
    test(`${w}x${h}: with ${opener} open, your round is one press away above the call buttons`, async ({ page }) => {
      await open(page, w, h, 'phase=active-round&kind=dm&video=1');
      await page.getByTestId(opener).click();
      await expect(page.getByTestId('call-round-return')).toContainText('Back to round'); // D69
      await expectPressable(page, 'call-round-return');
      expect(await problems(page)).toEqual([]);
      await page.getByTestId('call-round-return').click();
      await expect(page.getByTestId('call-round-return')).toHaveCount(0);
    });
  }
}

// Round 2, D24 (founder, 2026-12-17): beside the picture the role card shows the job while the number question and
// while the sliders are up; the number question ends at Submit, with no empty band under it. Round 4, D51 and D52 (these
// replace D41): each card names its wearer's role and that role's own job; no "I am", no "Your job". D54: no band above
// the question either, and its words use the sheet's width.
for (const phase of ['number-needed', 'active-round'] as const) {
  test(`375x667 dm ${phase}: both cards show their own role's job, and nothing empty sits around the question`, async ({ page }) => {
    await open(page, 375, 667, `phase=${phase}&kind=dm&video=1`);
    const cards = page.getByTestId('tile-role-card');
    await expect(cards).toHaveCount(2);
    for (const card of await cards.all()) {
      await expect(card.getByTestId('role-card-job')).toBeVisible();
      await expect(card.getByTestId('tile-role-only')).toBeHidden();
      await expect(card).not.toContainText(/i am|your job/i);
    }
    await expect(cards.filter({ hasText: 'LISTENER' })).toContainText('Explain back what they mean.');
    await expect(cards.filter({ hasText: 'SPEAKER' })).toContainText("Share what's missing.");
    if (phase === 'number-needed') {
      const step = (await page.getByTestId('next-step').boundingBox())!;
      const submit = (await page.getByRole('button', { name: 'Submit' }).boundingBox())!;
      expect(step.y + step.height - (submit.y + submit.height), 'space under Submit, End round in its bar included').toBeLessThanOrEqual(80);
      const head = (await page.getByTestId('listening-panel-header').boundingBox())!;
      const question = (await page.getByTestId('next-step').getByRole('heading', { level: 2 }).boundingBox())!;
      expect(question.y - (head.y + head.height), 'space above the question (D54)').toBeLessThanOrEqual(24);
      expect(question.width, 'the question uses the sheet (D54)').toBeGreaterThanOrEqual(step.width - 32);
    }
  });
}

// D24, D73 (the words), D65 (the arrow is Hide): folded at 320 px, "your rating is needed" stays whole and the name gives way, here a 12-letter first name.
test('320x568 dm: the folded line keeps "your rating is needed" whole beside a 12-letter name', async ({ page }) => {
  await open(page, 320, 568, 'phase=number-needed&kind=dm&video=1');
  await page.getByTestId('round-hide').first().click();
  const line = page.getByTestId('round-folded-line');
  await expect(line).toContainText('your rating is needed');
  const fit = await line.evaluate((el) => {
    (el.children[0] as HTMLElement).textContent = 'Round with Christabella';
    const says = el.children[1] as HTMLElement;
    const who = el.children[0] as HTMLElement;
    return { saysWhole: says.scrollWidth <= says.clientWidth, whoCut: who.scrollWidth > who.clientWidth, inside: el.getBoundingClientRect().right <= innerWidth };
  });
  expect(fit).toEqual({ saysWhole: true, whoCut: true, inside: true });
  await expectPressable(page, 'round-unfold');
});

// D24 (review round 1, Opus): a shown job is never cut. The job's height depends on the card's width, so at heights where
// it would not fit the card shows the role alone (measured: 320x640 during the number question cut it at one threshold).
for (const [w, h] of [[320, 640], [320, 700], [360, 640], [375, 600], [412, 732]] as const) {
  test(`${w}x${h} dm: a role card shows its whole job or the role alone, never a cut job`, async ({ page }) => {
    for (const phase of ['number-needed', 'active-round', 'listener-answer']) {
      await open(page, w, h, `phase=${phase}&kind=dm&video=1`);
      // D41: the card (its first child) holds the job or the role alone; a job that does not fit overflows the card.
      const cut = await page.getByTestId('tile-role-card').evaluateAll((cards) => cards.filter((c) => {
        const card = c.firstElementChild as HTMLElement | null;
        return card !== null && card.scrollHeight > card.clientHeight + 1;
      }).length);
      expect(cut, `${phase}: cards with a cut job`).toBe(0);
    }
  });
}

// D60: on a desktop no picture loses more than a tenth of its height or width, wide or upright, in every arrangement. Each
// picture plays a drawn video of that shape, and the cut is measured from the drawn box and the video's own size.
for (const [w, h] of [[1280, 720], [1440, 900], [1900, 800]] as const) {
  test(`${w}x${h}: a wide and an upright picture each lose at most a tenth, in a call of two and in a group (D60)`, async ({ page }) => {
    test.setTimeout(90_000);
    for (const query of ['kind=dm&phase=idle', 'kind=dm&phase=number-needed', 'kind=dm&phase=active-round', 'kind=group&tiles=4&phase=idle', 'kind=group&tiles=6&phase=idle', 'kind=group&tiles=9&phase=idle']) {
      await open(page, w, h, `${query}&video=1`);
      for (const size of [[1280, 720], [720, 1280]] as const) {
        const playing = await page.evaluate(([vidW, vidH]) => {
          const videos = [...document.querySelectorAll<HTMLVideoElement>('[data-testid="call-tile"] video')];
          const canvas = Object.assign(document.createElement('canvas'), { width: vidW, height: vidH });
          const draw = () => { canvas.getContext('2d')?.fillRect(0, 0, vidW, vidH); requestAnimationFrame(draw); };
          draw();
          for (const v of videos) { v.srcObject = canvas.captureStream(10); v.muted = true; void v.play().catch(() => undefined); }
          return videos.length;
        }, size);
        expect(playing, query).toBeGreaterThan(0);
        await expect.poll(() => page.evaluate(([vidW, vidH]) => {
          const all = [...document.querySelectorAll<HTMLVideoElement>('[data-testid="call-tile"] video')];
          if (!all.every((v) => v.videoWidth === vidW && v.videoHeight === vidH)) return 1;
          return Math.max(...all.filter((v) => v.offsetParent !== null).map((v) => {
            const b = v.getBoundingClientRect();
            const [box, own] = [b.width / b.height, vidW / vidH];
            return 1 - Math.min(box, own) / Math.max(box, own);
          }));
        }, size), { message: `${query}, video ${size.join('x')}: the most any picture is cut`, timeout: 8_000 }).toBeLessThanOrEqual(0.102);
      }
    }
  });
}

// D62: the role card's words are 12 to 20 px, whole, or the role alone; a desktop's card takes at most a third of the
// picture's height; a phone's card of 160 px or more has words over at least half of it.
for (const [w, h] of [[320, 568], [375, 667], [1024, 768], [1280, 720]] as const) {
  test(`${w}x${h}: the role card's words keep D62's sizes`, async ({ page }) => {
    // With a story or point, and with a line under the pictures, a 320 x 568 phone's cards are 72 px high: just enough for the words.
    for (const phase of ['number-needed', 'active-round', 'active-round&story=1', 'active-round&point=1', 'number-needed&story=1&other=1']) {
      await open(page, w, h, `kind=dm&phase=${phase}&video=1`);
      const measure = () => page.locator('[data-testid="role-card-speaker"]:visible, [data-testid="role-card-listener"]:visible').evaluateAll((els) => els.map((e) => {
        const words = [...e.querySelectorAll('span, p')].map((x) => { const r = document.createRange(); r.selectNodeContents(x); return r.getBoundingClientRect(); });
        return {
          size: Number.parseFloat(getComputedStyle(e.firstElementChild ?? e).fontSize),
          cut: e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1,
          height: e.getBoundingClientRect().height,
          job: e.querySelector('[data-testid="role-card-job"]') !== null,
          tile: e.closest('[data-testid="call-tile"]')?.getBoundingClientRect().height ?? 0,
          words: Math.max(...words.map((r) => r.bottom)) - Math.min(...words.map((r) => r.top)),
        };
      }));
      // The round's card below loads after the pictures and takes its room: measured once nothing changes any more.
      let cards = await measure();
      await expect.poll(async () => { const was = JSON.stringify(cards); cards = await measure(); return was === JSON.stringify(cards); }, { intervals: [500], timeout: 10_000 }).toBe(true);
      expect(cards, phase).toHaveLength(2);
      for (const c of cards) {
        expect(c.size, `${phase}: the words' size`).toBeGreaterThanOrEqual(12);
        expect(c.size, `${phase}: the words' size`).toBeLessThanOrEqual(20);
        expect(c.cut, `${phase}: a word is cut`).toBe(false);
        if (w < 1024) expect(c.job, `${phase}: a phone's card keeps its instruction (D115)`).toBe(true);
        if (w >= 1024) expect(c.height, `${phase}: at most a third of the picture`).toBeLessThanOrEqual(c.tile / 3 + 1);
        else if (c.job && c.height >= 160) expect(c.words, `${phase}: words over at least half the card`).toBeGreaterThanOrEqual(c.height / 2);
      }
    }
  });
}

// D22 (review round 1, Opus), D72: a story opened in full scrolls inside the request's notice, which is never taller than
// half the screen; the pictures and Accept stay in sight in a short window.
test('1280x600: a request about a long story keeps the pictures and Accept in sight', async ({ page }) => {
  await open(page, 1280, 600, 'phase=incoming-request&kind=dm&video=1&point=1');
  await page.getByTestId('request-topic').click();
  const body = page.getByTestId('request-topic-body');
  await body.evaluate((el) => { (el.firstElementChild as HTMLElement).style.minHeight = '900px'; });
  await expect.poll(() => body.evaluate((el) => el.scrollHeight > el.clientHeight), { message: 'a long story scrolls in the notice' }).toBe(true);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const stage = (await page.locator('main').boundingBox())!;
  expect(stage.height, 'the pictures keep their room').toBeGreaterThanOrEqual(100);
  expect((await page.getByTestId('listening-request-notice').boundingBox())!.height, 'half the screen at most').toBeLessThanOrEqual(300.5);
  await expectPressable(page, 'listening-accept');
  expect(await problems(page)).toEqual([]);
});

// D20 (review round 2, Gemini): not opted in, the ask sits beside Clarify on a 320 px phone without being cut. Round 4,
// D47 (founder): its words are "Review principle".
for (const [w, h] of [[320, 568], [375, 667], [1280, 720]] as const) {
  // Round 8, D108: the line for someone not opted in is gone, so the notice has the height it had without it (130 - 16).
  test(`${w}x${h}: the closed notice of a request about a point is at most 114 px high, with no explaining line (D72, D108)`, async ({ page }) => {
    await open(page, w, h, 'phase=incoming-request&kind=dm&video=1&point=1');
    const notice = page.getByTestId('listening-request-notice');
    await expect(notice.getByTestId('request-topic')).toBeVisible();
    const height = (await notice.boundingBox())!.height;
    await expect(notice.getByTestId('listening-accept-order')).toHaveCount(0);
    expect(height).toBeLessThanOrEqual(114);
    await expectPressable(page, 'listening-accept');
  });
}

test('320x568 dm, not opted in: "Review principle" and Clarify side by side, neither cut', async ({ page }) => {
  await open(page, 320, 568, 'phase=before-yes&kind=dm&video=1&clarify=1');
  const ask = page.getByTestId('call-request-to-listen');
  const clarify = page.getByTestId('call-clarify');
  await expect(ask).toHaveText('Review principle');
  await expect(clarify).toBeVisible();
  for (const b of [ask, clarify]) expect(await b.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'whole').toBe(true);
  const [a, c] = [(await ask.boundingBox())!, (await clarify.boundingBox())!];
  expect(Math.abs(a.y - c.y), 'one row').toBeLessThan(2);
  expect(a.x + a.width, 'no overlap').toBeLessThanOrEqual(c.x);
  expect(c.x + c.width, 'inside the screen').toBeLessThanOrEqual(320);
  await expectPressable(page, 'call-request-to-listen');
  expect(await problems(page)).toEqual([]);
});

// Round 7, D93 (it replaced review round 2's "Accept yields while More is open"): Accept is filled whenever no other filled
// button is on screen, and More has none. Round 9, D110: shown first, it keeps its fill beside a later button too; round 2's
// walk covers that half.
test('1280x800: the request\'s Accept stays filled while More, which has no filled button, is open', async ({ page }) => {
  await open(page, 1280, 800, 'phase=incoming-request&kind=dm&video=1');
  const accept = page.getByTestId('listening-accept');
  await expect(accept).toHaveCSS('background-color', 'rgb(37, 99, 235)');
  await page.getByTestId('call-more').click();
  await expect(page.getByTestId('call-more-menu')).toBeVisible();
  await page.waitForTimeout(400); // time for a change that must not come
  await expect(accept).toHaveCSS('background-color', 'rgb(37, 99, 235)');
});

/** Whether the first line of the point's own words can be read: not under anything, not scrolled out. */
const pointReadable = (page: Page) => page.getByTestId('listening-round-topic').evaluate((topic) => {
  const walker = document.createTreeWalker(topic, NodeFilter.SHOW_TEXT);
  // The words are the longest text there: the rest is the kind, a name, a position or "Show all".
  let words: Text | null = null;
  while (walker.nextNode()) {
    const t = walker.currentNode as Text;
    if (t.parentElement!.getClientRects().length > 0 && t.data.trim().length > (words?.data.trim().length ?? 0)) words = t;
  }
  if (!words) return 'no words';
  const range = document.createRange();
  range.selectNodeContents(words);
  const line = range.getClientRects()[0];
  const read = [line.top + 2, line.bottom - 2].every((y) => topic.contains(document.elementFromPoint(line.left + 12, y)));
  return read ? 'readable' : `hidden: "${words.data.slice(0, 24)}" at ${Math.round(line.top)}`;
});

for (const [w, h] of [[320, 568], [375, 667], [384, 643], [426, 725]] as const) {
  test(`${w}x${h} dm: at the rating step the point's first line can be read closed, and again right after "Show all" (D109)`, async ({ page }) => {
    // The fixture's round is not in the database: its point's words are given here, long enough to need more than one line.
    const text = 'Listeners should have equal power to end a round rather than wait for the speaker to say it is over';
    await page.route('**/rest/v1/rpc/lg_get_round_topic_preview', (r) => r.fulfill({ json: { kind: 'point', id: '00000000-0000-4000-8000-000000000001', text, canvas: null } }));
    await open(page, w, h, 'phase=number-needed&kind=dm&video=1&point=1');
    const line = page.getByTestId('listening-topic-line').filter({ visible: true });
    await expect(line).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(() => pointReadable(page), { message: 'closed' }).toBe('readable');
    await line.click();
    await expect(line).toHaveAttribute('aria-expanded', 'true');
    await expect.poll(() => pointReadable(page), { message: 'after "Show all"' }).toBe('readable');
    await expectPressable(page, 'submit');
    await line.click();
    await expect.poll(() => pointReadable(page), { message: 'after "Show less"' }).toBe('readable');
  });
}

test('320x568, three people: "Show less" brings the question back to the top (D109)', async ({ page }) => {
  await open(page, 320, 568, 'phase=number-needed&kind=group&tiles=3&video=1&point=1');
  const line = page.getByTestId('listening-topic-line').filter({ visible: true });
  const scroller = page.getByTestId('rating-card-scroll');
  const down = () => scroller.evaluate((e) => ({ top: Math.round(e.scrollTop), more: e.scrollHeight - e.clientHeight }));
  await line.evaluate((e) => (e as HTMLElement).click()); // it stands under the edge there: pressed as a scroll would reach it
  await expect.poll(async () => (await down()).top, { message: 'opened, it moved up' }).toBeGreaterThan(0);
  await line.evaluate((e) => (e as HTMLElement).click());
  await expect.poll(async () => (await down()).top, { message: 'closed, the question is at the top' }).toBe(0);
  expect((await down()).more, 'there is still something to scroll, so this is not the browser clamping').toBeGreaterThan(0);
});

for (const [w, h] of [[320, 568], [375, 667]] as const) {
  test(`${w}x${h}: alone in the call, your own opt-in mark stands under the top bar, not behind its arrow`, async ({ page }) => {
    await open(page, w, h, 'phase=alone');
    await expectPressable(page, 'tile-review-principle');
    const mark = (await page.getByTestId('tile-review-principle').boundingBox())!;
    const arrow = (await page.getByTestId('call-minimise').boundingBox())!;
    expect(mark.y, 'the mark starts under the arrow').toBeGreaterThanOrEqual(arrow.y + arrow.height);
  });
}

// Round 12, D131.
test('375x812: a watcher\'s own small picture has no name and no mark; the other small ones keep theirs', async ({ page }) => {
  await open(page, 375, 812, 'phase=others&tiles=5&video=1');
  const strip = page.getByTestId('call-strip').getByTestId('call-tile');
  await expect(strip).toHaveCount(3);
  await expect(strip.getByTestId('call-tile-name')).toHaveCount(2);
  await expect(strip.locator('[data-opt-in]')).toHaveCount(2);
  await expect(strip.getByTestId('tile-review-principle'), 'your own is the pressable one').toHaveCount(0);
  await open(page, 375, 812, 'phase=before-yes&kind=dm&video=1');
  await expect(page.getByTestId('tile-review-principle'), 'one-to-one: the corner picture keeps its mark').toHaveCount(1);
});

// Round 12, D132: a watcher's round sheet on a phone stands above the call's buttons, as the pair's own does.
const CALL_BUTTONS = ['chat-call-mute', 'chat-call-camera', 'call-chat', 'call-more', 'chat-call-leave'];
for (const [w, h] of [[320, 568], [370, 674], [375, 667], [390, 844]] as const) {
  test(`${w}x${h}: watching a round, all five call buttons stay whole, and the pictures give way only for the sheet's least height (D132)`, async ({ page }) => {
    for (const phase of ['watcher-thread', 'host-watcher']) {
      const host = phase === 'host-watcher';
      for (const about of ['', '&point=1', '&other=1', '&other=1&point=1']) {
        const what = `${phase}${about}`;
        await open(page, w, h, `phase=${phase}&tiles=4&video=1${about}`);
        const sheet = page.getByTestId('call-mobile-drawer');
        for (const id of [...CALL_BUTTONS, 'remind-roles', ...(host ? ['listening-end-round-button'] : [])]) await expectPressable(page, id);
        await expect.poll(async () => {
          const out: string[] = [];
          const s = (await sheet.boundingBox())!;
          const bar = (await page.getByTestId('call-controls-bar').boundingBox())!;
          if (s.y + s.height > bar.y + 1) out.push(`the sheet ends at ${s.y + s.height}, the buttons begin at ${bar.y}`);
          // Its least height: 11.75rem, and for a host 16.625rem, which the end question needs.
          const atLeast = Math.abs(s.height - (host ? 266 : 188)) <= 1;
          const pair = await page.getByTestId('meeting-pinned-tile').all();
          if (pair.length !== 2) out.push(`${pair.length} pictures in the pair`);
          for (const tile of pair) {
            const t = (await tile.boundingBox())!;
            if (t.y + t.height > s.y + 1) out.push(`a picture runs under the sheet: ${t.y + t.height} > ${s.y}`);
            if (t.height < 71 && !atLeast) out.push(`a picture is ${t.height} px high beside a sheet of ${s.height}`);
          }
          return out;
        }, { message: what, timeout: 5_000 }).toEqual([]);
        if (!host) continue;
        await page.getByTestId('listening-end-round-button').click();
        for (const id of ['listening-end-confirm-yes', 'listening-end-confirm-no', ...CALL_BUTTONS]) await expectPressable(page, id);
      }
    }
  });
}
