/**
 * @file p1899-app-plan-line.spec.ts
 * @description P1899: inside the Android store app the approved plan line stands where a browser offers an upgrade. The pricing
 * page and its two old addresses, the Usage page, and a call notice with two lines on the real call screen
 * (gate fixture), where the text may cover no call control. The plan answers are stubbed.
 * Cost: one pooled TEST user per signed-in test (three a run); no metered service, no edge function.
 * P1899_SHOTS=<folder> saves a picture of each.
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession } from './helpers/test-user';

const LINE = "Plans can't be bought in the app. To upgrade or manage your plan, open the Pricing page on claritypledge.com in your browser and log in.";
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const WIDTHS = [[320, 568], [360, 643], [375, 700]] as const;
const FREE = {
  plan: 'free', enforced: true, mirror_used: 45, mirror_limit: 50, mirror_unlimited: false, meeting_minutes_used: 300, meeting_minutes_limit: 300,
  meeting_unlimited: false, renews_at: '2030-02-01T00:00:00Z', call_minutes_limit: 45, people_per_call_limit: 2,
};

test.use({ hasTouch: true, isMobile: true });

const asApp = (page: Page) => page.addInitScript(() => sessionStorage.setItem('cp_store_app', JSON.stringify({ shell: 'capacitor', version: null })));
const rpc = (page: Page, name: string, json: unknown) => page.route(`**/rest/v1/rpc/${name}*`, (r) => r.fulfill({ headers: cors, json }));
const shot = async (page: Page, name: string) => { if (process.env.P1899_SHOTS) await page.screenshot({ path: `${process.env.P1899_SHOTS}/${name}.png` }); };
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
const payLinks = (page: Page) => page.locator('a[href*="pricing"], a[href*="offers"], a[href*="program"], a[href*="donate"], a[href*="stripe"], a[href*="//claritypledge.com"], a[href*="//www.claritypledge.com"]');

for (const [width, height] of WIDTHS) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    for (const path of ['/pricing', '/program', '/offers']) {
      test(`${path} says where plans are managed`, async ({ page }) => {
        await asApp(page);
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1, name: 'Pricing' })).toBeVisible();
        await expect(page.getByText(LINE)).toBeVisible();
        await expect(page.locator('main').getByText(LINE)).toBeVisible();
        await expect(page.locator('main')).not.toContainText('$');
        await expect(payLinks(page)).toHaveCount(0);
        await noSideScroll(page);
        if (path === '/pricing') await shot(page, `pricing-${width}`);
      });
    }

    test('signed in: the pricing page\'s menu leads away without a way to pay, and Usage says the line', async ({ page }) => {
      await asApp(page);
      await rpc(page, 'my_plan', FREE);
      const member = await createTestUser({ name: 'Plan Tester' });
      try {
        await setTestSession(page, member.email);
        await page.goto('/pricing');
        await expect(page.getByText(LINE)).toBeVisible();
        await expect(payLinks(page)).toHaveCount(0);
        await shot(page, `pricing-signed-in-${width}`);
        await page.getByRole('navigation').getByText('You', { exact: true }).click();
        const usage = page.getByRole('link', { name: /^Usage/ });
        await expect(usage).toBeVisible();
        await expect(payLinks(page)).toHaveCount(0);
        await shot(page, `menu-${width}`);
        await usage.click();
        await expect(page).toHaveURL(/\/settings\/usage$/);
        await expect(page.getByTestId('usage').getByText(LINE)).toBeVisible();
        await expect(page.getByTestId('usage-upgrade')).toHaveCount(0);
        await noSideScroll(page);
        await shot(page, `usage-${width}`);
      } finally {
        await deleteTestUser(member.user.id);
      }
    });

    test('a call notice with two lines covers no call control', async ({ page }) => {
      await asApp(page);
      const at = (s: number) => new Date(Date.now() + s * 1000).toISOString();
      await rpc(page, 'chat_call_plan_state', { host_limited: true, is_host: true, ends_at: at(420), grace: [{ user_id: 'user-id-2', name: 'Test Guest', until: at(290) }] });
      await page.goto('/tree/_gate/listening-game?phase=cards-down&kind=dm&video=1&clarify=1');
      await expect(page.getByTestId('call-controls-bar')).toBeVisible();
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('fixture-call', { detail: { plan: true } })));
      const notice = page.getByTestId('call-plan-banner');
      await expect(notice.getByText(LINE)).toBeVisible();
      await shot(page, `call-${width}`);
      const box = (await notice.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      const line = (await notice.getByText(LINE).boundingBox())!;
      expect(line.y + line.height).toBeLessThanOrEqual(box.y + box.height);
      for (const id of ['call-minimise', 'call-people', 'call-controls-bar', 'call-request-to-listen']) {
        const c = (await page.getByTestId(id).boundingBox())!;
        expect(c.y >= box.y + box.height || c.y + c.height <= box.y, `${id} is clear of the notice`).toBe(true);
        expect(c.y >= 0 && c.y + c.height <= height, `${id} is on the screen`).toBe(true);
      }
    });
  });
}
