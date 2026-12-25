/**
 * @file p1845-plan-usage-warning.spec.ts
 * @description P1845 in the real app on TEST: a message to the mirror, with the mirror's answer and `my_plan()` stubbed in the
 * browser (no AI call, no plan rows). The early warning appears once and stays away after "Not now" and a reload; at the limit
 * Free is offered Premium and a Premium member is not (P1894; the stored plan value stays 'premium'). Screenshots: test-results/p1845/.
 */
import { test, expect as baseExpect, type Browser, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { mirrorOf, purgeChatFor, signIn, RUN } from './helpers/test-chat';

const expect = baseExpect.configure({ timeout: 30_000 });
const SIZES = [{ w: 1280, h: 800 }, { w: 375, h: 760 }, { w: 320, h: 640 }];
test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

let user: TestUser;
let mirror: string;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  user = await createTestUser({ name: `Plan Warning ${RUN}` });
  mirror = await mirrorOf(await signIn(user));
});
test.afterAll(async () => {
  test.setTimeout(120_000);
  await purgeChatFor([user.user.id]);
  await deleteTestUser(user.user.id);
});

// P1892: Mirror is 50 a month on Free and 500 on Premium (was 100 and 1,000).
const MIRROR = { free: 50, premium: 500 };

async function openMirror(browser: Browser, plan: 'free' | 'premium', used: number, state: 'done' | 'plan_limit') {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  let reads = 0;
  await page.route('**/functions/v1/mirror-reply', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback();
    const asked = route.request().postDataJSON() as { availability?: boolean };
    return route.fulfill({ status: 200, json: asked.availability ? { enabled: true } : { state } });
  });
  await page.route('**/rest/v1/rpc/my_plan', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback();
    reads += 1;
    return route.fulfill({
      status: 200,
      json: {
        plan, enforced: true, mirror_used: used, mirror_limit: MIRROR[plan], mirror_unlimited: false, meeting_minutes_used: 0, meeting_minutes_limit: 300,
        meeting_unlimited: false, renews_at: null, call_minutes_limit: null, people_per_call_limit: null,
      },
    });
  });
  await setTestSession(page, user.email);
  await page.goto(`/home/c/${mirror}`);
  return { page, reads: () => reads, close: () => ctx.close() };
}

async function send(page: Page, text: string) {
  const box = page.getByTestId('composer').getByRole('textbox');
  await box.fill(text);
  await box.press('Enter');
  await expect(page.locator('[data-testid="message"]', { hasText: text })).toBeVisible();
}

async function shoot(page: Page, name: string) {
  for (const { w, h } of SIZES) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll at ${w}`).toBe(true);
    await page.screenshot({ path: `test-results/p1845/${name}-${w}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

test('Free: one warning, gone after Not now, and not back after a reload', async ({ browser }) => {
  const { page, reads, close } = await openMirror(browser, 'free', 43, 'done'); // P1892: 43 of 50, past the 80% warning line
  const warning = page.getByTestId('plan-usage-warning');
  await send(page, `Nearly out ${RUN}`);
  await expect(warning).toContainText("You've used most of this month's Mirror messages.");
  await expect(warning.getByRole('link', { name: 'Upgrade to Premium' })).toHaveAttribute('href', '/pricing?period=yearly');
  await shoot(page, 'warning-free');
  await warning.getByRole('button', { name: 'Not now' }).click();
  await expect(warning).toHaveCount(0);
  await page.reload();
  const answered = page.waitForResponse((r) => r.url().includes('mirror-reply') && (r.request().postData() ?? '').includes('message_id'));
  await send(page, `After reload ${RUN}`);
  await answered;
  await page.waitForTimeout(1500);
  await expect(warning).toHaveCount(0);
  expect(reads(), 'no more reads once warned').toBe(1);
  await close();
});

test('Premium: warned with OK and no upgrade', async ({ browser }) => {
  const { page, close } = await openMirror(browser, 'premium', 425, 'done'); // P1892: 425 of 500
  const warning = page.getByTestId('plan-usage-warning');
  await send(page, `Premium nearly out ${RUN}`);
  await expect(warning.getByRole('button', { name: 'OK' })).toBeVisible();
  await expect(warning).not.toContainText(/upgrad|premium|\bteam\b/i);
  await shoot(page, 'warning-premium');
  await close();
});

test('at the limit: Free is offered Premium, a Premium member is not (P1894)', async ({ browser }) => {
  for (const plan of ['free', 'premium'] as const) {
    const { page, close } = await openMirror(browser, plan, MIRROR[plan], 'plan_limit'); // P1892: at the plan's own limit
    await send(page, `Out on ${plan} ${RUN}`);
    const line = page.getByTestId('mirror-plan-limit').last();
    await expect(line).toContainText("You've used this month's Mirror messages.");
    if (plan === 'premium') await expect(line).toContainText('Your allowance starts again on');
    await expect(line.getByRole('link', { name: 'Upgrade to Premium' })).toHaveCount(plan === 'free' ? 1 : 0);
    await shoot(page, `limit-${plan}`);
    await close();
  }
});
