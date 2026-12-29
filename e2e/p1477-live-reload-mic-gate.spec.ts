/**
 * P1477: a reloaded /live page must use the session's own recording setting, not the page's default (private).
 * Before the fix a participant of a recorded session came back without a microphone check, was never recorded again, and a
 * host reloading the waiting room was told the session is private.
 *
 * Real UI on both sides (.claude/rules/live.md). The recorder is a stub that only counts its starts, so nothing is uploaded.
 */
import { test, expect, type Browser, type Page } from '@playwright/test';
import { createTestUser, setTestSession, deleteTestUser, deleteClaritySession } from './helpers/test-user';
import { advanceSessionState } from './helpers/test-realtime';

const DENY = 'p1477-deny-mic';
const counts = (page: Page) => page.evaluate(() => (window as unknown as { __p1477: { mic: number; rec: number } }).__p1477);
const LIVE = /understand you\?/;

/** A microphone that works until DENY is set, counted per page load, and a recorder that only counts its starts. */
async function installMedia(page: Page): Promise<void> {
  await page.addInitScript((flag) => {
    const seen = { mic: 0, rec: 0 };
    (window as unknown as { __p1477: typeof seen }).__p1477 = seen;
    navigator.mediaDevices.getUserMedia = async () => {
      seen.mic += 1;
      if (window.localStorage.getItem(flag) === '1') {
        await new Promise((r) => setTimeout(r, 1_000)); // a person takes a moment to refuse
        throw Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
      }
      const ctx = new AudioContext();
      return ctx.createMediaStreamDestination().stream;
    };
    class CountingRecorder extends EventTarget {
      static isTypeSupported() { return true; }
      state = 'inactive';
      mimeType = 'audio/webm';
      ondataavailable: unknown = null;
      onstop: (() => void) | null = null;
      onerror: unknown = null;
      start() { seen.rec += 1; this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.onstop?.(); }
      requestData() {}
      pause() {}
      resume() {}
    }
    (window as unknown as { MediaRecorder: unknown }).MediaRecorder = CountingRecorder;
  }, DENY);
}

async function dismissTermsIfShown(page: Page): Promise<void> {
  const cont = page.getByRole('button', { name: 'Continue', exact: true }); // exact: "Continue with Google" leaves for OAuth
  await cont.click({ timeout: 3_000 }).catch(() => {});
}

async function createSession(page: Page, recorded: boolean): Promise<string> {
  await page.goto('/live');
  const off = page.getByRole('switch', { name: 'Private session — recording disabled' });
  await expect(off).toBeVisible({ timeout: 30_000 });
  if (recorded) {
    await off.click();
    await expect(page.getByRole('switch', { name: 'Transcribe for AI insights' })).toBeVisible();
  }
  await page.getByRole('button', { name: 'New session' }).click();
  await dismissTermsIfShown(page);
  await expect(page.getByText('Invite Your Partner')).toBeVisible({ timeout: 20_000 });
  return (await page.getByTestId('share-link').textContent())!.split('/').pop()!;
}

/** Two signed-in people in the live view of one session; `run` gets both pages. */
async function withPair(browser: Browser, recorded: boolean, run: (host: Page, guest: Page) => Promise<void>): Promise<void> {
  const [hostCtx, guestCtx] = [await browser.newContext(), await browser.newContext()];
  const [host, guest] = [await hostCtx.newPage(), await guestCtx.newPage()];
  const users: Awaited<ReturnType<typeof createTestUser>>[] = [];
  let code: string | null = null;
  try {
    await installMedia(host);
    await installMedia(guest);
    users.push(await createTestUser({ name: 'Hana' }), await createTestUser({ name: 'Bob' }));
    await setTestSession(host, users[0].email);
    await setTestSession(guest, users[1].email);
    code = await createSession(host, recorded);
    await guest.goto(`/live/${code}?dev-recording=1`);
    // Signed in, the guest joins by itself. No helpers/live-join.ts here: the guest form shows for a moment before the sign-in is
    // restored, and a click on it then waits for ever for a button that has gone.
    await dismissTermsIfShown(guest);
    await expect(guest.getByText(LIVE).first()).toBeVisible({ timeout: 30_000 });
    await expect(host.getByText(LIVE).first()).toBeVisible({ timeout: 30_000 });
    await run(host, guest);
  } finally {
    if (code) await deleteClaritySession(code).catch(() => {});
    for (const u of users) await deleteTestUser(u.user.id);
    await hostCtx.close();
    await guestCtx.close();
  }
}

test.describe('P1477: reloading a live session', () => {
  test.describe.configure({ timeout: 120_000 });

  test('recorded, microphone denied: the guest gets the microphone dialog, not the live view', async ({ browser }) => {
    await withPair(browser, true, async (_host, guest) => {
      await guest.evaluate((flag) => window.localStorage.setItem(flag, '1'), DENY);
      await guest.reload();
      await expect(guest.getByRole('dialog').getByRole('button', { name: 'Cancel' })).toBeVisible({ timeout: 30_000 });
      await expect(guest.getByText(LIVE)).toHaveCount(0);
    });
  });

  for (const who of ['host', 'guest'] as const) {
    test(`recorded, microphone denied, then allowed: Try Again brings the ${who} back into the live view`, async ({ browser }) => {
      await withPair(browser, true, async (host, guest) => {
        const page = who === 'host' ? host : guest;
        await page.evaluate((flag) => window.localStorage.setItem(flag, '1'), DENY);
        await page.reload();
        const again = page.getByRole('dialog').getByRole('button', { name: 'Try Again' });
        await expect(again).toBeVisible({ timeout: 30_000 });
        expect((await counts(page)).mic).toBe(1); // asked once, not once per change of the microphone's status
        await expect(page.getByRole('button', { name: 'New session' })).toHaveCount(0); // not the lobby behind it
        await page.evaluate((flag) => window.localStorage.removeItem(flag), DENY);
        await again.click();
        await expect(page.getByText(LIVE).first()).toBeVisible({ timeout: 30_000 });
      });
    });
  }

  test('recorded, ended while the page was away: the ended screen, no question, no banner left', async ({ browser }) => {
    await withPair(browser, true, async (_host, guest) => {
      const url = guest.url();
      const code = url.split('/').pop()!.split('?')[0];
      const banner = () => guest.evaluate(() => window.localStorage.getItem('cp_active_session'));
      expect(await banner()).toContain(code); // control: it was there
      await guest.goto('about:blank');
      await advanceSessionState(code, { sessionEnded: true });
      await guest.goto(url);
      await expect(guest.getByRole('heading', { name: 'This session has ended' })).toBeVisible({ timeout: 30_000 });
      await expect.poll(banner).toBeNull();
      expect((await counts(guest)).mic).toBe(0);
    });
  });

  test('a guest who types the code of a private session is not asked for the microphone', async ({ browser }) => {
    const [hostCtx, guestCtx] = [await browser.newContext(), await browser.newContext()];
    const [host, guest] = [await hostCtx.newPage(), await guestCtx.newPage()];
    const users: Awaited<ReturnType<typeof createTestUser>>[] = [];
    let code: string | null = null;
    try {
      await installMedia(host);
      await installMedia(guest);
      users.push(await createTestUser({ name: 'Hana' }), await createTestUser({ name: 'Bob' }));
      await setTestSession(host, users[0].email);
      await setTestSession(guest, users[1].email);
      code = await createSession(host, false);
      await guest.goto('/live');
      await guest.evaluate((flag) => window.localStorage.setItem(flag, '1'), DENY);
      await guest.getByPlaceholder('Enter a code or link').fill(code);
      await guest.getByRole('button', { name: 'Join', exact: true }).click();
      await dismissTermsIfShown(guest);
      await expect(guest.getByText(LIVE).first()).toBeVisible({ timeout: 30_000 });
      expect(await counts(guest)).toEqual({ mic: 0, rec: 0 });
    } finally {
      if (code) await deleteClaritySession(code).catch(() => {});
      for (const u of users) await deleteTestUser(u.user.id);
      await hostCtx.close();
      await guestCtx.close();
    }
  });

  test('recorded, microphone granted: the guest is back in the live view and recording starts again', async ({ browser }) => {
    await withPair(browser, true, async (_host, guest) => {
      const errors: string[] = [];
      guest.on('pageerror', (e) => errors.push(e.message));
      await expect.poll(async () => (await counts(guest)).rec, { timeout: 15_000 }).toBeGreaterThan(0); // recording before the reload
      await guest.reload();
      await expect(guest.getByText(LIVE).first()).toBeVisible({ timeout: 30_000 });
      await expect.poll(async () => (await counts(guest)).rec, { timeout: 15_000 }).toBeGreaterThan(0);
      expect(errors).toEqual([]);
    });
  });

  test('private: the guest is straight back in the live view, the microphone is never asked for, nothing is recorded', async ({ browser }) => {
    await withPair(browser, false, async (_host, guest) => {
      await guest.evaluate((flag) => window.localStorage.setItem(flag, '1'), DENY);
      await guest.reload();
      await expect(guest.getByText(LIVE).first()).toBeVisible({ timeout: 30_000 });
      await guest.waitForTimeout(3_000);
      expect(await counts(guest)).toEqual({ mic: 0, rec: 0 });
    });
  });

  for (const recorded of [true, false]) {
    test(`a ${recorded ? 'recorded' : 'private'} session says so in the waiting room, also after a reload`, async ({ browser }) => {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      let user: Awaited<ReturnType<typeof createTestUser>> | null = null;
      let code: string | null = null;
      const says = recorded ? 'Session transcribed for AI insights' : 'Private session';
      try {
        await installMedia(page);
        user = await createTestUser({ name: 'Hana' });
        await setTestSession(page, user.email);
        code = await createSession(page, recorded);
        await expect(page.getByText(says, { exact: true })).toBeVisible();
        await page.reload();
        await expect(page.getByText('Invite Your Partner')).toBeVisible({ timeout: 30_000 });
        await expect(page.getByText(says, { exact: true })).toBeVisible();
        if (recorded) await expect.poll(async () => (await counts(page)).mic).toBeGreaterThan(0); // the waiting host is asked again
        else {
          await page.waitForTimeout(2_000);
          expect((await counts(page)).mic).toBe(0);
        }
      } finally {
        if (code) await deleteClaritySession(code).catch(() => {});
        if (user) await deleteTestUser(user.user.id);
        await ctx.close();
      }
    });
  }
});
