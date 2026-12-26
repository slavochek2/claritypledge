/**
 * @file p1938-reproduce.spec.ts
 * @description P1938: on a phone, a profile's long name, long role and long handle stay inside the profile card,
 * and the copy button beside the handle stays visible and copies. Before the fix the card cut them off.
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { profilePath } from '../src/lib/profile-path';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const traffic = { requests: 0, bytes: 0 };
const LONG_NAME = 'Hostpmy4mmhb0acrlongnameunbroken';
const LONG_ROLE = 'Principalsoftwareengineeringconsultantlead';
let viewer: TestUser;
let target: TestUser;
test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  viewer = await createTestUser({ name: 'Viewer Tester' });
  // One unbroken word for the name and for the role; the helper derives a long handle from the name.
  target = await createTestUser({ name: LONG_NAME, role: LONG_ROLE });
  expect(target.slug.length).toBeGreaterThan(30);
});
test.afterAll(async () => {
  console.log(`p1938: browser traffic to TEST's database server: ${traffic.requests} requests, ${Math.round(traffic.bytes / 1024)} KB`);
  await deleteTestUsers([viewer, target].filter(Boolean).map((u) => u.user.id)).catch(() => undefined);
});

type Part = { past: number; overflowsItself: boolean };

/** For each header part: how far it reaches past the card's right edge (0 or less = inside), and whether its
 *  own text is wider than its box (text painted outside a box that itself fits would still be cut off). */
async function measure(page: Page, texts: { name?: string; role?: string }) {
  return page.evaluate(({ name, role }) => {
    const card = document.querySelector('[data-testid="profile-card"]');
    if (!card) throw new Error('profile card not found');
    const edge = card.getBoundingClientRect().right;
    const part = (el: Element | null | undefined, label: string) => {
      if (!el) throw new Error(`${label} not found in the profile card`);
      return { past: Math.round(el.getBoundingClientRect().right - edge), overflowsItself: el.scrollWidth > el.clientWidth + 1 };
    };
    const byText = (sel: string, text: string) => Array.from(card.querySelectorAll(sel)).find((e) => e.textContent?.trim() === text);
    const handle = card.querySelector('[data-testid="profile-handle"]');
    const parts: Record<string, { past: number; overflowsItself: boolean }> = {
      handle: part(handle, 'handle'),
      handleText: (() => {
        // The painted text itself, whatever element holds it: a range from the handle's first text to its last
        // (React writes "@" and the handle as separate text nodes).
        const walker = handle ? document.createTreeWalker(handle, NodeFilter.SHOW_TEXT) : null;
        const nodes: Node[] = [];
        while (walker?.nextNode()) if ((walker.currentNode.textContent ?? '').trim()) nodes.push(walker.currentNode);
        if (nodes.length === 0) throw new Error('handle text not found in the profile card');
        const range = document.createRange();
        range.setStart(nodes[0], 0);
        range.setEnd(nodes[nodes.length - 1], (nodes[nodes.length - 1].textContent ?? '').length);
        return { past: Math.round(range.getBoundingClientRect().right - edge), overflowsItself: false };
      })(),
      copyIcon: part(handle?.querySelector('svg'), 'copy icon'),
    };
    if (name) parts.name = part(byText('h2', name), 'name');
    if (role) parts.role = part(byText('p', role), 'role');
    return { parts, pageScrollsSideways: document.documentElement.scrollWidth > window.innerWidth };
  }, texts);
}

function expectInside(result: { parts: Record<string, Part>; pageScrollsSideways: boolean }) {
  for (const [label, p] of Object.entries(result.parts)) {
    expect(p.past, `${label} reaches past the card edge`).toBeLessThanOrEqual(0);
    expect(p.overflowsItself, `${label} text is wider than its own box`).toBe(false);
  }
  expect(result.pageScrollsSideways).toBe(false);
}

for (const [width, height] of [[375, 812], [320, 700]] as const) {
  test(`at ${width}px a long name, role and handle stay inside the profile card, and the copy button copies`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height } });
    const sizing: Promise<void>[] = [];
    try {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      const page = await context.newPage();
      const consoleErrors: string[] = [];
      const serverErrors: string[] = [];
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
      page.on('response', (r) => { if (r.status() >= 500) serverErrors.push(`${r.status()} ${r.url().slice(0, 160)}`); });
      // Cost Budget measurement: requests and bytes this page sends to TEST's database server.
      page.on('requestfinished', (r) => { if (SUPABASE_URL && r.url().startsWith(SUPABASE_URL)) { traffic.requests += 1; sizing.push(r.sizes().then((z) => { traffic.bytes += z.responseBodySize + z.responseHeadersSize; }, () => undefined)); } });
      await page.goto('/');
      await setTestSession(page, viewer.email);

      await page.goto(profilePath(target.slug));
      await expect(page.getByTestId('profile-handle')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('heading', { name: LONG_NAME })).toBeVisible();
      const other = await measure(page, { name: LONG_NAME, role: LONG_ROLE });
      console.log(`p1938 ${width} other: ${JSON.stringify(other)}`);
      expectInside(other);
      await page.getByTestId('profile-handle').click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`@${target.slug}`);

      // Your own profile, short name: the handle sits beside the My code button.
      await page.goto(profilePath(viewer.slug));
      await expect(page.getByTestId('profile-handle')).toBeVisible({ timeout: 30_000 });
      const own = await measure(page, {});
      console.log(`p1938 ${width} own: ${JSON.stringify(own)}`);
      expectInside(own);

      // Your own profile with the long name, role and handle, beside My code.
      await setTestSession(page, target.email);
      await page.goto(profilePath(target.slug));
      await expect(page.getByRole('button', { name: /my code/i })).toBeVisible({ timeout: 30_000 });
      const ownLong = await measure(page, { name: LONG_NAME, role: LONG_ROLE });
      console.log(`p1938 ${width} own long: ${JSON.stringify(ownLong)}`);
      expectInside(ownLong);

      // TEST refuses AI banner generation by design (P1565): a new profile's banner request answers 500 there, and only that.
      const bannerFailures = serverErrors.filter((e) => /\/functions\/v1\/generate-banner/.test(e)).length;
      expect(serverErrors.length - bannerFailures, serverErrors.join('\n')).toBe(0);
      // The browser logs one "status of 500" console line per failed request: allow exactly that many.
      const console500 = consoleErrors.filter((e) => /status of 500/.test(e));
      expect(console500.length).toBeLessThanOrEqual(bannerFailures);
      expect(consoleErrors.filter((e) => !/status of 500/.test(e))).toEqual([]);
    } finally {
      await Promise.all(sizing);
      await context.close();
    }
  });
}
