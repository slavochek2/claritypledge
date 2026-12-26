/**
 * @file p1938-reproduce.spec.ts
 * @description P1938: on a phone, a profile's long name and long handle stay inside the profile card,
 * and the copy icon beside the handle stays visible. Before the fix the card cut them off.
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { profilePath } from '../src/lib/profile-path';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const traffic = { requests: 0, bytes: 0 };
let viewer: TestUser;
let target: TestUser;
test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  viewer = await createTestUser({ name: 'Viewer Tester' });
  // One long unbroken word, like a name typed without spaces; the test helper makes the handle long too.
  target = await createTestUser({ name: 'Hostpmy4mmhb0acrlongname Tester' });
});
test.afterAll(async () => {
  console.log(`p1938: browser traffic to TEST's database server: ${traffic.requests} requests, ${Math.round(traffic.bytes / 1024)} KB`);
  await deleteTestUsers([viewer, target].filter(Boolean).map((u) => u.user.id)).catch(() => undefined);
});

/** How far each part of the header reaches past the right edge of the card that clips it (0 or less = inside). */
async function overflowPastCard(page: Page) {
  return page.evaluate(() => {
    const card = document.querySelector('[data-testid="profile-handle"]')?.closest('.overflow-hidden');
    if (!card) return null;
    const edge = card.getBoundingClientRect().right;
    const past = (el: Element | null | undefined) => (el ? Math.round(el.getBoundingClientRect().right - edge) : null);
    const name = Array.from(card.querySelectorAll('h2')).find((h) => /Hostpmy4mmhb0acrlongname/.test(h.textContent ?? ''));
    const handle = card.querySelector('[data-testid="profile-handle"]');
    return {
      name: past(name),
      handle: past(handle),
      copyIcon: past(handle?.querySelector('svg')),
      pageScrollsSideways: document.documentElement.scrollWidth > window.innerWidth,
    };
  });
}

for (const [width, height] of [[375, 812], [320, 700]] as const) {
  test(`at ${width}px the long name, the handle and its copy icon stay inside the profile card`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
    // Cost Budget measurement: requests and bytes this page sends to TEST's database server.
    page.on('requestfinished', (r) => { if (SUPABASE_URL && r.url().startsWith(SUPABASE_URL)) { traffic.requests += 1; void r.sizes().then((z) => { traffic.bytes += z.responseBodySize + z.responseHeadersSize; }).catch(() => undefined); } });
    await page.goto('/');
    await setTestSession(page, viewer.email);
    await page.goto(profilePath(target.slug));
    await expect(page.getByTestId('profile-handle')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('heading', { name: /Hostpmy4mmhb0acrlongname/ })).toBeVisible();
    const over = await overflowPastCard(page);
    console.log(`p1938 ${width}: ${JSON.stringify(over)}`);
    expect(over).not.toBeNull();
    expect(over!.name).toBeLessThanOrEqual(0);
    expect(over!.handle).toBeLessThanOrEqual(0);
    expect(over!.copyIcon).toBeLessThanOrEqual(0);
    expect(over!.pageScrollsSideways).toBe(false);
    // TEST refuses AI banner generation by design (P1565): a new profile's banner request answers 500 there.
    expect(consoleErrors.filter((e) => !/status of 500/.test(e))).toEqual([]);
    await context.close();
  });
}
