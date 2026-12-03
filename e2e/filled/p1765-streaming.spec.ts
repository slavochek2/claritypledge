/**
 * P1765: the filled text must never be paintable or focusable before the app takes over, with
 * JavaScript on. The browser may paint as soon as the head's style and the root have arrived,
 * before the loader markup that follows the root. A small proxy sends each filled page's HTML up to
 * and including the root, then holds the rest, and the test looks at the page in that gap.
 *
 *   npx playwright test --config e2e/filled/playwright.config.ts p1765-streaming
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, expect } from '@playwright/test';
import { FILLED_PAGES, waitForAppDrawn } from './helpers';
import { BASE_URL } from './paths';

const LOADER_MARKUP = '<div id="app-shell-loader"';

let proxy: http.Server;
let origin: string;
let release: (() => void) | null = null;
let held: Promise<void> = Promise.resolve();

test.beforeAll(async () => {
  proxy = http.createServer(async (req, res) => {
    const upstream = await fetch(`${BASE_URL}${req.url}`);
    const type = upstream.headers.get('content-type') ?? '';
    const headers: Record<string, string> = { 'content-type': type };
    for (const h of ['content-security-policy', 'cache-control']) {
      const v = upstream.headers.get(h);
      if (v) headers[h] = v;
    }
    const isFilledDocument = type.startsWith('text/html') && FILLED_PAGES.some((p) => p.path === req.url);
    if (!isFilledDocument) {
      res.writeHead(upstream.status, headers);
      res.end(Buffer.from(await upstream.arrayBuffer()));
      return;
    }
    const html = await upstream.text();
    const cut = html.indexOf(LOADER_MARKUP);
    if (cut === -1) throw new Error('no loader markup in the filled page');
    res.writeHead(200, headers);
    res.write(html.slice(0, cut)); // the head and the root, then a pause
    await held;
    res.end(html.slice(cut));
  });
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  release?.();
  await new Promise<void>((r) => proxy.close(() => r()));
});

for (const p of FILLED_PAGES) {
  test(`${p.path}: with the stream paused after the root, nothing of the filled text is painted or focusable`, async ({ page }) => {
    held = new Promise<void>((r) => { release = r; });
    await page.goto(`${origin}${p.path}`, { waitUntil: 'commit' });
    await page.waitForSelector('#root[data-filled]', { state: 'attached' });

    // The test is looking at the gap it means to: the root is in the document, the loader is not.
    expect(await page.locator('#app-shell-loader').count(), 'the loader has not arrived yet').toBe(0);
    const state = await page.evaluate(() => {
      const root = document.getElementById('root') as HTMLElement;
      const links = [...root.querySelectorAll<HTMLElement>('a[href], button, [tabindex]')];
      const visible = (el: Element) => el.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true });
      const hit = [0.1, 0.3, 0.5, 0.7, 0.9].flatMap((fx) => [0.1, 0.3, 0.5, 0.7, 0.9].map((fy) => document.elementFromPoint(innerWidth * fx, innerHeight * fy)));
      return {
        textLength: root.textContent?.length ?? 0,
        visibility: getComputedStyle(root).visibility,
        focusables: links.length,
        anyVisible: [root, ...root.querySelectorAll('h1, h2, p, a, img')].some(visible),
        anyHit: hit.some((el) => !!el && root.contains(el)),
      };
    });
    // The /cm list is short (the harness build uses the sample calendar); the others carry whole pages.
    expect(state.textLength, 'the filled text is in the document').toBeGreaterThan(p.path === '/cm' ? 100 : 300);
    expect(state.visibility, 'the root is hidden').toBe('hidden');
    expect(state.anyVisible, 'no element of the filled text is visible').toBe(false);
    expect(state.anyHit, 'no point of the page hits the filled text').toBe(false);

    for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
    const focusedInRoot = await page.evaluate(() => {
      const root = document.getElementById('root') as HTMLElement;
      return !!document.activeElement && root.contains(document.activeElement);
    });
    expect(focusedInRoot, `Tab (${state.focusables} focusable elements in the text) focuses nothing in the root`).toBe(false);

    release?.();
    await waitForAppDrawn(page);
    expect(await page.locator('[data-filled]').count()).toBe(0);
  });
}
