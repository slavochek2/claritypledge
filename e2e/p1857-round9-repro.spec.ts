/**
 * @file p1857-round9-repro.spec.ts
 * @description P1857 round 9: what the founder met, measured in one real call on TEST before anything is asserted. D116: what
 * the pair and a watcher see when a third person comes in during a round. D118: where the sheet stands after a long story is
 * picked on a phone. It writes what it saw and passes either way, so it can be run on the code before the fix too:
 * P1857_BASE=http://localhost:<port> points it at another copy of the app.
 *
 * Run: P1857_REPRO=1 npx playwright test --project=chromium e2e/p1857-round9-repro.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { DESKTOP, FAKE, PHONE, STEP, ask, makeWalk, notice, size, visible, type Size, type Walk } from './helpers/p1857-walk';
import { supabaseAdmin as admin } from './helpers/supabase-admin';
import { RUN, ok } from './helpers/test-chat';

const TAG = process.env.P1857_BASE ? 'p1857-round9-repro-other' : 'p1857-round9-repro';
const STORY = `The first line of this story is the harbour. ${'It took me weeks to see it clearly, and I told nobody, because I was not sure that it would hold once I was back at my desk. '.repeat(9)}The very last word is lighthouse.`;
const SIZES: Size[] = [{ width: 320, height: 568 }, PHONE, { width: 384, height: 643 }, { width: 426, height: 725 }, DESKTOP];

test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: STEP, launchOptions: { args: FAKE }, ...(process.env.P1857_BASE ? { baseURL: process.env.P1857_BASE } : {}) });
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });
test.skip(process.env.P1857_REPRO !== '1', 'a reproduction, run by hand (P1857_REPRO=1)');

let w: Walk;
const found: string[] = [];
const write = (line: string) => { found.push(line); console.log(`[round9-repro] ${line}`); fs.writeFileSync(`${w.shots}/found.txt`, `${found.join('\n')}\n`); };

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  w = await makeWalk(TAG, browser, { ada: `Ada Example ${RUN}`, ben: `Ben Example ${RUN}`, kim: `Kim Example ${RUN}`, lee: `Lee Example ${RUN}` }, process.env.P1857_BASE);
});
test.afterAll(async () => { test.setTimeout(240_000); await w?.cleanup(); });
// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, info) => { if (info.status !== info.expectedStatus) await w.failedShots(); });

const principle = async (p: Page) => {
  await expect(ask(p)).toBeVisible({ timeout: STEP });
  if ((await ask(p).innerText()).includes('Review principle')) {
    await ask(p).click();
    await p.getByTestId('principle-opt-in-yes').click({ timeout: STEP });
    await expect(p.getByTestId('in-call-principle-overlay')).toHaveCount(0);
  }
};

/** Everyone's picture that is on screen, and how many people the call has. */
const seen = (p: Page) => p.evaluate(() => {
  const on = (e: Element) => { const r = e.getBoundingClientRect(); return (e as HTMLElement).checkVisibility({ visibilityProperty: true }) && r.height > 4 && r.top < innerHeight && r.left < innerWidth && r.bottom > 0 && r.right > 0; };
  return [...document.querySelectorAll('[data-testid="call-tile"], [data-testid="call-thin-person"]')].filter(on).length;
});

test('smoke, D118: a long story picked on a phone: from the list, then "Show all", then from under its card in the chat', async () => {
  const story = await w.story('ada', STORY);
  await ok(admin.from('chat_messages').insert({ conversation_id: w.conv, author_id: w.people.ada!.user.id, body: 'a story', attachment_kind: 'story', attachment_id: story }).select('id').single(), 'card');
  const ada = await w.start('ada', DESKTOP);
  if (process.env.P1857_BASE) expect(new URL(ada.url()).origin, 'the copy that was asked for').toBe(process.env.P1857_BASE);
  write(`on ${new URL(ada.url()).origin}, with ${await ada.locator('[data-testid="call-said"]').count() ? '' : 'no '}round 9 code`);
  const ben = await w.join('ben', ada, DESKTOP);
  const kim = await w.join('kim', ada, DESKTOP); // three: a press under a card opens the choice (D90)
  for (const p of [ada, ben]) await principle(p);
  await size(ada, { width: 370, height: 674 });
  const where = async (how: string) => {
    await expect(visible(ada, 'listening-topic-change')).toBeVisible({ timeout: STEP });
    await ada.waitForTimeout(700);
    const at = await ada.evaluate(() => {
      const card = [...document.querySelectorAll<HTMLElement>('[data-testid="listening-topic-selected"], [data-testid="listening-topic-card-area"]')].find((e) => e.offsetParent !== null);
      let box: HTMLElement | null = card ?? null;
      while (box && !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      return { scrolls: box !== null, top: Math.round(box?.scrollTop ?? 0), of: box ? box.scrollHeight - box.clientHeight : 0, focus: (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.tagName ?? null };
    });
    write(`D118 ${how}: ${JSON.stringify(at)}`);
    await w.shot(ada, `d118-${how.replace(/\W+/g, '-')}`);
  };
  await ask(ada).click();
  await visible(ada, `listening-partner-chip-${w.people.ben!.user.id}`).click(); // in a group the listener comes first
  await visible(ada, 'listening-topic-search').fill('harbour');
  await visible(ada, `listening-topic-story-${story}`).click();
  await where('picked in the list');
  const mark = visible(ada, 'topic-open-mark').first();
  if (await mark.count()) { await mark.click(); await where('after Show all'); }
  // Opened in full once, it is remembered as open: picked again, the focus goes to Change, under the whole story.
  await visible(ada, 'listening-topic-change').click();
  await visible(ada, 'listening-topic-search').fill('harbour');
  await visible(ada, `listening-topic-story-${story}`).click();
  await where('picked again after Show all');
  await visible(ada, 'listening-panel-close').click();
  await ada.getByTestId('call-chat').click();
  await visible(ada, `story-start-listening-${story}`).first().click();
  await where('picked under its card in the chat');
  await visible(ada, 'listening-panel-close').click();
  await kim.getByTestId('chat-call-leave').click();
});

test('D116: a third person comes in during the round: what the pair and the watcher see', async () => {
  const [ada, ben] = [w.pages[0]!, w.pages[1]!];
  await size(ada, DESKTOP);
  await expect(ada.getByTestId('call-tile')).toHaveCount(2, { timeout: 60_000 });
  if (await ada.getByTestId('call-chat-close').isVisible()) await ada.getByTestId('call-chat-close').click();
  await ask(ada).click();
  await visible(ada, 'listening-draft-ask').click();
  await notice(ben).getByTestId('listening-accept').click({ timeout: STEP });
  await expect(visible(ben, 'listening-listener-rating-card')).toBeVisible({ timeout: STEP });
  const lee = await w.join('lee', ada, DESKTOP); // someone new: Kim was let in before and would go straight in
  await expect(ada.getByTestId('call-tile')).toHaveCount(3, { timeout: 60_000 });
  for (const [who, p] of [['listener', ben], ['watcher', lee], ['speaker', ada]] as const) {
    for (const s of SIZES) {
      await size(p, s);
      await p.waitForTimeout(700);
      write(`D116 ${who} ${s.width}x${s.height}: ${await seen(p)} of 3 people on screen`);
      await w.shot(p, `d116-${who}-${s.width}x${s.height}`);
    }
  }
});
