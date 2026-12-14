/**
 * P1848 — opening the app with working internet must load it: never an endless loading screen, never a
 * false "You're offline". One test per row of the spec's evidence table, against a production build:
 *
 *   npx playwright test --config e2e/offline/playwright.config.ts e2e/offline/p1848-app-open.spec.ts
 *
 * Every test records what the person saw from the first paint (an observer installed before the app), so
 * a wrong state that shows for a moment and goes away still fails.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { createTestStory, deleteTestStory, type TestStory } from '../helpers/test-story';
import { createTestEvent, deleteTestEvent, type TestEvent } from '../helpers/test-event';
import { authStorageKey, deploy, newAppContext, setServerDown, supabasePattern } from './harness';

const RUN = Date.now();
const SUPABASE = supabasePattern();
const isData = (url: string) => supabasePattern('rest/').test(url);
const isRefresh = (url: string) => supabasePattern('auth/v1/token').test(url) && url.includes('grant_type=refresh_token');

/** The wait the app promises for an unanswered sign-in refresh: content or the "taking longer" notice by then. */
const HONEST_WAIT_MS = 17_000;

let author: TestUser;
let story: TestStory;
let event: TestEvent;
const STORY_TEXT = `P1848 story ${RUN}`;
const EVENT_TITLE = `P1848 event ${RUN}`;

test.beforeAll(async () => {
  author = await createTestUser({ name: 'P1848 Author' });
  story = await createTestStory(author.user.id, { content: STORY_TEXT });
  event = await createTestEvent(author.user.id, new Date(Date.now() + 3 * 86400_000), { title: EVENT_TITLE });
});

test.afterAll(async () => {
  if (event?.id) await deleteTestEvent(event.id);
  if (story?.id) await deleteTestStory(story.id);
  if (author?.user?.id) await deleteTestUser(author.user.id);
});

test.beforeEach(() => {
  deploy('a');
  setServerDown(false);
});

type Seen = 'offline' | 'stuck' | 'content' | 'loading';

/** A fresh visitor (nothing saved). The offline pack is off, so request counts are the page's own. */
async function freshContext(browser: Browser): Promise<BrowserContext> {
  const context = await newAppContext(browser);
  await context.addInitScript(() => {
    try {
      localStorage.setItem('clarity-offline-pack:disabled', '1');
    } catch {
      /* ignore */
    }
  });
  return context;
}

/** Records the sequence of states on screen, each once per change. `content` is the text that means "loaded". */
async function watch(page: Page, content: string) {
  await page.addInitScript((wanted) => {
    const w = window as unknown as { __seen: string[] };
    w.__seen = [];
    const look = () => {
      const text = document.body?.innerText ?? '';
      const strip = document.querySelector('[data-testid="offline-strip"]')?.textContent ?? '';
      const state = /You're offline/.test(text) || /^Offline/.test(strip)
        ? 'offline'
        : document.querySelector('[data-testid="needs-connection"]')
          ? 'stuck'
          : text.includes(wanted)
            ? 'content'
            : 'loading';
      if (w.__seen[w.__seen.length - 1] !== state) w.__seen.push(state);
    };
    const start = () => {
      new MutationObserver(look).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
      look();
    };
    if (document.documentElement) start();
    else document.addEventListener('DOMContentLoaded', start);
  }, content);
}

const seen = (page: Page) => page.evaluate(() => (window as unknown as { __seen: Seen[] }).__seen);

/** Data reads sent by the page, as method + path (a retried read shows up as a higher count). */
function countData(page: Page) {
  const sent: string[] = [];
  page.on('request', (r) => {
    if (isData(r.url()) && r.method() !== 'OPTIONS') sent.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  return sent;
}

// ─── Control ───────────────────────────────────────────────────────────────

test('control: a normal open shows content and nothing else', async ({ browser }) => {
  const context = await freshContext(browser);
  for (const url of ['/feed', '/']) {
    const page = await context.newPage();
    await watch(page, STORY_TEXT);
    await page.goto(url);
    await expect(page.getByText(STORY_TEXT).first()).toBeVisible();
    expect(await seen(page)).toEqual(['loading', 'content']);
    await page.close();
  }
  await context.close();
});

// ─── Row 2: data answers are slow, all succeed ─────────────────────────────

for (const delayMs of [5_500, 8_000, 12_000]) {
  test(`data answers take ${delayMs / 1000} s: feed, event and story load without "offline", flips or repeated requests`, async ({ browser }) => {
    test.setTimeout(300_000);
    const pages = [
      { url: '/feed', content: STORY_TEXT },
      { url: `/events/${event.slug}`, content: EVENT_TITLE },
      { url: `/story/${story.id}`, content: STORY_TEXT },
    ];
    for (const { url, content } of pages) {
      const measure = async (delay: number) => {
        const context = await freshContext(browser);
        const page = await context.newPage();
        const sent = countData(page);
        if (delay) {
          await context.route((u) => isData(u.href), async (route) => {
            if (route.request().method() !== 'OPTIONS') await new Promise((r) => setTimeout(r, delay));
            await route.continue().catch(() => {});
          });
        }
        await watch(page, content);
        await page.goto(url);
        await expect(page.getByText(content).first()).toBeVisible({ timeout: 4 * delay + 20_000 });
        // Let the reads that follow the first content (extras, counts) be sent in both runs.
        await page.waitForTimeout(delay * 2 + 3_000);
        const result = { seen: await seen(page), sent: [...sent].sort() };
        await context.close();
        return result;
      };
      const normal = await measure(0);
      const slow = await measure(delayMs);
      expect(slow.seen, `${url}: what the person saw`).toEqual(['loading', 'content']);
      expect(slow.sent.length, `${url}: data requests, slow vs normal`).toBeLessThanOrEqual(normal.sent.length);
    }
  });
}

// ─── Row 3: another tab holds the sign-in library's lock ───────────────────

test('another tab holds the auth lock: / and /feed still load, never "offline"', async ({ browser }) => {
  const context = await freshContext(browser);
  const holder = await context.newPage();
  await holder.goto('/robots.txt');
  await holder.evaluate((name) => {
    void navigator.locks.request(name, () => new Promise(() => {}));
  }, `lock:${authStorageKey()}`);
  await expect.poll(() => holder.evaluate(async () => (await navigator.locks.query()).held?.length)).toBe(1);

  for (const url of ['/', '/feed']) {
    const page = await context.newPage();
    await watch(page, STORY_TEXT);
    await page.goto(url);
    await expect(page.getByText(STORY_TEXT).first(), url).toBeVisible({ timeout: 10_000 });
    expect(await seen(page), url).toEqual(['loading', 'content']);
    await page.close();
  }
  // The control of this test: the lock was really held the whole time.
  expect(await holder.evaluate(async () => (await navigator.locks.query()).held?.length)).toBe(1);
  await context.close();
});

// ─── Row 4: the token refresh gets no answer ───────────────────────────────

test('the token refresh gets no answer: / and /feed never say "offline", the wait ends, and the person is still signed in', async ({ browser }) => {
  test.setTimeout(240_000);
  for (const url of ['/', '/feed']) {
    const context = await freshContext(browser);
    const page = await context.newPage();
    const key = authStorageKey();
    const refreshes: number[] = [];
    await context.route((u) => isRefresh(u.href), () => {
      refreshes.push(Date.now());
      return new Promise(() => {}); // no answer, ever
    });
    await page.goto('/robots.txt');
    await page.evaluate(
      ([k, user]) =>
        localStorage.setItem(
          k,
          JSON.stringify({
            access_token: 'e30.e30.e30',
            refresh_token: 'p1848-made-up',
            token_type: 'bearer',
            expires_in: 3600,
            expires_at: Math.floor(Date.now() / 1000) - 3600,
            user: JSON.parse(user),
          }),
        ),
      [key, JSON.stringify(author.user)] as const,
    );
    await watch(page, STORY_TEXT);
    await page.goto(url);
    const t0 = Date.now();
    // On "/" the loader's notice and the account page ("could not load", with Try again) share a 15 s limit: either may come first.
    const honest = page
      .getByText(STORY_TEXT)
      .or(page.getByText('This is taking longer than usual.'))
      .or(page.getByText('We could not load your account.'))
      .first();
    await expect(honest, `${url}: content or an honest wait`).toBeVisible({ timeout: HONEST_WAIT_MS });
    console.log(`P1848: refresh unanswered, ${url} content or notice after ${Date.now() - t0} ms`);
    // The refresh itself is limited: the app gives up on an unanswered one and asks again.
    await expect.poll(() => refreshes.length, { timeout: 20_000, message: `${url}: the refresh request is cut off and retried` }).toBeGreaterThan(1);
    await page.waitForTimeout(10_000);
    expect(await seen(page), url).not.toContain('offline');
    expect(await page.evaluate((k) => localStorage.getItem(k), key), `${url}: still signed in`).toContain('p1848-made-up');
    await context.close();
  }
});

// ─── The other side: really down still says so ─────────────────────────────

test('everything hangs, the probe included: "You\'re offline" still appears within 6 s, and the read\'s late answer replaces it', async ({ browser }) => {
  const context = await freshContext(browser);
  const page = await context.newPage();
  // Warm the code first: this is about the data, not the download.
  await page.goto('/feed');
  await expect(page.getByText(STORY_TEXT).first()).toBeVisible();
  const held: Array<() => void> = [];
  await context.route(SUPABASE, (route) => new Promise<void>((done) => {
    held.push(() => void route.continue().catch(() => {}).then(() => done()));
  }));
  await page.goto('/story/00000000-0000-4000-8000-000000001848').catch(() => {});
  await expect(page.getByText("You're offline")).toBeVisible({ timeout: 7_500 });
  await page.goto('about:blank');
  held.length = 0;
  await page.goto(`/story/${story.id}`);
  await expect(page.getByText("You're offline")).toBeVisible({ timeout: 7_500 });
  await context.unroute(SUPABASE).catch(() => {});
  for (const release of held.splice(0)) release();
  await expect(page.getByText(STORY_TEXT).first()).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText("You're offline")).toHaveCount(0);
  await context.close();
});
