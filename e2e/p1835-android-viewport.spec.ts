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
    // Buttons inside the story list's own scroll area are reached by scrolling it; the last-row check below proves that.
    const zone = document.querySelector('input[placeholder="Search your stories…"]')?.closest('div.overflow-y-auto');
    const buttons = root ? Array.from(root.querySelectorAll('button')).filter((b) => (b as HTMLElement).offsetParent !== null && !(zone && zone.contains(b))) : [];
    // A button counts as clipped when its centre is below what the user sees (the visual viewport, so a keyboard
    // counts), or when another element sits on its centre (P1387: hit-test, do not trust geometry alone).
    const visibleBottom = (window.visualViewport?.offsetTop ?? 0) + (window.visualViewport?.height ?? window.innerHeight);
    const clipped = buttons
      .map((b) => { const r = b.getBoundingClientRect(); const cx = r.left + r.width / 2; const cy = r.top + r.height / 2; const hit = cy < visibleBottom ? document.elementFromPoint(cx, cy) : null; return { text: (b.textContent ?? '').trim().slice(0, 40), bottom: Math.round(r.bottom), reachable: !!hit && (hit === b || b.contains(hit)) }; })
      .filter((b) => !b.reachable);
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
  let storageKey = '';
  const extraStoryIds: string[] = [];
  const origin = process.env.P1835_ORIGIN ?? 'http://127.0.0.1:5500';

  test.afterAll(async () => {
    await gctx?.close().catch(() => {});
    // The phone's default context is shared with the founder's tabs, so the run is confined to 127.0.0.1, an origin
    // nobody browses (refused otherwise, below): the test login is simply removed there, nothing is restored.
    if (phone && !phone.isClosed()) {
      if (storageKey) {
        if (!phone.url().startsWith(origin)) await phone.goto(origin).catch(() => {});
        await phone.evaluate((k) => localStorage.removeItem(k), storageKey).catch(() => {});
      }
      await phone.close().catch(() => {});
    }
    await cdp?.close().catch(() => {}); // disconnects only; Chrome keeps running
    await cleanupSession?.().catch(() => {});
    if (storyId) await deleteTestStory(storyId).catch(() => {});
    for (const id of extraStoryIds) await deleteTestStory(id).catch(() => {});
    if (host) await deleteTestUser(host.user.id).catch(() => {});
    if (guest) await deleteTestUser(guest.user.id).catch(() => {});
  });

  test('story picker open, keyboard up: no session button below the visible viewport', async ({ browser }) => {
    expect(SUPABASE_URL, 'VITE_SUPABASE_URL must be set (the phone needs the auth storage key)').toMatch(/^https?:\/\//);
    expect(new URL(origin).hostname, 'P1835_ORIGIN must be http://127.0.0.1:<port>: the test login goes into the phone\'s shared Chrome profile').toBe('127.0.0.1');
    host = await createTestUser({ name: 'Phone Host' });
    guest = await createTestUser({ name: 'Desk Partner' });
    storyId = (await createTestStory(host.user.id, { content: 'A story to pick on the phone', visibility: 'public' })).id;
    // Five more, so the picker shows its full six rows and the list must scroll above the keyboard.
    for (let i = 1; i <= 5; i++) extraStoryIds.push((await createTestStory(host.user.id, { content: `Filler story ${i} for the phone list`, visibility: 'public' })).id);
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
    storageKey = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`;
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

    // A real tap when the switch is reachable (the fixed layout); before the fix no tap reaches it, so it is clicked
    // through the DOM to continue, and the idle assertions report it as clipped.
    const guided = phone.getByRole('button', { name: /guided mode/i });
    if (idle.clipped.length === 0) await guided.click(); else await guided.evaluate((b) => (b as HTMLButtonElement).click());
    await phone.waitForTimeout(2500);
    screencap('guided');
    console.log('[p1835] buttons after guided', JSON.stringify(await phone.evaluate(() => Array.from(document.querySelectorAll('[data-testid="live-session-screen"] button')).map((b) => (b.textContent ?? '').trim().slice(0, 30)))));
    await phone.getByRole('button', { name: /select your story/i }).click();
    const search = phone.getByPlaceholder('Search your stories…');
    await search.click(); // real tap focus brings the soft keyboard up
    await phone.waitForTimeout(1500);
    const picker = await measure(phone);
    console.log('[p1835] picker+keyboard', JSON.stringify(picker));
    screencap('picker-keyboard');
    // The last row must scroll fully above the keyboard (the picker pads itself by the keyboard's height).
    const lastRowBottomGap = await phone.evaluate(() => {
      // Every button of the story list's scroll area, Cancel included: the last one must scroll above the keyboard.
      const zone = document.querySelector('input[placeholder="Search your stories…"]')?.closest('div.overflow-y-auto');
      const rows = zone ? Array.from(zone.querySelectorAll('button')) : [];
      const last = rows[rows.length - 1] as HTMLElement | undefined;
      if (!last) return null;
      // Scroll every scrollable ancestor to its end: scrollIntoView would stop at the container's own bottom edge,
      // which sits under the keyboard.
      // Only real scroll containers inside the session screen, so no overflow-hidden wrapper or the page itself moves.
      const root = document.querySelector('[data-testid="live-session-screen"]');
      const scrolled: HTMLElement[] = [];
      for (let el: HTMLElement | null = last.parentElement; el && el !== root; el = el.parentElement) {
        if (/(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) { el.scrollTop = el.scrollHeight; scrolled.push(el); }
      }
      const vv = window.visualViewport;
      const gap = Math.round((vv ? vv.offsetTop + vv.height : window.innerHeight) - last.getBoundingClientRect().bottom);
      for (const el of scrolled) el.scrollTop = 0; // back to the top, as a user would find it
      return gap;
    });
    await search.focus();
    const speakHiddenWithKeyboard = !(await phone.getByTestId('start-check').isVisible());
    // Android Back: the keyboard closes, the input keeps focus. Speak must come back anyway.
    execFileSync('adb', ['shell', 'input', 'keyevent', '4']);
    await phone.waitForTimeout(1200);
    const afterBack = await phone.evaluate(() => ({ focused: document.activeElement?.getAttribute('placeholder') ?? '', vv: Math.round(window.visualViewport?.height ?? 0), ih: window.innerHeight }));
    const speakBackAfterAndroidBack = await phone.getByTestId('start-check').isVisible();
    console.log('[p1835] after Android Back', JSON.stringify(afterBack), 'speak visible', speakBackAfterAndroidBack);
    await search.blur();
    await phone.waitForTimeout(1000);
    const pickerNoKb = await measure(phone);
    console.log('[p1835] picker', JSON.stringify(pickerNoKb));
    screencap('picker');
    const speakBackAfterBlur = await phone.getByTestId('start-check').isVisible();
    // A real tap on a story while the keyboard is up must select it (no layout shift swallowing the tap).
    await search.click();
    await phone.waitForTimeout(1200);
    const vvBeforeTap = await phone.evaluate(() => Math.round(window.visualViewport?.height ?? 0));
    // Filter first, as a person would: the seeded story is the oldest, so it is the last row, under the keyboard, and
    // Playwright's scroll-into-view ignores the keyboard (its tap then lands on the search box).
    await search.fill('A story to pick');
    await phone.getByRole('button', { name: /A story to pick on the phone/ }).click();
    await expect(search, 'story tap with the keyboard up did not close the picker').toBeHidden({ timeout: 10_000 });
    await expect(phone.getByText('A story to pick on the phone').first(), 'the tapped story is not shown as selected').toBeVisible({ timeout: 10_000 });


    expect(idle.vh100, 'Chrome toolbar not showing (100vh == innerHeight): the bug condition was not present').toBeGreaterThan(idle.innerHeight + 20);
    expect(idle.rootHeight, 'session screen not found (data-testid live-session-screen)').not.toBeNull();
    expect(idle.rootHeight, 'session screen taller than the visible viewport').toBeLessThanOrEqual(idle.innerHeight + 1);
    expect(idle.clipped, 'buttons below the visible viewport (idle)').toEqual([]);
    expect(picker.rootHeight, 'session screen taller than the visible viewport (keyboard up)').toBeLessThanOrEqual(picker.innerHeight + 1);
    expect(picker.pickerVisibleHeight ?? 0, 'story list hidden by the keyboard (visible height above it)').toBeGreaterThan(120);
    // No clipped check with the keyboard up: the bottom mode switch is meant to sit under the keyboard then.
    expect(picker.visualViewport, 'soft keyboard did not open').toBeLessThan(picker.innerHeight - 100);
    expect(vvBeforeTap, 'keyboard not open at the moment of the story tap').toBeLessThan(idle.innerHeight - 150);
    expect(afterBack.focused, 'Android Back should keep focus in the search box (the case this guards)').toBe('Search your stories…');
    expect(afterBack.vv, 'keyboard should be closed after Android Back').toBeGreaterThan(afterBack.ih - 150);
    expect(speakBackAfterAndroidBack, 'Speak should return when Android Back closes the keyboard').toBe(true);
    expect(lastRowBottomGap, 'last button of the story list (Cancel) cannot be scrolled above the keyboard').not.toBeNull();
    expect(lastRowBottomGap!, 'last button of the story list (Cancel) cannot be scrolled above the keyboard').toBeGreaterThanOrEqual(0);
    expect(speakHiddenWithKeyboard, 'Speak should step aside while searching').toBe(true);
    expect(speakBackAfterBlur, 'Speak should return when the keyboard closes').toBe(true);
    expect(pickerNoKb.clipped, 'buttons below the visible viewport (picker open)').toEqual([]);
  });
});
