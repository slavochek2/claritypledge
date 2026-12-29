/**
 * P1945 A9: letters of other languages without a connection, against a production build.
 *   npx playwright test --config e2e/offline/playwright.config.ts e2e/offline/p1945-fonts.spec.ts
 */
import { expect, test, type Page } from '@playwright/test';
import { deploy, goOffline, newAppContext, setServerDown, settleServiceWorker, warmServiceWorker } from './harness';

/** Is this word drawn with the family's own letters? Its width then differs from the same word in the fallback alone. */
const drawnIn = (page: Page, family: string, word: string) =>
  page.evaluate(async ([f, w]) => {
    await document.fonts.load(`40px '${f}'`, w).catch(() => []);
    const ctx = document.createElement('canvas').getContext('2d')!;
    const width = (font: string) => { ctx.font = font; return ctx.measureText(w!).width; };
    return width(`40px '${f}', monospace`) !== width('40px monospace');
  }, [family, word] as const);

/** Every address in the browser's caches, by cache name. */
const cached = (page: Page) => page.evaluate(async () => {
  const out: Record<string, string[]> = {};
  for (const name of await caches.keys()) out[name] = (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname);
  return out;
});

test.beforeEach(() => { deploy('a'); setServerDown(false); });

test('Russian and a script used once are still there offline; no script is downloaded before it is used', async ({ browser }) => {
  const context = await newAppContext(browser);
  try {
    await context.addInitScript(() => localStorage.setItem('cp_languages_preview', '1')); // the letters come with the languages
    const page = await context.newPage();
    await warmServiceWorker(page);
    const first = Object.values(await cached(page)).flat();
    expect(first.some((p) => p.includes('/fonts/inter-latin'))).toBe(true); // the list is a real one
    expect(first.filter((p) => /\/fonts\/noto-/.test(p))).toEqual([]);

    expect(await drawnIn(page, 'Inter', 'ภาษาไทย')).toBe(true); // a Thai word online keeps the Thai letters
    await expect.poll(async () => (await cached(page))['language-fonts'] ?? []).toEqual(['/fonts/noto-sans-thai.woff2']);
    await settleServiceWorker(page);

    await goOffline(context);
    await page.goto('/');
    for (const family of ['Inter', 'Playfair Display']) expect(await drawnIn(page, family, 'Русский язык'), family).toBe(true);
    expect(await drawnIn(page, 'Inter', 'ภาษาไทย')).toBe(true);
    expect(await drawnIn(page, 'Inter', 'ភាសាខ្មែរ')).toBe(false); // Khmer was never shown: the check can fail
  } finally {
    setServerDown(false);
    await context.close();
  }
});
