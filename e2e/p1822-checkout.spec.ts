/**
 * @file p1822-checkout.spec.ts
 * P1822: a signed-in person buys Premium through /pricing and Stripe's hosted checkout in TEST mode (Stripe's published
 * test card 4242), and the webhook writes their plan record. Needs the TEST server's Stripe test-mode secrets; skipped
 * when the checkout function answers that billing is not set up.
 */
import { test, expect } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createClient } from '@supabase/supabase-js';

test.describe('P1822 checkout', () => {
  test.setTimeout(180_000);
  let user: TestUser;

  test.beforeAll(async () => {
    user = await createTestUser({ name: 'P1822 Buyer' });
  });
  test.afterAll(async () => {
    if (user) await deleteTestUser(user.user.id);
  });

  test('a signed-in buyer pays with the test card and gets a Premium plan record', async ({ page }) => {
    await setTestSession(page, user.email);
    await page.goto('/pricing');
    // The signed-in button only once the page knows who is signed in (signed out, it links to sign-in).
    await expect(page.getByText('P1822 Buyer').first()).toBeVisible({ timeout: 20_000 });
    const reply = page.waitForResponse((r) => r.url().includes('/functions/v1/stripe-checkout') && r.request().method() === 'POST');
    await page.getByTestId('plan-subscription-cta').click();
    const res = await reply;
    test.skip(res.status() === 503, 'Stripe test mode is not configured on this TEST server');
    expect(res.status(), `checkout function answered: ${await res.text().catch(() => '')}`).toBe(200);
    await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 });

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
        const b = f.locator('button[type="submit"], button:has-text("Subscribe")');
        if (await b.count().catch(() => 0)) { await b.last().click(); return; }
      }
      throw new Error('no submit button');
    };
    await submit();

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
    expect(row!.billing_interval).toBe('month');
    expect(new Date(row!.current_period_end!).getTime()).toBeGreaterThan(Date.now() + 25 * 86400_000);
  });
});
