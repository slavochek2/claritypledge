/**
 * @file p1942-phone-route.spec.ts
 * @description P1942 Part 0: where a real call's sound goes on a REAL Android phone, and which microphone it records.
 * OPT-IN and manual: needs the test app's debug build (RouteProbe) signed out and open, a Bluetooth headset, a USB
 * microphone, and its page forwarded: adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>.
 *
 *   P1942_PHONE=<adb serial> P1942_WAY=call|music npx playwright test --project=chromium e2e/p1942-phone-route.spec.ts
 *
 * `call`: as the app is today. `music`: the microphone is opened without voice processing, then two ways to free the
 * headset from Android's calling system are tried, each followed by clearing the web view's own output request. The phone hosts the meeting; this computer joins with a stand-in microphone.
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { makeWalk, DESKTOP, type Walk } from './helpers/p1857-walk';
import { TEST_PASSWORD } from './helpers/test-user';
import { anonClient } from './helpers/test-chat';

const PHONE = process.env.P1942_PHONE ?? '';
const WAY = process.env.P1942_WAY ?? 'call';
const APP = 'https://app-test.claritypledge.com';
const PKG = 'com.claritypledge.app.test';
const adb = (...a: string[]) => execFileSync('adb', ['-s', PHONE, ...a], { encoding: 'utf8', timeout: 20_000 });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Asks the probe on the phone and prints what Android reports, with the devices music is really playing on. */
async function probe(label: string, ask: string[] = ['report'], settle = 1500) {
  adb('logcat', '-c');
  const [what, ...rest] = ask;
  adb('shell', 'am', 'broadcast', '--user', '0', '-n', `${PKG}/com.claritypledge.app.RouteProbe`, '--es', 'do', what!, ...rest);
  await pause(settle);
  const lines = adb('logcat', '-d', '-s', 'RouteProbe').split('\n').filter((l) => /REPORT|ASKED|REFUSED/.test(l)).map((l) => l.replace(/^.*RouteProbe: /, '').replace(/choices=.*\| rec/, 'rec'));
  const playing = [...new Set(adb('shell', 'dumpsys', 'audio').split('\n').filter((l) => l.includes('state:started')).map((l) => `${l.match(/deviceIds:\[[\d, ]*\]/)?.[0]} ${l.match(/usage=\w+/)?.[0]}`))];
  console.log(`[P1942 ${WAY}] ${label}\n  ${lines.join('\n  ')}\n  playing: ${playing.join('; ') || 'nothing'}`);
}

test('where the call sounds and what it records', async ({ browser }) => {
  test.skip(!PHONE, 'opt-in: P1942_PHONE');
  test.setTimeout(240_000);
  let walk: Walk | undefined;
  const wv = await chromium.connectOverCDP('http://127.0.0.1:9333');
  const phone = wv.contexts()[0]!.pages().find((p) => p.url().startsWith(APP))!;
  const tap = async (sel: string, ms = 40_000) => { await phone.waitForSelector(sel, { state: 'visible', timeout: ms }); await phone.evaluate((s) => (document.querySelector(s) as HTMLElement).click(), sel); };
  try {
    walk = await makeWalk('p1942', browser, { phone: 'Phone Example', mac: 'Mac Example' }, APP);
    const { data } = await anonClient().auth.signInWithPassword({ email: walk.people.phone!.email, password: TEST_PASSWORD });
    expect(data.session).toBeTruthy();
    const key = `sb-${new URL(process.env.VITE_SUPABASE_URL!).hostname.split('.')[0]}-auth-token`;
    await phone.evaluate(([k, s]) => localStorage.setItem(k!, s!), [key, JSON.stringify(data.session)]);
    await phone.goto(`${APP}/chats/c/${walk.conv}`);
    await phone.evaluate(async (music) => {
      await navigator.wakeLock.request('screen').catch(() => undefined);
      if (!music) return;
      const md = navigator.mediaDevices; const real = md.getUserMedia.bind(md);
      md.getUserMedia = (c) => real(c?.audio ? { ...c, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } } : c);
    }, WAY === 'music');
    await probe('before the call');
    await tap('[data-testid="chat-call-control"]');
    await phone.waitForSelector('[data-testid="call-screen"]', { timeout: 60_000 });
    const mac = await walk.open('mac', `/m/${walk.code}`, DESKTOP);
    await mac.getByRole('button', { name: 'Ask to join' }).click({ timeout: 60_000 });
    await phone.waitForSelector('[data-testid="meeting-waiting-popup"]', { timeout: 60_000 });
    await phone.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-testid="meeting-waiting-popup"] button')].find((b) => /Admit/.test(b.textContent ?? ''))!.click());
    await expect(mac.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
    await pause(5000);
    await probe('in the call, nothing chosen');
    if (WAY === 'music') {
      await probe('1. calling system told: earpiece', ['telecom', '--ei', 'route', '1'], 4500);
      await probe('1. then the web view\'s request cleared', ['clear'], 9500);
      await probe('2. call taken out of the calling system', ['leave'], 4500);
      await probe('2. then the web view\'s request cleared', ['clear'], 9500);
      await pause(20_000);
      await probe('2. 30 seconds later');
    } else {
      await probe('Android calling system asked for Bluetooth', ['telecom', '--ei', 'route', '2'], 9500);
      await probe('Android calling system asked for the speaker', ['telecom', '--ei', 'route', '8'], 9500);
    }
    // What the other side gets from the phone: the loudest sample over 4 seconds. Loudness only.
    const heard = await mac.evaluate(async () => {
      const streams = [...document.querySelectorAll('audio')].map((a) => a.srcObject).filter((s): s is MediaStream => s instanceof MediaStream && s.getAudioTracks().length > 0);
      const ctx = new AudioContext(); await ctx.resume(); const an = ctx.createAnalyser(); streams.forEach((s) => ctx.createMediaStreamSource(s).connect(an));
      const buf = new Float32Array(2048); let max = 0; const end = Date.now() + 4000;
      while (Date.now() < end) { an.getFloatTimeDomainData(buf); for (const v of buf) max = Math.max(max, Math.abs(v)); await new Promise((r) => setTimeout(r, 30)); }
      return { streams: streams.length, loudest: Number(max.toFixed(4)) };
    });
    console.log(`[P1942 ${WAY}] the other side receives: ${JSON.stringify(heard)}`);
  } catch (e) {
    await phone.screenshot({ path: `test-results/p1942-${WAY}-phone.png` }).catch(() => undefined);
    await walk?.failedShots();
    throw e;
  } finally {
    await phone.evaluate(() => { [...document.querySelectorAll<HTMLElement>('[data-testid="call-leave"]')][0]?.click(); }).catch(() => undefined);
    await pause(1500);
    await phone.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.endsWith('-auth-token')) localStorage.removeItem(k); location.href = '/feed'; }).catch(() => undefined);
    await walk?.cleanup();
  }
});
