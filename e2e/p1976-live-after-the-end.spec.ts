/**
 * P1976: when a recorded /live session is over, or a person is leaving it, that page stops recording and stays stopped.
 * Before the fix the page's own start rule ran again after every stop, so it began a new recording on the closing screen, over and over.
 *
 * Real UI on both sides (.claude/rules/live.md). The recorder is a stub that only counts its starts; nothing is uploaded.
 */
import { test, expect, type Browser, type Page } from '@playwright/test';
import { createTestUser, setTestSession, deleteTestUser, deleteClaritySession } from './helpers/test-user';
import { supabaseAdmin } from './helpers/supabase-admin';

const counts = (page: Page) => page.evaluate(() => (window as unknown as { __p1976: { mic: number; rec: number; running: number; waiting: boolean } }).__p1976);
const LIVE = /understand you\?/;

/** A working microphone and a recorder that only counts. */
async function installMedia(page: Page): Promise<void> {
  // nothing leaves for storage or transcription: the page takes a refusal as final and carries on
  await page.route(/functions\/v1\/gcs-signed-url|rpc\/create_transcription_job/, (route) => route.fulfill({ status: 400, contentType: 'application/json', body: '{}' }));
  await page.addInitScript(() => {
    const seen = { mic: 0, rec: 0, running: 0, waiting: false };
    (window as unknown as { __p1976: typeof seen }).__p1976 = seen;
    navigator.mediaDevices.getUserMedia = async () => {
      seen.mic += 1;
      // SLOW: the recorder's own request, which comes once the live view shows, waits like a slow device until SLOW is cleared
      while (localStorage.getItem('p1976-slow-recorder') && document.body.innerText.includes('understand you?')) {
        seen.waiting = true;
        await new Promise((r) => setTimeout(r, 100));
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
      start() { seen.rec += 1; seen.running += 1; this.state = 'recording'; }
      stop() { seen.running -= 1; this.state = 'inactive'; this.onstop?.(); }
      requestData() {}
      pause() {}
      resume() {}
    }
    (window as unknown as { MediaRecorder: unknown }).MediaRecorder = CountingRecorder;
  });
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
async function withPair(browser: Browser, recorded: boolean, slowRecorder: boolean, run: (host: Page, guest: Page, code: string) => Promise<void>): Promise<void> {
  const [hostCtx, guestCtx] = [await browser.newContext(), await browser.newContext()];
  const [host, guest] = [await hostCtx.newPage(), await guestCtx.newPage()];
  const users: Awaited<ReturnType<typeof createTestUser>>[] = [];
  let code: string | null = null;
  try {
    await installMedia(host);
    await installMedia(guest);
    if (slowRecorder) await guest.addInitScript(() => localStorage.setItem('p1976-slow-recorder', '1'));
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
    await run(host, guest, code);
  } finally {
    if (code) await deleteClaritySession(code).catch(() => {});
    for (const u of users) await deleteTestUser(u.user.id);
    await hostCtx.close();
    await guestCtx.close();
  }
}

test.describe('P1976: recording after the end of a live session', () => {
  test.describe.configure({ timeout: 120_000 });

  /** Recording runs, `end` closes the session, and from then on the guest's page never starts the recorder again. */
  async function staysStopped(guest: Page, end: () => Promise<void>): Promise<void> {
    await expect.poll(async () => (await counts(guest)).rec, { timeout: 15_000 }).toBe(1); // control: it does record during the session
    await end();
    await expect(guest.getByText(LIVE)).toHaveCount(0, { timeout: 30_000 }); // the closing screen
    await guest.waitForTimeout(5_000);
    expect(await counts(guest)).toMatchObject({ rec: 1, running: 0 });
  }

  test('the host ends the session: the guest is not recorded on the closing screen', async ({ browser }) => {
    await withPair(browser, true, false, (host, guest) => staysStopped(guest, () => host.getByRole('button', { name: 'End Session' }).click()));
  });

  test('the guest leaves: their own page does not start recording again', async ({ browser }) => {
    await withPair(browser, true, false, (_host, guest) => staysStopped(guest, () => guest.getByRole('button', { name: 'End Session' }).click()));
  });

  test('the guest leaves while the recorder is still starting: it does not run on afterwards', async ({ browser }) => {
    await withPair(browser, true, true, async (_host, guest) => {
      await expect.poll(async () => (await counts(guest)).waiting, { timeout: 15_000 }).toBe(true);
      await guest.getByRole('button', { name: 'End Session' }).click();
      await expect(guest.getByText('Session ended')).toBeVisible({ timeout: 30_000 });
      await guest.evaluate(() => localStorage.removeItem('p1976-slow-recorder')); // the device answers now
      await expect.poll(async () => (await counts(guest)).rec, { timeout: 10_000 }).toBe(1); // the late start did happen
      await guest.waitForTimeout(2_000);
      expect(await counts(guest)).toMatchObject({ running: 0 });
    });
  });

  test('the guest loses the seat: recording stops with the session', async ({ browser }) => {
    await withPair(browser, true, false, async (_host, guest, code) => {
      await expect.poll(async () => (await counts(guest)).rec, { timeout: 15_000 }).toBe(1);
      const other = await createTestUser({ name: 'Cleo' });
      try {
        const { error } = await supabaseAdmin.from('clarity_sessions').update({ joiner_profile_id: other.user.id, joiner_name: 'Cleo' }).eq('code', code);
        expect(error).toBeNull();
        await expect(guest.getByText(LIVE)).toHaveCount(0, { timeout: 30_000 });
        await guest.waitForTimeout(3_000);
        expect(await counts(guest)).toMatchObject({ running: 0 });
      } finally {
        await deleteTestUser(other.user.id);
      }
    });
  });
});
