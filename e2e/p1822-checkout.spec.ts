/**
 * @file p1822-checkout.spec.ts
 * P1822: a signed-in person buys Premium through /pricing and Stripe's hosted checkout in TEST mode (Stripe's published
 * test card 4242), and the webhook writes their plan record. Needs the TEST server's Stripe test-mode secrets and fails
 * without them (never skips: a 503 from a misconfigured checkout must not read as a pass).
 * P1894: both periods, each at the amount its price says; the code field on monthly only; Back keeps the period. Guided start is bought once, in dollars, and is the buyer's plan at once (D12).
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createClient } from '@supabase/supabase-js';

const PERIODS = [
  { period: 'monthly', price: '$119', charge: '$119.00', interval: 'month', minDays: 25 },
  { period: 'yearly', price: '$83', charge: '$996.00', interval: 'year', minDays: 360 },
] as const;

/** Coming back from Stripe's site, headless Chromium sometimes reports a 0x0 window, so nothing on the page counts as visible. */
async function restoreWindow(page: Page) {
  await page.setViewportSize({ width: 1280, height: 721 });
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1280);
}

/** Fills Stripe's hosted card form with its published test card and pays. */
async function payWithTestCard(page: Page) {
  // Card fields may sit in Stripe's own frame: fill by placeholder in whichever frame holds it.
  const fillAnywhere = async (placeholder: string, value: string) => {
    for (let t = 0; t < 30; t++) {
      for (const f of page.frames()) {
        const el = f.getByPlaceholder(placeholder, { exact: false });
        if (await el.count().catch(() => 0)) { await el.first().fill(value); return; }
      }
      await page.waitForTimeout(1000);
    }
    throw new Error(`no field ${placeholder}`);
  };
  await fillAnywhere('Card number', '4242 4242 4242 4242');
  await fillAnywhere('MM / YY', '12 / 34');
  await fillAnywhere('Security code', '123');
  await fillAnywhere('First and last name', 'P1822 Buyer');
  const submit = async () => {
    for (const f of page.frames()) {
      const b = f.locator('button[type="submit"], button:has-text("Subscribe"), button:has-text("Pay")');
      if (await b.count().catch(() => 0)) { await b.last().click(); return; }
    }
    throw new Error('no submit button');
  };
  await submit();
}

for (const { period, price, charge, interval, minDays } of PERIODS) test.describe(`P1822 checkout, ${period}`, () => {
  test.setTimeout(180_000);
  let user: TestUser;

  test.beforeAll(async () => {
    user = await createTestUser({ name: 'P1822 Buyer' });
  });
  test.afterAll(async () => {
    if (user) await deleteTestUser(user.user.id);
  });

  test('a signed-in buyer pays with the test card and gets the plan record', async ({ page }) => {
    await setTestSession(page, user.email);
    await page.goto(`/pricing?period=${period}`);
    // The signed-in button only once the page knows who is signed in (signed out, it links to sign-in).
    await expect(page.getByText('P1822 Buyer').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('premium-price').getByText(price, { exact: true })).toBeVisible();
    const reply = page.waitForResponse((r) => r.url().includes('/functions/v1/stripe-checkout') && r.request().method() === 'POST');
    await page.getByTestId('plan-subscription-cta').click();
    const res = await reply;
    expect(res.status(), `checkout function answered: ${await res.text().catch(() => '')}`).toBe(200);
    await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 });

    await expect(page.getByText(charge).first()).toBeVisible({ timeout: 30_000 });
    // The code field: checked once the card form is up, so a slow page cannot pass for "no field".
    // Stripe keeps the card fields in a frame of its own.
    await expect.poll(async () => {
      const found = await Promise.all(page.frames().map((f) => f.getByPlaceholder('Card number').count().catch(() => 0)));
      return found.some(Boolean);
    }, { timeout: 30_000 }).toBe(true);
    await expect(page.getByText(/add (promotion )?code/i)).toHaveCount(period === 'monthly' ? 1 : 0);

    await payWithTestCard(page);

    await page.waitForURL(/\/pricing\?subscribed=1/, { timeout: 60_000 });

    const url = process.env.VITE_SUPABASE_URL!;
    const service = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!);
    let row: { status: string; billing_interval: string | null; current_period_end: string | null } | null = null;
    let last = '';
    for (let i = 0; i < 20 && !row; i++) {
      const { data, error } = await service.from('user_plans')
        .select('status, billing_interval, current_period_end').eq('user_id', user.user.id).maybeSingle();
      last = JSON.stringify({ data, error });
      if (data?.status === 'active') row = data;
      else await page.waitForTimeout(3000);
    }
    expect(row, `the webhook wrote an active plan record; last read ${last}`).not.toBeNull();
    expect(row!.billing_interval).toBe(interval);
    expect(new Date(row!.current_period_end!).getTime()).toBeGreaterThan(Date.now() + minDays * 86400_000);
  });

  test('Back from Stripe returns to the same period (P1894)', async ({ page }) => {
    // Its own buyer: the one above is already on the plan.
    const other = await createTestUser({ name: 'P1894 Back' });
    try {
      await setTestSession(page, other.email);
      await page.goto(`/pricing?period=${period}`);
      await expect(page.getByText('P1894 Back').first()).toBeVisible({ timeout: 20_000 });
      await page.getByTestId('plan-subscription-cta').click();
      await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 });
      await page.getByTestId('business-link').first().click();
      await page.waitForURL(new RegExp(`/pricing\\?period=${period}`), { timeout: 30_000 });
      await restoreWindow(page);
      await expect(page.getByTestId('premium-price').getByText(price, { exact: true })).toBeVisible();
      // The browser's own Back, from a fresh checkout: the same period, and a button that works.
      // As above: until the page knows who is signed in, the button is the sign-in link.
      await expect(page.getByText('P1894 Back').first()).toBeVisible({ timeout: 20_000 });
      await page.getByTestId('plan-subscription-cta').click();
      await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 });
      await page.goBack();
      await page.waitForURL(new RegExp(`/pricing\\?period=${period}`), { timeout: 30_000 });
      await restoreWindow(page);
      await expect(page.getByTestId('premium-price').getByText(price, { exact: true })).toBeVisible();
      await expect(page.getByTestId('plan-subscription-cta')).toBeEnabled();
    } finally {
      await deleteTestUser(other.user.id);
    }
  });

  test('Subscribe while signed out: after sign-in checkout opens by itself, once (P1894)', async ({ page }) => {
    const other = await createTestUser({ name: 'P1894 Signin' });
    try {
      await page.goto(`/pricing?period=${period}`);
      await page.getByTestId('plan-subscription-cta').click();
      await page.waitForURL(/\/login\?redirect=/);
      const signIn = page.url();
      await setTestSession(page, other.email);
      await page.goto(signIn);
      await page.waitForURL(/checkout\.stripe\.com/, { timeout: 45_000 });
      await expect(page.getByText(charge).first()).toBeVisible({ timeout: 30_000 });
      await page.goBack();
      await page.waitForURL(new RegExp(`/pricing\\?period=${period}$`), { timeout: 30_000 });
      await restoreWindow(page);
      await expect(page.getByTestId('plan-subscription-cta')).toBeEnabled();
      // Long enough for a second opening to have happened.
      await page.waitForTimeout(5000);
      expect(page.url()).toContain('/pricing');
    } finally {
      await deleteTestUser(other.user.id);
    }
  });
});

test.describe('P1894 Guided start checkout', () => {
  test.setTimeout(180_000);
  // Stripe picks a local currency from the buyer's network address, so from the US this passes either way;
  // the server test pins the setting that keeps it in dollars.

  test('pressed while signed out: after sign-in Stripe opens at $1,800 in dollars, and paying makes it their plan for three months', async ({ page }) => {
    const buyer = await createTestUser({ name: 'P1894 Guided' });
    try {
      await page.goto('/pricing');
      await page.getByTestId('guided-start-cta').click();
      await page.waitForURL(/\/login\?redirect=/);
      const signIn = page.url();
      await setTestSession(page, buyer.email);
      await page.goto(signIn);
      await page.waitForURL(/checkout\.stripe\.com/, { timeout: 45_000 });
      await expect(page.getByText(/1,800\.00/).first()).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('body')).not.toContainText(/conversion fee|Choose currency/i);
      // What comes later is said before paying, with its price and its day.
      await expect(page.getByText(/\$119\.00/).first()).toBeVisible();
      // Our own sentence stands above the pay button, in Stripe's frame with the card fields.
      await expect.poll(async () => {
        const found = await Promise.all(page.frames().map((f) => f.getByText(/Premium is included until .+ until you cancel/).first().isVisible().catch(() => false)));
        return found.some(Boolean);
      }, { timeout: 30_000 }).toBe(true);
      await payWithTestCard(page);
      await page.waitForURL(/\/pricing\?subscribed=1&plan=guided_start/, { timeout: 60_000 });
      await restoreWindow(page);
      await expect(page.getByTestId('pricing-subscribed')).toContainText('Thank you for starting Guided start');
      // The plan appears by itself, without a reload, and nothing is left to buy.
      await expect(page.getByTestId('guided-start-until')).toContainText('$119', { timeout: 45_000 });
      await expect(page.getByTestId('guided-start-cta')).toHaveCount(0);
      await expect(page.getByTestId('plan-subscription-cta')).toHaveCount(0);
      // Their own page at Stripe opens on their login here: no email and no code (D14).
      const [answer] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/functions/v1/stripe-checkout') && r.request().method() === 'POST'),
        page.getByTestId('plan-manage-cta').click(),
      ]);
      expect(answer.status()).toBe(200);
      await page.waitForURL(/billing\.stripe\.com\/p\/session/, { timeout: 30_000 });
      await expect(page.getByText('ClarityPledge Premium').first()).toBeVisible({ timeout: 30_000 });
      await page.goto('/pricing?period=yearly');
      await restoreWindow(page);
      await expect(page.getByTestId('guided-start-until')).toBeVisible({ timeout: 20_000 });
      const service = createClient(process.env.VITE_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
      const { data: row } = await service.from('user_plans')
        .select('status, billing_interval, current_period_end').eq('user_id', buyer.user.id).single();
      expect(row).toMatchObject({ status: 'trialing', billing_interval: 'month' });
      const days = (new Date(row!.current_period_end!).getTime() - Date.now()) / 86400_000;
      expect(days).toBeGreaterThan(88);
      expect(days).toBeLessThan(93);
      // A second purchase is refused by the server too, not only hidden on the page.
      const again = await page.evaluate(async ([url, key]) => {
        const stored = Object.entries(localStorage).find(([k]) => /^sb-.*auth-token$/.test(k))?.[1] ?? '{}';
        const res = await fetch(`${url}/functions/v1/stripe-checkout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${JSON.parse(stored).access_token}` },
          body: JSON.stringify({ plan: 'guided_start', period: 'year', amount: 180000, currency: 'usd', then: 11900 }),
        });
        return res.status;
      }, [process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!]);
      expect(again).toBe(409);
    } finally {
      await deleteTestUser(buyer.user.id);
    }
  });
});
