#!/usr/bin/env node
/**
 * P1830 Part 3: real-phone check for screens with a bottom-anchored primary action.
 *
 * DevTools emulation does not model browser toolbars (Galaxy S22 Ultra: visible 643 px vs
 * 699 px for 100vh on the real phone; emulation reports 643 vs 643), so an emulated screenshot
 * is not a phone check. This script measures on the connected Android phone's real Chrome.
 *
 * Usage:
 *   node scripts/phone-check-android.mjs <path-or-url> [--out <png>] [--wait-ms <n>]
 *     <path-or-url>  '/live' (resolved against this worktree's dev server) or a full URL
 *
 * Does, in order (the phone is the founder's: read-only adb calls plus the two port mappings):
 *   1. adb devices — exactly one phone, state 'device'
 *   2. adb reverse tcp:<port> tcp:<port> (only for a localhost target), adb forward tcp:9333 to Chrome
 *   3. opens a NEW tab (never reuses or closes the founder's tabs), loads the page, waits
 *   4. reads visualViewport.height, innerHeight and every [data-primary-action] rect
 *   5. screencap to --out
 * Prints one JSON line; exits 0 = every marked action is inside the visible area,
 * 1 = at least one is outside (or none is marked), 2 = setup problem (no phone, no Chrome, etc.).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { worktreePort } from './lib/worktree-port.mjs';

const CDP_PORT = 9333;

function fail(code, msg) {
  console.error(`phone-check: ${msg}`);
  process.exit(code);
}

const args = process.argv.slice(2);
const target = args.find(a => !a.startsWith('--'));
const outIdx = args.indexOf('--out');
const waitIdx = args.indexOf('--wait-ms');
const out = outIdx >= 0 ? args[outIdx + 1] : path.join(process.cwd(), 'tmp', `phone-check-${Date.now()}.png`);
const waitMs = waitIdx >= 0 ? Number(args[waitIdx + 1]) : 3000;
if (!target) fail(2, 'usage: node scripts/phone-check-android.mjs <path-or-url> [--out <png>] [--wait-ms <n>]');

const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8' }).trim();

let devices;
try {
  devices = adb('devices').split('\n').slice(1).filter(l => /\tdevice$/.test(l));
} catch {
  fail(2, 'adb not found or not responding');
}
if (devices.length !== 1) fail(2, `need exactly one phone in state 'device', found ${devices.length} (adb devices)`);

let url = target;
if (target.startsWith('/')) {
  const port = worktreePort(process.cwd());
  url = `http://localhost:${port}${target}`;
}
const u = new URL(url);
if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') {
  adb('reverse', `tcp:${u.port}`, `tcp:${u.port}`);
}
adb('forward', `tcp:${CDP_PORT}`, 'localabstract:chrome_devtools_remote');

const CHROME_PKG = 'com.android.chrome';
const focused = () => {
  const line = adb('shell', 'dumpsys', 'window').split('\n').find(l => l.includes('mCurrentFocus')) || '';
  return line;
};
// A tab measured while Chrome is behind the launcher reports a garbage viewport (seen: 319 px
// on a 643 px screen), so Chrome must be the app in front. Bring it up only from the launcher;
// if some other app is in front the founder is using the phone, so stop.
const before = focused();
if (!before.includes(CHROME_PKG)) {
  if (!/launcher/i.test(before)) fail(2, `another app is in front on the phone (${before.trim()}); not taking it over`);
  adb('shell', 'am', 'start', '-n', `${CHROME_PKG}/com.google.android.apps.chrome.Main`);
  execFileSync('sleep', ['2']);
}

let browser;
try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
} catch (e) {
  fail(2, `cannot reach the phone's Chrome over CDP (is Chrome open and the screen unlocked?): ${String(e).split('\n')[0]}`);
}
const context = browser.contexts()[0];
const page = await context.newPage();
try {
  // A background tab can stall its load (seen with the launcher in front), so front first.
  await page.bringToFront();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 });
  } catch (e) {
    fail(2, `page did not load on the phone (screen on, unlocked, Chrome allowed to come to front?): ${String(e).split('\n')[0]}`);
  }
  await page.waitForTimeout(waitMs);
  if (!focused().includes(CHROME_PKG)) fail(2, 'Chrome is not the app in front on the phone; the measurement would be from a hidden tab');
  if (!(await page.evaluate(() => document.visibilityState === 'visible'))) fail(2, 'the check tab is not the visible tab in Chrome');
  const m = await page.evaluate(() => {
    const vv = window.visualViewport;
    const vh100 = (() => {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;top:0;height:100vh;width:0;visibility:hidden';
      document.body.appendChild(probe);
      const h = probe.getBoundingClientRect().height;
      probe.remove();
      return h;
    })();
    const actions = [...document.querySelectorAll('[data-primary-action]')].map(el => {
      const r = el.getBoundingClientRect();
      const bottomEdge = vv ? vv.offsetTop + vv.height : window.innerHeight;
      return {
        action: el.getAttribute('data-primary-action'),
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        rendered: r.width > 0 || r.height > 0,
        inside: r.top >= -1 && r.bottom <= bottomEdge + 1,
      };
    }).filter(a => a.rendered);
    return {
      userAgent: navigator.userAgent,
      visualViewportHeight: vv ? Math.round(vv.height) : null,
      innerHeight: window.innerHeight,
      vh100: Math.round(vh100),
      actions,
    };
  });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 }));
  // Only the path pattern is printed, never a query string or a code in the path.
  const shownPath = new URL(page.url()).pathname.replace(/^(\/(?:live|transcribe|connect|m)\/)[^/]+/i, '$1[code]');
  const ok = m.actions.length > 0 && m.actions.every(a => a.inside);
  console.log(JSON.stringify({ path: shownPath, ...m, ok, screenshot: out }));
  process.exitCode = ok ? 0 : 1;
  if (m.actions.length === 0) console.error('phone-check: no [data-primary-action] rendered on this screen');
} finally {
  await page.close().catch(() => {});
  await browser.close().catch(() => {}); // disconnects CDP; does not close the phone's Chrome
}
