/**
 * P1765: JavaScript off. A filled page must carry its own title, canonical, description and main
 * text in the HTML the server sends, at its exact address, with no redirect.
 *
 *   npx playwright test --config e2e/filled/playwright.config.ts p1765-js-off
 */
import { test, expect } from '@playwright/test';
import { FILLED_PAGES, FILLED_TAG, PLAIN_HEADERS, WIDTHS, headState, shotPath } from './helpers';
import { BASE_URL } from './paths';

test.describe('JavaScript off', () => {
  for (const p of FILLED_PAGES) {
    test(`${p.path}: own title, canonical, description and text`, async ({ browser }) => {
      const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 900 } });
      const page = await context.newPage();
      const res = await page.goto(p.path);
      expect(res?.status()).toBe(200);
      expect(res?.request().redirectedFrom()).toBeNull();
      expect(new URL(page.url()).pathname).toBe(p.path);

      const head = await headState(page);
      expect(head.title).toBe(p.title);
      expect(head.canonicals).toEqual([`https://claritypledge.com${p.path}`]);
      expect(head.descriptions).toHaveLength(1);
      expect(head.descriptions[0]).not.toContain('Verify shared understanding before you agree or disagree on high-stakes matters.');
      expect(head.ogUrls).toEqual([`https://claritypledge.com${p.path}`]);
      expect(head.robots).toEqual(['index, follow']);

      await expect(page.locator('#root[data-filled]')).toHaveCount(1);
      await expect(page.locator('#app-shell-loader')).toBeHidden();
      await expect(page.locator('h1, h2').first()).toBeVisible();
      const text = (await page.locator('#root').innerText()).replace(/\s+/g, ' ').trim();
      if (p.path === '/cm') {
        // The title and the description only: no event, no link, no list.
        expect(text).toMatch(/^Chiang Mai Events Events in Chiang Mai, collected from \d+ sources in one calendar\.$/);
        await expect(page.locator('#root a, #root li')).toHaveCount(0);
      } else expect(text.length).toBeGreaterThan(300);
      if (p.path === '/manifesto') {
        expect(text).toContain('Clarity Tax');
        // Each formula shows once: the MathML copy, not the copy that needs the app's stylesheet.
        expect(await page.locator('#root math').count()).toBeGreaterThan(0);
        await expect(page.locator('#root math').first()).toBeVisible();
        for (const copy of await page.locator('#root .katex-html').all()) await expect(copy).toBeHidden();
        // `$1.2` in the description arrives as written, never as a replacement pattern.
        expect(head.descriptions[0]).toContain('$1.2 trillion');
      }
      await context.close();
    });
  }

  for (const p of FILLED_PAGES.filter((x) => x.path === '/manifesto' || x.path === '/cm')) {
    for (const width of WIDTHS) {
      test(`${p.path} at ${width}px: screenshot`, async ({ browser }) => {
        const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width, height: 800 } });
        const page = await context.newPage();
        await page.goto(p.path);
        await expect(page.locator('h1').first()).toBeVisible();
        await page.screenshot({ path: shotPath(`${p.path.slice(1)}-js-off-${width}`) });
        await context.close();
      });
    }
  }
});

test('the plain address still serves the plain frame', async ({ request }) => {
  const res = await request.get('/manifesto', { headers: PLAIN_HEADERS });
  const html = await res.text();
  expect(html).not.toMatch(FILLED_TAG);
  expect(html).toContain('<div id="root"></div>');
});

test('a filled page has the same response headers as the plain frame', async ({ request }) => {
  const drop = new Set(['content-length', 'date', 'etag', 'last-modified', 'connection', 'keep-alive', 'transfer-encoding']);
  const norm = (h: Record<string, string>) => Object.fromEntries(Object.entries(h).filter(([k]) => !drop.has(k)));
  for (const p of FILLED_PAGES) {
    const filled = await request.get(`${BASE_URL}${p.path}`);
    const plain = await request.get(`${BASE_URL}${p.path}`, { headers: PLAIN_HEADERS });
    expect(norm(filled.headers()), p.path).toEqual(norm(plain.headers()));
    expect(filled.headers()['x-content-type-options']).toBe('nosniff');
  }
});
