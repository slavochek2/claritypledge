/**
 * P1765: (1) on a slow network the loader covers a filled page's text until the app draws;
 * (2) moving from a filled page to any other page leaves nothing of the filled page behind.
 *
 *   npx playwright test --config e2e/filled/playwright.config.ts p1765-slow-and-nav
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { FILLED_PAGES, ROUTE_CHUNK, collectErrors, headState, newPlainContext, waitForAppDrawn, shotPath, type HeadState } from './helpers';
import { FILLED_DIST, SHOTS_DIR } from './paths';

function entryScriptName(): string {
  const html = fs.readFileSync(path.join(FILLED_DIST, 'index.html'), 'utf8');
  const m = /<script type="module"[^>]*src="(\/assets\/[^"]+\.js)"/.exec(html);
  if (!m) throw new Error('entry script not found in index.html');
  return m[1];
}

/** True per grid point when the topmost element there is the loader (or inside it). */
async function loaderCoversGrid(page: Page): Promise<boolean[]> {
  return page.evaluate(() => {
    const out: boolean[] = [];
    for (const fx of [0.05, 0.25, 0.5, 0.75, 0.95]) {
      for (const fy of [0.05, 0.25, 0.5, 0.75, 0.95]) {
        const el = document.elementFromPoint(window.innerWidth * fx, window.innerHeight * fy);
        out.push(!!el?.closest('#app-shell-loader'));
      }
    }
    return out;
  });
}

type FrameClass = 'loader' | 'filled-painted' | 'other';

/** What the visitor sees in one frame: the loader over everything, the filled text painted (never
 *  allowed), or the app's own screen (its shell, or the finished page). */
async function frameClass(page: Page): Promise<FrameClass> {
  const covered = (await loaderCoversGrid(page)).every(Boolean);
  if (covered) return 'loader';
  const painted = await page.evaluate(() => {
    const r = document.getElementById('root');
    return !!r && r.hasAttribute('data-filled') && getComputedStyle(r).visibility !== 'hidden';
  });
  return painted ? 'filled-painted' : 'other';
}

interface SlowRun { classes: FrameClass[]; errors: string[]; video: string | null }

/** Loads `address` with the entry script held, then with only the page's own lazy chunk held, then
 *  released, recording a frame every 250 ms the whole way (screenshots under `tag`). */
async function slowLoad(context: BrowserContext, address: string, tag: string): Promise<SlowRun> {
  const page = await context.newPage();
  const errors = collectErrors(page);
  const entry = entryScriptName();
  let releaseEntry!: () => void;
  let releaseChunk!: () => void;
  const entryGate = new Promise<void>((r) => { releaseEntry = r; });
  const chunkGate = new Promise<void>((r) => { releaseChunk = r; });
  await page.route(`**${entry}`, async (route) => { await entryGate; await route.continue(); });
  await page.route(new RegExp(`/assets/${ROUTE_CHUNK[address]}-[^/]+\\.js$`), async (route) => { await chunkGate; await route.continue(); });
  const classes: FrameClass[] = [];
  let n = 0;
  const frame = async () => {
    classes.push(await frameClass(page));
    await page.screenshot({ path: shotPath(`slow-${tag}${address.replace('/', '-')}-frame-${n++}`) });
    await page.waitForTimeout(250);
  };
  // 'commit': a module script holds DOMContentLoaded back, and the entry script is held here.
  await page.goto(address, { waitUntil: 'commit' });
  await page.waitForSelector('#root', { state: 'attached' });
  for (let i = 0; i < 6; i++) await frame(); // entry held: nothing of the app has started
  releaseEntry();
  for (let i = 0; i < 8; i++) await frame(); // the app runs, its page chunk is still held
  releaseChunk();
  await waitForAppDrawn(page);
  for (let i = 0; i < 2; i++) await frame();
  expect(await page.locator('[data-filled]').count(), `${address}: no mark left once the app has drawn`).toBe(0);
  expect((await loaderCoversGrid(page)).some(Boolean), `${address}: the loader no longer covers the page`).toBe(false);
  const video = (await page.video()?.path()) ?? null;
  await page.close();
  return { classes, errors, video };
}

for (const p of FILLED_PAGES.filter((x) => x.path === '/manifesto' || x.path === '/cm')) {
  test(`slow network ${p.path}: only the loader or the app's own screen is ever shown, never the filled text`, async ({ browser }) => {
    const videoDir = path.join(SHOTS_DIR, 'video');
    fs.mkdirSync(videoDir, { recursive: true });
    const viewport = { width: 375, height: 700 };
    const filledCtx = await browser.newContext({ viewport, recordVideo: { dir: videoDir, size: viewport } });
    const plainCtx = await newPlainContext(browser, viewport);
    const filled = await slowLoad(filledCtx, p.path, 'filled');
    const plain = await slowLoad(plainCtx, p.path, 'plain');
    await filledCtx.close();
    await plainCtx.close();

    expect(filled.classes.slice(0, 6), 'entry held: the loader covers every grid point in every frame').toEqual(Array(6).fill('loader'));
    expect(filled.classes, 'the filled text is never painted').not.toContain('filled-painted');
    // The plain build (no filled text at all) passes through the same kinds of frame; filled adds none.
    expect(new Set(filled.classes), `frame kinds: filled ${filled.classes.join(',')} / plain ${plain.classes.join(',')}`).toEqual(new Set(plain.classes));
    expect(filled.errors.filter((e) => !/Content Security Policy|Failed to fetch|Fetch API cannot load/.test(e))).toEqual([]);
    expect(filled.video && fs.existsSync(filled.video) && fs.statSync(filled.video).size > 0, 'a video of the load was recorded').toBeTruthy();
    if (filled.video) fs.copyFileSync(filled.video, path.join(videoDir, `slow-${p.path.slice(1)}.webm`));
    console.log(`[p1765] ${p.path} frames, filled: ${filled.classes.join(',')} | plain: ${plain.classes.join(',')}`);
  });
}

async function goClientSide(page: Page, to: string) {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, to);
  await page.waitForFunction((target) => location.pathname === target, to);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(800);
}

function assertNothingLeft(before: HeadState, after: HeadState, to: string) {
  expect(after.filledMarks, `${to}: no filled mark left`).toBe(0);
  expect(after.title, `${to}: old title gone`).not.toBe(before.title);
  expect(after.canonicals.length, `${to}: at most one canonical`).toBeLessThanOrEqual(1);
  for (const c of after.canonicals) expect(c).not.toBe(before.canonicals[0]);
  expect(after.descriptions).toHaveLength(1);
  expect(after.descriptions[0]).not.toBe(before.descriptions[0]);
  for (const u of after.ogUrls) expect(u).not.toBe(before.ogUrls[0]);
  for (const t of after.ogTitles) expect(t).not.toBe(before.ogTitles[0]);
  expect(after.robots, `${to}: one robots tag`).toHaveLength(1);
  if (to === '/feed') expect(after.robots[0]).toBe('index, follow');
  for (const [key, values] of Object.entries(after.socialTags)) {
    expect(values, `${to}: ${key} once`).toHaveLength(1);
    if (/:(title|description|url)$/.test(key)) expect(values[0], `${to}: ${key} is not the old page's`).not.toBe(before.socialTags[key]?.[0]);
  }
  // index.html ships one fixed organization block (@graph) on every page; a page with SEO adds one of its own.
  const own = (s: string) => !s.includes('"@graph"');
  expect(after.ldJson.filter((s) => !own(s)), `${to}: the fixed block stays, once`).toHaveLength(1);
  expect(after.ldJson.filter(own), `${to}: site data of this page only`).toHaveLength(to === '/feed' ? 1 : 0);
}

const TARGETS = ['/feed', '/events/list', '/login', '/this-address-does-not-exist-p1765'];

test.describe('navigating away from a filled page', () => {
  for (const p of FILLED_PAGES) {
    test(`${p.path} to /feed, /events/list, /login (no SEO) and a 404`, async ({ page }) => {
      await page.goto(p.path);
      await waitForAppDrawn(page);
      const before = await headState(page);
      expect(before.canonicals).toEqual([`https://claritypledge.com${p.path}`]);
      for (const to of TARGETS) {
        await goClientSide(page, p.path);
        await goClientSide(page, to);
        assertNothingLeft(before, await headState(page), to);
      }
    });
  }

  test('leaving a filled page the first time clears it even before any other page sets a head', async ({ page }) => {
    await page.goto('/manifesto');
    await waitForAppDrawn(page);
    await goClientSide(page, '/login');
    const after = await headState(page);
    expect(after.title).not.toContain('Manifesto');
    expect(after.canonicals.every((c) => !c.endsWith('/manifesto'))).toBe(true);
  });
});
