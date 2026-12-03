/**
 * P1765: the nine addresses answer 200 with their filled page and no redirect; the files behind
 * them, typed directly, redirect permanently to the address. (The harness server applies the same
 * redirects and rewrites vercel.json declares; the vercel.json side is pinned in
 * src/tests/p1765-vercel-and-pwa.test.tsx.)
 *
 *   npx playwright test --config e2e/filled/playwright.config.ts p1765-addresses
 */
import { test, expect } from '@playwright/test';
import { FILLED_PAGES, FILLED_TAG } from './helpers';

for (const p of FILLED_PAGES) {
  test(`${p.path} answers 200 with its filled page and no redirect`, async ({ request }) => {
    const res = await request.get(p.path, { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(res.headers()['location']).toBeUndefined();
    expect(await res.text()).toMatch(FILLED_TAG);
  });

  test(`/filled${p.path}.html redirects permanently to ${p.path}`, async ({ request }) => {
    const res = await request.get(`/filled${p.path}.html`, { maxRedirects: 0 });
    expect(res.status()).toBe(308);
    expect(res.headers()['location']).toBe(p.path);
    const followed = await request.get(`/filled${p.path}.html`);
    expect(followed.status()).toBe(200);
    expect(new URL(followed.url()).pathname).toBe(p.path);
    expect(await followed.text()).toMatch(FILLED_TAG);
  });
}

test('a path that is not a filled file is not touched by the filled redirect', async ({ request }) => {
  for (const other of ['/filled', '/filled/', '/filled/about', '/about.html']) {
    const res = await request.get(other, { maxRedirects: 0 });
    expect(res.headers()['location'], other).toBeUndefined();
  }
});
