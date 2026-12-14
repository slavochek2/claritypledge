/**
 * P1849: inside the Android app, the first open after sign-in turns calls on. The whole real site runs here; only the
 * app's native side (Capacitor's StoreShell plugin) is a stand-in, since no Android runs in this test. The phone's own
 * question and ringing are checked on a real phone.
 */
import { test, expect, type BrowserContext } from '@playwright/test';
import { getTestAuthContext } from './helpers/auth-context';

type Phone = { receiveCalls: boolean; notificationsEnabled: boolean; fullScreenAllowed: boolean };

/** The phone's settings live in localStorage, so they outlast a reload as the app's own do. */
async function fakeApp(context: BrowserContext, start: Phone, allows: boolean) {
  await context.addInitScript(({ start, allows }) => {
    const KEY = 'fake_phone';
    const get = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? { ...start, asked: 0 };
    const answer = (p: ReturnType<typeof get>) => {
      localStorage.setItem(KEY, JSON.stringify(p));
      return { ...p, canRing: p.receiveCalls && p.notificationsEnabled && p.fullScreenAllowed };
    };
    const StoreShell = {
      getInfo: async () => ({ shell: 'capacitor', version: '1.0', ...answer(get()) }),
      setReceiveCalls: async ({ on }: { on: boolean }) => {
        const p = get();
        if (on && !p.notificationsEnabled) {
          p.asked += 1;
          p.notificationsEnabled = allows;
          p.receiveCalls = allows;
        } else p.receiveCalls = on;
        return answer(p);
      },
      setAccount: async () => ({}),
      openCallSetting: async () => {},
      callState: async () => {},
      confirmAnswer: async () => ({ ok: false }),
      addListener: async () => ({ remove: () => {} }),
    };
    (window as unknown as { Capacitor: unknown }).Capacitor = { isNativePlatform: () => true, Plugins: { StoreShell } };
  }, { start, allows });
}
const phone = (page: import('@playwright/test').Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('fake_phone') ?? 'null') as Phone & { asked: number });

test('the first open asks once and turns calls on, with no card', async ({ browser }) => {
  const { context, cleanup } = await getTestAuthContext('host', browser);
  try {
    await fakeApp(context, { receiveCalls: false, notificationsEnabled: false, fullScreenAllowed: true }, true);
    const page = await context.newPage();
    await page.goto('/chats');
    await expect.poll(async () => (await phone(page))?.receiveCalls).toBe(true);
    await page.reload();
    await expect(page.getByRole('navigation').first()).toBeVisible();
    expect((await phone(page)).asked).toBe(1);
    await expect(page.getByRole('region', { name: /calls/i })).toHaveCount(0);
  } finally {
    await cleanup();
  }
});

test('after a refusal the app says calls cannot ring, and a later open does not ask again', async ({ browser }) => {
  const { context, cleanup } = await getTestAuthContext('host', browser);
  try {
    await fakeApp(context, { receiveCalls: false, notificationsEnabled: false, fullScreenAllowed: true }, false);
    const page = await context.newPage();
    await page.goto('/chats');
    const card = page.getByRole('region', { name: 'Calls cannot ring on this phone.' });
    await expect(card).toContainText('Calls cannot ring on this phone.');
    await expect(page.getByRole('navigation').first()).toBeVisible();
    for (const width of [375, 320, 1280]) {
      await page.setViewportSize({ width, height: 700 });
      const box = await card.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
      await page.screenshot({ path: test.info().outputPath(`refused-${width}.png`) });
    }
    await page.reload();
    await expect(card).toBeVisible();
    expect((await phone(page)).asked).toBe(1);
    await card.getByRole('button', { name: 'Not now' }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await cleanup();
  }
});
