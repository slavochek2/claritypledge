#!/usr/bin/env node
/**
 * P1830 Part 3: real-phone check for screens with a bottom-anchored primary action.
 *
 * DevTools emulation does not model browser toolbars (Galaxy S22 Ultra: visible 643 px vs
 * 699 px for 100vh on the real phone; emulation reports 643 vs 643), so an emulated screenshot
 * is not a phone check. This script measures on the connected Android phone's real Chrome.
 *
 * Usage:
 *   node scripts/phone-check-android.mjs <path-or-url> --expect <action>[,<action>] [--out <png>] [--wait-ms <n>]
 *     <path-or-url>  '/live' (resolved against this worktree's dev server) or a full URL
 *     --expect       the data-primary-action value(s) this screen must show; every one must be
 *                    rendered AND inside the visible area, so a redirect to another screen fails
 *
 * Does, in order (the phone is the founder's: read-only adb calls plus the two port mappings):
 *   1. adb devices: exactly one phone, state 'device'
 *   2. adb reverse for a localhost target, adb forward tcp:9333 to Chrome's DevTools socket
 *   3. brings Chrome to the front only from the launcher (another app in front: stop)
 *   4. opens a NEW tab (never reuses the founder's tabs), loads the page, waits
 *   5. refuses to measure unless Chrome is in front and the tab is visible
 *   6. reads visualViewport, innerHeight, 100vh and every [data-primary-action] rect (all four edges)
 *   7. screencap to --out, closes its own tab
 * Prints one JSON line; exits 0 = every expected action is rendered and inside the visible area,
 * 1 = an expected action is missing or any marked action is outside, 2 = setup problem (no phone, bad arguments, page did not load...).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { worktreePort } from './lib/worktree-port.mjs';

const CDP_PORT = 9333;
const CHROME_PKG = 'com.android.chrome';

class SetupError extends Error {}
const setup = msg => { throw new SetupError(msg); };

function parseArgs(argv) {
  const flags = new Map();
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { positional.push(a); continue; }
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) setup(`${a} needs a value`);
    if (flags.has(a)) setup(`${a} given twice${a === '--expect' ? '; pass a comma-separated list instead' : ''}`);
    flags.set(a, v);
    i++;
  }
  if (positional.length !== 1) setup('usage: node scripts/phone-check-android.mjs <path-or-url> --expect <action>[,<action>] [--out <png>] [--wait-ms <n>]');
  const expect = (flags.get('--expect') || '').split(',').map(s => s.trim()).filter(Boolean);
  if (expect.length === 0) setup('--expect <action> is required: name the data-primary-action this screen must show');
  const waitMs = flags.has('--wait-ms') ? Number(flags.get('--wait-ms')) : 3000;
  if (!Number.isFinite(waitMs) || waitMs < 0) setup('--wait-ms must be a number of milliseconds');
  const out = flags.get('--out') || path.join(process.cwd(), 'tmp', `phone-check-${Date.now()}.png`);
  return { target: positional[0], expect, waitMs, out };
}

const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8' }).trim();
const focused = () => adb('shell', 'dumpsys', 'window').split('\n').find(l => l.includes('mCurrentFocus')) || '';

/**
 * How much of the page is really on the phone's screen, 0 to 1. Chrome calls a background tab, and a page
 * under its open address bar, "visible", so the browser is not asked: the page is painted one colour above
 * everything, and that colour is counted in the phone's own screenshot.
 */
async function shareOnScreen(page) {
  const expected = await page.evaluate(() => {
    const el = document.createElement('div');
    el.id = 'phone-check-paint';
    el.popover = 'manual'; // top layer: above any open dialog
    el.style.cssText = 'position:fixed;inset:0;width:auto;height:auto;max-width:none;max-height:none;margin:0;border:0;padding:0;opacity:1;transform:none;animation:none;transition:none;background:#f0f';
    document.documentElement.append(el);
    el.showPopover();
    const vv = window.visualViewport;
    const scale = window.devicePixelRatio * (vv?.scale ?? 1);
    return (vv?.width ?? window.innerWidth) * (vv?.height ?? window.innerHeight) * scale * scale;
  });
  try {
    await page.waitForTimeout(700);
    const raw = execFileSync('adb', ['exec-out', 'screencap'], { maxBuffer: 64 * 1024 * 1024 });
    const start = raw.length - raw.readUInt32LE(0) * raw.readUInt32LE(4) * 4; // header, then RGBA
    let painted = 0;
    for (let i = start; i < raw.length; i += 4) if (raw[i] > 200 && raw[i + 1] < 70 && raw[i + 2] > 200) painted++;
    return painted / expected;
  } finally {
    await page.evaluate(() => document.getElementById('phone-check-paint')?.remove());
  }
}

/**
 * A new tab in front of the others. A tab made over CDP stays in the background on Android, and no CDP
 * call brings it forward (tried on Chrome 159); a link opened the way another app opens one does.
 */
async function openTab(ctx, origin) {
  const id = `phone-check=${Date.now()}`;
  adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-p', CHROME_PKG, '-d', `'${origin}/robots.txt?${id}'`);
  for (let i = 0; i < 30; i++) {
    const page = ctx.pages().find(x => x.url().includes(id));
    if (page) return page;
    await new Promise(r => setTimeout(r, 500));
  }
  return setup("the check tab did not open in the phone's Chrome (screen on and unlocked?)");
}

/** Only the first path segment is printed; the rest may be a code, a token or an id. */
const shownPath = p => {
  const seg = p.split('/').filter(Boolean);
  return seg.length === 0 ? '/' : `/${seg[0]}${seg.length > 1 ? '/…' : ''}`;
};

async function main() {
  const { target, expect, waitMs, out } = parseArgs(process.argv.slice(2));

  let devices;
  try {
    devices = adb('devices').split('\n').slice(1).filter(l => /\tdevice$/.test(l));
  } catch {
    setup('adb not found or not responding');
  }
  if (devices.length !== 1) setup(`need exactly one phone in state 'device', found ${devices.length} (adb devices)`);

  let u;
  try {
    u = new URL(target.startsWith('/') ? `http://localhost:${worktreePort(process.cwd())}${target}` : target);
  } catch (e) {
    setup(`not a path or URL: ${String(e.message || e)}`);
  }
  if (!/^https?:$/.test(u.protocol)) setup(`only http and https pages can be checked, not ${u.protocol}`);
  if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') {
    const port = u.port || (u.protocol === 'https:' ? '443' : '80');
    adb('reverse', `tcp:${port}`, `tcp:${port}`);
  }
  adb('forward', `tcp:${CDP_PORT}`, 'localabstract:chrome_devtools_remote');

  // A tab measured while Chrome is behind the launcher reports a meaningless viewport (seen: 319 px
  // on a 643 px screen), so Chrome must be in front. Bring it up only from the launcher; if some
  // other app is in front the founder is using the phone, so stop.
  const before = focused();
  if (!before.includes(CHROME_PKG)) {
    // The package part only: other apps have screens named ...LauncherActivity.
    if (!/ [\w.]*launcher[\w.]*\//i.test(before)) setup(`another app is in front on the phone (${before.trim()}); not taking it over`);
    adb('shell', 'am', 'start', '-n', `${CHROME_PKG}/com.google.android.apps.chrome.Main`);
    execFileSync('sleep', ['2']);
  }

  let browser;
  try {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
  } catch (e) {
    setup(`cannot reach the phone's Chrome over CDP (is Chrome open and the screen unlocked?): ${String(e).split('\n')[0]}`);
  }
  let page;
  try {
    const ctx = browser.contexts()[0];
    if (!ctx) setup("the phone's Chrome has no browser context yet; open Chrome once and retry");
    page = await openTab(ctx, u.origin);
    let res;
    try {
      res = await page.goto(u.href, { waitUntil: 'domcontentloaded', timeout: 90000 });
    } catch (e) {
      setup(`page did not load on the phone (screen on and unlocked?): ${String(e).split('\n')[0]}`);
    }
    if (res && res.status() >= 400) setup(`page answered HTTP ${res.status()}; not measuring an error page`);
    await page.waitForTimeout(waitMs);
    if (!focused().includes(CHROME_PKG)) setup('Chrome is not the app in front on the phone; the measurement would be from a hidden tab');

    const m = await page.evaluate(() => {
      const vv = window.visualViewport;
      const view = vv
        ? { top: vv.offsetTop, left: vv.offsetLeft, bottom: vv.offsetTop + vv.height, right: vv.offsetLeft + vv.width }
        : { top: 0, left: 0, bottom: window.innerHeight, right: window.innerWidth };
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;top:0;height:100vh;width:0;visibility:hidden';
      document.body.appendChild(probe);
      const vh100 = probe.getBoundingClientRect().height;
      probe.remove();
      const actions = [...document.querySelectorAll('[data-primary-action]')].map(el => {
        const r = el.getBoundingClientRect();
        return {
          action: el.getAttribute('data-primary-action'),
          top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right),
          rendered: r.width > 0 && r.height > 0,
          inside: r.top >= view.top - 1 && r.bottom <= view.bottom + 1 && r.left >= view.left - 1 && r.right <= view.right + 1,
        };
      }).filter(a => a.rendered);
      return {
        userAgent: navigator.userAgent,
        visualViewportHeight: vv ? Math.round(vv.height) : null,
        innerHeight: window.innerHeight,
        vh100: Math.round(vh100),
        scrollY: Math.round(window.scrollY),
        actions,
      };
    });
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 }));
    const share = await shareOnScreen(page); // last: the paint must not be in the measurement or the screenshot
    // A clear screen measures over 99%; a message bar over a bottom button already hides about 7%.
    if (!(share > 0.97)) setup(`only ${Math.round(share * 100)}% of the page is on the phone's screen, so the result does not count. Close whatever covers it (address bar, keyboard, another tab) and retry; screenshot: ${out}`);
    const missing = expect.filter(e => !m.actions.some(a => a.action === e));
    // Any marked action outside fails, expected or not: the in-app detector reports every one.
    const outside = m.actions.filter(a => !a.inside).map(a => a.action);
    const ok = missing.length === 0 && outside.length === 0;
    console.log(JSON.stringify({ path: shownPath(new URL(page.url()).pathname), expect, missing, outside, ...m, ok, screenshot: out }));
    process.exitCode = ok ? 0 : 1;
  } finally {
    // our own tab only; a failed close leaves a tab on the phone, so say so (does not change the verdict)
    if (page) await page.close().catch(e => console.error(`phone-check: warning: could not close the check tab: ${String(e).split('\n')[0]}`));
    await browser.close().catch(() => {}); // disconnects CDP; does not close the phone's Chrome
  }
}

main().catch(e => {
  console.error(`phone-check: ${e instanceof SetupError ? e.message : `unexpected error: ${String(e?.stack || e)}`}`);
  process.exitCode = 2;
});
