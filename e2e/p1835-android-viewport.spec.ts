/**
 * @file p1835-android-viewport.spec.ts
 * @description P1835 canary, on a REAL Android phone only. OPT-IN and manual:
 *
 *   P1835_ANDROID=1 P1835_SHOTS=<dir> npx playwright test --project=chromium e2e/p1835-android-viewport.spec.ts
 *
 * Why a phone: the bug needs 100vh > innerHeight, which happens only while Chrome's toolbar is showing.
 * DevTools/Playwright emulation reports 100vh == 100dvh == innerHeight, so it cannot fail there.
 *
 * Needs: phone on USB, `adb forward tcp:9333 localabstract:chrome_devtools_remote`,
 * `adb reverse tcp:<port> tcp:<port>` for this checkout's dev server, phone unlocked.
 * The phone is the host (ONE new tab, founder's tabs untouched); the partner is local headless Chromium.
 *
 * Symptom asserted: with the story picker open, every button of the session screen sits inside the
 * visible viewport (rect.bottom <= innerHeight), and the session screen is no taller than the viewport.
 */
import { test, expect, chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestSessionInDB } from './helpers/test-session';
import { createTestStory, deleteTestStory } from './helpers/test-story';
import { signIn } from './helpers/test-chat';

const ON = process.env.P1835_ANDROID === '1';
const CDP = process.env.P1835_CDP ?? 'http://127.0.0.1:9333';
const SHOTS = process.env.P1835_SHOTS ?? '';
const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';

function screencap(name: string): void {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const png = execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), png);
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const probe = (h: string) => { const d = document.createElement('div'); d.style.height = h; document.body.appendChild(d); const v = d.offsetHeight; d.remove(); return v; };
    const root = document.querySelector('[data-testid="live-session-screen"]');
    const rootRect = root?.getBoundingClientRect();
    const buttons = root ? Array.from(root.querySelectorAll('button')).filter((b) => (b as HTMLElement).offsetParent !== null) : [];
    const clipped = buttons
      .map((b) => ({ text: (b.textContent ?? '').trim().slice(0, 40), bottom: Math.round(b.getBoundingClientRect().bottom) }))
      .filter((b) => b.bottom > window.innerHeight + 1);
    const list = document.querySelector('input[placeholder="Search your stories…"]')?.closest('div.overflow-y-auto') as HTMLElement | null;
    return {
      innerHeight: window.innerHeight, vh100: probe('100vh'), dvh100: probe('100dvh'),
      visualViewport: Math.round(window.visualViewport?.height ?? 0),
      rootBottom: rootRect ? Math.round(rootRect.bottom) : null, rootHeight: rootRect ? Math.round(rootRect.height) : null,
      pickerZoneHeight: list ? Math.round(list.getBoundingClientRect().height) : null,
      // What the user can actually see of the list: the part above the soft keyboard (visualViewport bottom).
      pickerVisibleHeight: list ? (() => { const r = list.getBoundingClientRect(); const vv = window.visualViewport; const top = Math.max(r.top, vv?.offsetTop ?? 0); const bottom = Math.min(r.bottom, (vv?.offsetTop ?? 0) + (vv?.height ?? window.innerHeight)); return Math.max(0, Math.round(bottom - top)); })() : null,
      clipped,
      chain: (() => { const out: string[] = []; let el: Element | null = root ?? null; while (el && out.length < 8) { out.push(`${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).slice(0, 60)}=${Math.round(el.getBoundingClientRect().height)}`); el = el.parentElement; } return out; })(),
    };
  });
}

test.describe('P1835: live session screen fits the real phone viewport', () => {
  test.skip(!ON, 'real-device only: set P1835_ANDROID=1');
  test.setTimeout(240_000);

  let host: TestUser | undefined;
  let guest: TestUser | undefined;
  let storyId = '';
  let cleanupSession: (() => Promise<void>) | undefined;
  let phone: Page | undefined;
  let cdp: Browser | undefined;
  let gctx: BrowserContext | undefined;

  test.afterAll(async () => {
    await gctx?.close().catch(() => {});
    if (phone && !phone.isClosed()) await phone.close().catch(() => {});
    await cdp?.close().catch(() => {}); // disconnects only; Chrome keeps running
    await cleanupSession?.().catch(() => {});
    if (storyId) await deleteTestStory(storyId).catch(() => {});
    if (host) await deleteTestUser(host.user.id).catch(() => {});
    if (guest) await deleteTestUser(guest.user.id).catch(() => {});
  });

  test('story picker open, keyboard up: no session button below the visible viewport', async ({ browser, baseURL }) => {
    expect(SUPABASE_URL, 'VITE_SUPABASE_URL must be set (the phone needs the auth storage key)').toMatch(/^https?:\/\//);
    const origin = process.env.P1835_ORIGIN ?? baseURL!;
    host = await createTestUser({ name: 'Phone Host' });
    guest = await createTestUser({ name: 'Desk Partner' });
    storyId = (await createTestStory(host.user.id, { content: 'A story to pick on the phone', visibility: 'public' })).id;
    const s = await createTestSessionInDB(host.user.id, guest.name, { hostName: host.name, guestProfileId: guest.user.id });
    cleanupSession = s.cleanup;

    // Partner: local headless.
    gctx = await browser.newContext();
    const gpage = await gctx.newPage();
    await setTestSession(gpage, guest.email);
    await gpage.goto(`${origin}/live/${s.sessionCode}?skipMicCheck=true`);

    // Host: the phone.
    const sa = await signIn(host);
    const { data } = await sa.client.auth.getSession();
    const u = data.session!.user;
    const storageKey = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`;
    const value = JSON.stringify({
      access_token: data.session!.access_token, refresh_token: data.session!.refresh_token,
      expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: 'bearer',
      user: { id: u.id, email: u.email, created_at: u.created_at, app_metadata: u.app_metadata, user_metadata: u.user_metadata, aud: 'authenticated', role: 'authenticated' },
    });
    cdp = await chromium.connectOverCDP(CDP, { timeout: 120_000 });
    const ctx = cdp.contexts()[0];
    await ctx.grantPermissions(['microphone'], { origin }).catch(() => {});
    phone = await ctx.newPage();
    phone.setDefaultTimeout(20_000);
    await phone.goto(`${origin}/live`, { timeout: 60_000 });
    await phone.evaluate(([k, v]) => localStorage.setItem(k, v), [storageKey, value]);
    await phone.goto(`${origin}/live/${s.sessionCode}?skipMicCheck=true`, { timeout: 60_000 });
    await phone.bringToFront();
    const terms = phone.getByRole('button', { name: /accept|continue|got it/i });
    if (await terms.first().isVisible({ timeout: 3000 }).catch(() => false)) await terms.first().click();

    await expect(phone.getByTestId('start-check')).toBeVisible({ timeout: 60_000 });
    // Scroll the window back to top so Chrome shows its toolbar (the state the founder sees).
    await phone.evaluate(() => window.scrollTo(0, 0));
    await phone.waitForTimeout(800);
    const idle = await measure(phone);
    console.log('[p1835] idle', JSON.stringify(idle));
    screencap('idle');

    // Before the fix the mode switch is below the visible viewport and no tap reaches it, so it is clicked
    // through the DOM here; the idle assertions above are what prove it unreachable.
    await phone.getByRole('button', { name: /guided mode/i }).evaluate((b) => (b as HTMLButtonElement).click());
    await phone.waitForTimeout(2500);
    screencap('guided');
    console.log('[p1835] buttons after guided', JSON.stringify(await phone.evaluate(() => Array.from(document.querySelectorAll('[data-testid="live-session-screen"] button')).map((b) => (b.textContent ?? '').trim().slice(0, 30)))));
    await phone.getByRole('button', { name: /select your story/i }).evaluate((b) => (b as HTMLButtonElement).click());
    const search = phone.getByPlaceholder('Search your stories…');
    await search.click(); // real tap focus brings the soft keyboard up
    await phone.waitForTimeout(1500);
    const picker = await measure(phone);
    console.log('[p1835] picker+keyboard', JSON.stringify(picker));
    screencap('picker-keyboard');
    await search.blur();
    await phone.waitForTimeout(1000);
    const pickerNoKb = await measure(phone);
    console.log('[p1835] picker', JSON.stringify(pickerNoKb));
    screencap('picker');


    expect(idle.rootHeight, 'session screen not found (data-testid live-session-screen)').not.toBeNull();
    expect(idle.rootHeight, 'session screen taller than the visible viewport').toBeLessThanOrEqual(idle.innerHeight + 1);
    expect(idle.clipped, 'buttons below the visible viewport (idle)').toEqual([]);
    expect(picker.rootHeight, 'session screen taller than the visible viewport (keyboard up)').toBeLessThanOrEqual(picker.innerHeight + 1);
    expect(picker.pickerVisibleHeight ?? 0, 'story list hidden by the keyboard (visible height above it)').toBeGreaterThan(120);
    expect(picker.clipped, 'buttons below the visible viewport (picker open, keyboard up)').toEqual([]);
    expect(pickerNoKb.clipped, 'buttons below the visible viewport (picker open)').toEqual([]);
  });
});
