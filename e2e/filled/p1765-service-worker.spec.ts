/**
 * P1765: the offline app and the update check keep using the plain index.html. No filled file is
 * in the service worker's file list, and an offline visit to a filled address gets the plain frame.
 *
 *   npx playwright test --config e2e/filled/playwright.config.ts p1765-service-worker
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { FILLED_PAGES, FILLED_TAG, PLAIN_HEADERS, rootText, waitForAppDrawn } from './helpers';
import { FILLED_DIST, setServerDown } from './paths';

test.use({ serviceWorkers: 'allow' });
test.afterEach(() => setServerDown(false));

async function warm(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  for (let i = 0; i < 10; i++) {
    const res = await page.goto('/');
    if (res?.fromServiceWorker()) return;
    await page.waitForTimeout(500);
  }
  throw new Error('the service worker never answered a navigation');
}

test('sw.js and the precache hold no filled file', async ({ page }) => {
  const sw = fs.readFileSync(path.join(FILLED_DIST, 'sw.js'), 'utf8');
  expect(sw).not.toContain('filled/');
  expect(sw).toContain('index.html');
  await warm(page);
  const urls = await page.evaluate(async () => {
    const out: string[] = [];
    for (const name of await caches.keys()) {
      for (const req of await (await caches.open(name)).keys()) out.push(req.url);
    }
    return out;
  });
  expect(urls.length, 'the precache is not empty').toBeGreaterThan(5);
  expect(urls.filter((u) => u.includes('/filled/'))).toEqual([]);
  expect(urls.some((u) => u.endsWith('/index.html') || /index\.html\?/.test(u))).toBe(true);
});

test('the update check reads the plain index.html', async ({ request }) => {
  const res = await request.get(`/?__app_update=${Date.now()}`);
  const html = await res.text();
  expect(html).not.toMatch(FILLED_TAG);
  expect(html).toContain('name="app-build"');
});

/** The first heading the page shows. /cm is a calendar frame with no heading: its first words stand in. */
async function heading(page: Page): Promise<string> {
  const h = page.locator('#root h1:visible, #root h2:visible, #root h3:visible').first();
  if (await h.count()) return ((await h.innerText()) ?? '').replace(/\s+/g, ' ').trim();
  // The offline banner the app adds is not part of the page.
  return (await rootText(page)).replace(/^Offline\s*/, '').slice(0, 40);
}

test('offline, every filled address is answered by the service worker with the plain index.html and the app draws its real text', async ({ page, context }) => {
  await warm(page);
  // Online first, so the page's own chunk is in the cache and its heading is on record.
  const seen: Record<string, string> = {};
  for (const p of FILLED_PAGES) {
    await page.goto(p.path);
    await waitForAppDrawn(page);
    seen[p.path] = await heading(page);
    expect(seen[p.path].length, `${p.path} has a heading online`).toBeGreaterThan(2);
  }
  await context.setOffline(true);
  setServerDown(true);
  for (const p of FILLED_PAGES) {
    const res = await page.goto(p.path);
    expect(res?.fromServiceWorker(), `${p.path} answered by the service worker`).toBe(true);
    const html = await res!.text();
    expect(html, `${p.path}: the offline answer is the plain frame`).not.toMatch(FILLED_TAG);
    expect(html).toContain('<div id="root"></div>');
    await waitForAppDrawn(page);
    expect(await heading(page), `${p.path}: the same heading offline`).toBe(seen[p.path]);
    // /cm has about 65 characters of its own (its calendar is a frame); the others carry whole pages.
    expect((await rootText(page)).length, `${p.path}: real text offline, not an error screen`).toBeGreaterThan(p.path === '/cm' ? 40 : 300);
    expect(await page.title(), `${p.path}: its own title offline`).toBe(p.title);
  }
});

test('a filled page keeps no stale copy in the browser cache for the plain address', async ({ request }) => {
  const filled = await request.get('/manifesto');
  const plain = await request.get('/manifesto', { headers: PLAIN_HEADERS });
  expect(filled.headers()['cache-control']).toBe(plain.headers()['cache-control']);
  expect(filled.headers()['cache-control']).toContain('must-revalidate');
});
