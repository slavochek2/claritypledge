/**
 * P1983: two people walk one round of the demo in two browsers. The speaker gives a 9, asks for another try, then gives
 * a 10 and goes on: the listener is asked for a position. Before, a 10 left both without a way on, and nobody could
 * type: the box took words only after a recording.
 */
import { test, expect, type Browser, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';

test.describe('P1983: a demo round', () => {
  let host: TestUser;
  let code = '';

  test.beforeAll(async () => { host = await createTestUser({ name: 'P1983 Host' }); });
  test.afterAll(async () => {
    if (code) await supabaseAdmin.from('clarity_sessions').delete().eq('code', code);
    if (host) await deleteTestUser(host.user.id);
  });

  const say = async (page: Page, text: string) => {
    await page.getByRole('textbox').fill(text);
    await page.getByRole('button', { name: 'Confirm' }).click();
  };
  const rate = async (page: Page, n: number) => {
    await page.getByRole('button', { name: `Rate ${n}`, exact: true }).click();
    await page.getByRole('button', { name: 'Submit Rating' }).click();
  };
  const phone = (browser: Browser) => browser.newPage({ viewport: { width: 375, height: 740 } });

  test('a 9 can be tried again, and a 10 goes on to the next step', async ({ browser }) => {
    test.setTimeout(120_000);
    const speaker = await phone(browser);
    const listener = await phone(browser);

    await setTestSession(speaker, host.email);
    await speaker.goto('/demo');
    await speaker.getByPlaceholder('Enter your name').fill('Ann');
    await speaker.getByRole('button', { name: 'Create Session' }).click();
    code = (await speaker.locator('p.font-mono').innerText({ timeout: 20_000 })).trim();

    await listener.goto('/demo');
    await listener.getByPlaceholder('Enter your name').fill('Bob');
    await listener.getByPlaceholder('Enter 6-letter code').fill(code);
    await listener.getByRole('button', { name: 'Join Session' }).click();
    await listener.getByRole('checkbox').click();
    await listener.getByRole('button', { name: 'Start 10-Minute Session' }).click();

    await say(speaker, 'Meetings need an agenda');
    await say(listener, 'You want an agenda for meetings');
    await rate(listener, 8);
    await rate(speaker, 9);
    await expect(speaker.getByRole('button', { name: 'Accept as Understood' })).toBeVisible();
    await speaker.screenshot({ path: 'test-results/p1983-nine.png', fullPage: true });
    await speaker.getByRole('button', { name: 'Let them try again' }).click();

    await say(listener, 'Every meeting needs an agenda');
    await rate(listener, 8);
    await rate(speaker, 10);
    await expect(speaker.getByText('Perfect understanding achieved!')).toBeVisible();
    await expect(listener.getByText('Waiting for Ann to decide...')).toBeVisible();
    await speaker.screenshot({ path: 'test-results/p1983-ten.png', fullPage: true });
    await speaker.setViewportSize({ width: 1280, height: 800 });
    await speaker.screenshot({ path: 'test-results/p1983-ten-desktop.png' });
    await speaker.getByRole('button', { name: 'Accept as Understood' }).click();
    await expect(listener.getByText("What's your position on this?")).toBeVisible({ timeout: 15_000 });
    await Promise.all([speaker.close(), listener.close()]);
  });
});
