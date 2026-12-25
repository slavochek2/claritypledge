/**
 * P1897 Part A: in the Android store app an older Support answer with buying steps reads as the approved line, and a new
 * question tells the server it comes from the app. A browser is unchanged. The messages are stubbed (as in p1555-support.spec.ts).
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const LINE = "Plans can't be bought in the app. To upgrade or manage your plan, open the Pricing page on claritypledge.com in your browser and log in.";
const BUYING = 'Guided start is six sessions with the founder. To buy it, open the plans page and press "Work with the founder".';
const OTHER = 'Open a chat and press "Call" at the top.';
const row = (id: string, role: string, body: string, minute: number, links: string[] = []) => ({
  id, role, body, links, offer_team: false, client_id: null, state: role === 'member' ? 'done' : null, started_at: null, created_at: new Date(Date.UTC(2026, 11, 20, 10, minute)).toISOString(),
});
const ROWS = [row('q1', 'member', 'How do I buy Guided start?', 1), row('a1', 'agent', BUYING, 2, ['pricing']), row('q2', 'member', 'How do I call someone?', 3), row('a2', 'agent', OTHER, 4)];

let member: TestUser;
test.beforeAll(async () => { member = await createTestUser({ name: 'Support Tester' }); });
test.afterAll(async () => { await deleteTestUser(member.user.id); });

async function open(page: Page, inApp: boolean) {
  const sent: unknown[] = [];
  if (inApp) await page.addInitScript(() => sessionStorage.setItem('cp_store_app', JSON.stringify({ shell: 'capacitor', version: null })));
  await page.route('**/rest/v1/rpc/support_my_access*', (r) => r.fulfill({ headers: cors, json: { visible: true, ai_enabled: true } }));
  await page.route('**/rest/v1/support_messages*', (r) => r.fulfill({ headers: cors, json: [...ROWS].reverse() }));
  await page.route('**/functions/v1/support-agent', (r) => {
    if (r.request().method() === 'POST') sent.push(r.request().postDataJSON());
    return r.fulfill({ headers: cors, json: { state: 'done' } });
  });
  await setTestSession(page, member.email);
  await page.goto('/support');
  await expect(page.getByText(OTHER)).toBeVisible();
  return sent;
}

for (const width of [320, 375, 1280]) {
  for (const inApp of [true, false]) {
    test(`${inApp ? 'app' : 'browser'} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      const sent = await open(page, inApp);
      await expect(page.getByText(LINE)).toHaveCount(inApp ? 1 : 0);
      await expect(page.getByText(BUYING)).toHaveCount(inApp ? 0 : 1);
      await expect(page.getByRole('link', { name: 'See the plans' })).toHaveCount(inApp ? 0 : 1);
      if (process.env.P1897_SHOTS) await page.screenshot({ path: `${process.env.P1897_SHOTS}/${inApp ? 'app' : 'browser'}-${width}.png` });
      await page.getByLabel('Ask ClarityPledge Support').fill('How much is Premium?');
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect.poll(() => sent.length).toBe(1);
      expect((sent[0] as { in_app?: boolean }).in_app).toBe(inApp ? true : undefined);
    });
  }
}
