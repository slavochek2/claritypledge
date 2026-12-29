/**
 * @file p1980-loading-screen-edge.spec.ts
 * @description P1980: where scrollbars always show, the page keeps space for one beside the loading screen (index.css,
 * scrollbar-gutter). That space has the loading screen's colour: no white strip at the right edge.
 */
import { test, expect, chromium, type Page } from '@playwright/test';

/** The colour the browser really painted at one point, from a one-pixel picture drawn on a canvas. */
async function painted(page: Page, x: number, y: number): Promise<number[]> {
  const png = (await page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString('base64');
  return page.evaluate(async (src) => {
    const img = new Image();
    img.src = `data:image/png;base64,${src}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
  }, png);
}

const CASES = [
  { name: 'dark mode', scheme: 'dark', path: '/', colour: [10, 10, 10] },
  { name: 'light mode', scheme: 'light', path: '/', colour: [255, 255, 255] },
  { name: 'on the way into a meeting, light mode', scheme: 'light', path: `/m/${'A'.repeat(22)}`, colour: [23, 23, 23] },
  { name: 'on the way into a meeting, dark mode', scheme: 'dark', path: `/m/${'A'.repeat(22)}`, colour: [23, 23, 23] },
] as const;

for (const { name, scheme, path, colour } of CASES) {
  test(`the loading screen reaches the right edge: ${name}`, async ({ baseURL }) => {
    // Playwright hides scrollbars, and with them the space kept for one.
    const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
    try {
      const page = await (await browser.newContext({ viewport: { width: 375, height: 640 }, colorScheme: scheme })).newPage();
      let arrive = () => {};
      const held = new Promise<void>((r) => { arrive = r; });
      await page.route(/\/src\/main\.tsx/, async (route) => { await held; await route.continue(); });
      await page.goto(baseURL + path, { waitUntil: 'commit' });
      const loader = page.locator('#app-shell-loader');
      await expect(loader).toBeVisible();
      await page.addStyleTag({ url: '/src/index.css?direct' }); // the built page links it in the head
      await expect.poll(async () => (await loader.boundingBox())!.width, { message: 'space is kept for a scrollbar' }).toBeLessThan(375);
      expect(await painted(page, 5, 20)).toEqual([...colour]);
      const edge = Math.ceil((await loader.boundingBox())!.width) + 1; // inside the kept space, whatever its width
      expect(await painted(page, edge, 20)).toEqual([...colour]);
      if (path === '/') {
        arrive();
        await expect(loader).toBeHidden({ timeout: 30_000 });
        await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor), { message: 'the colour goes with the loader' }).toBe('rgba(0, 0, 0, 0)');
      }
    } finally {
      await browser.close();
    }
  });
}
