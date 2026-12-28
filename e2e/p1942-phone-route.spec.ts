/**
 * @file p1942-phone-route.spec.ts
 * @description P1942 Part 0: where a real call's sound goes on a REAL Android phone, and which microphone it records.
 * OPT-IN and manual: needs the test app's debug build (RouteProbe) signed out, the phone unlocked, a Bluetooth headset and
 * a USB microphone.
 *
 *   P1942_PHONE=<adb serial> P1942_WAY=call|music npx playwright test --project=chromium e2e/p1942-phone-route.spec.ts
 *
 * `call`: as the app is today. `music`: the microphone is opened without voice processing, then two ways to free the
 * headset from Android's calling system are tried, each followed by clearing the web view's own output request.
 * `menu`: the finished feature. P1942_DIST=<built page> is served to the phone from this computer (nothing is deployed) and
 * every choice is made in More, Devices. The phone hosts the meeting; this computer joins with a stand-in microphone.
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, chromium, type Browser } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { makeWalk, DESKTOP, type Walk } from './helpers/p1857-walk';
import { loudest, tapCheck, whereHeard } from './helpers/p1942-tap-check';
import { TEST_PASSWORD } from './helpers/test-user';
import { anonClient } from './helpers/test-chat';

const PHONE = process.env.P1942_PHONE ?? '';
/** Seconds the headset with the other microphone is watched at the end, read every 15. */
const HOLD_S = Number(process.env.P1942_HOLD ?? 0);
const WAY = process.env.P1942_WAY ?? 'call';
const DIST = process.env.P1942_DIST ?? '';
/** The microphone picked beside the headset: `usb`, or `phone` when the cable is in the port. */
const OWN_MIC = process.env.P1942_OWN_MIC ?? 'usb';
const APP = 'https://app-test.claritypledge.com';
const PKG = 'com.claritypledge.app.test';
const adb = (...a: string[]) => execFileSync('adb', ['-s', PHONE, ...a], { encoding: 'utf8', timeout: 20_000 });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The app's own lines about the split, kept here because each probe empties the phone's log. */
const appLines: string[] = [];
const keepAppLines = () => appLines.push(...adb('logcat', '-d', '-v', 'time', '-s', 'P1738').split('\n').filter((l) => /split sound|sound: refused/.test(l)));

/** Asks the probe on the phone and prints what Android reports, with the devices music is really playing on. */
async function probe(label: string, ask: string[] = ['report'], settle = 1500) {
  keepAppLines();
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
  test.setTimeout((process.env.P1942_TAP || process.env.P1942_LOSE_HEADSET ? 900_000 : 240_000) + HOLD_S * 1000);
  let walk: Walk | undefined;
  let speaker: Browser | undefined;
  // Opened here, not before the run: a run can wait minutes for the TEST server, and a Wi-Fi link drops forwards.
  adb('shell', 'monkey', '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1');
  await pause(4000);
  adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${adb('shell', 'pidof', PKG).trim()}`);
  const wv = await chromium.connectOverCDP('http://127.0.0.1:9333');
  const phone = wv.contexts()[0]!.pages().find((p) => p.url().startsWith(APP))!;
  const tap = async (sel: string, ms = 40_000) => { await phone.waitForSelector(sel, { state: 'visible', timeout: ms }); await phone.evaluate((s) => (document.querySelector(s) as HTMLElement).click(), sel); };
  /** Picks in the call's own Devices list, and prints what the list then shows checked. */
  const pick = async (kind: 'mic' | 'speaker', id: string) => {
    const t0 = Date.now();
    await tap(`[data-testid="device-option-${kind}"][data-device-id="${id}"]`);
    await phone.waitForFunction(() => document.querySelector('[data-testid="device-menu-body"]')?.getAttribute('aria-busy') !== 'true', undefined, { timeout: 20_000 });
    const shown = await phone.evaluate(() => ({ checked: [...document.querySelectorAll('[data-testid="device-menu-body"] [role="radio"][aria-checked="true"]')].map((e) => e.textContent), error: !!document.querySelector('[data-testid="device-menu-failed"]') }));
    if (process.env.P1942_REPEAT) console.log(`[P1942 menu] picked ${kind} ${id} in ${Date.now() - t0} ms: ${JSON.stringify(shown)}${shown.error ? `\n${adb('logcat', '-d', '-v', 'time', '-s', 'P1738').split('\n').slice(-60).join('\n')}` : ''}`);
    else await probe(`picked ${kind} ${id} in ${Date.now() - t0} ms: ${JSON.stringify(shown)}`);
    return shown;
  };
  try {
    if (WAY === 'menu') {
      expect(existsSync(join(DIST, 'index.html')), 'P1942_DIST').toBe(true);
      // The app's service worker would answer with the page it kept, past the route below.
      const cdp = await phone.context().newCDPSession(phone);
      await cdp.send('Network.enable');
      await cdp.send('Network.setBypassServiceWorker', { bypass: true });
      await phone.route(`${APP}/**`, async (route) => {
        const { pathname } = new URL(route.request().url());
        const file = join(DIST, pathname);
        if (pathname === '/sw.js' || pathname === '/registerSW.js') return route.abort();
        if (pathname !== '/' && existsSync(file) && statSync(file).isFile()) return route.fulfill({ path: file });
        if (route.request().resourceType() !== 'document') return route.continue();
        const live = await route.fetch();
        return route.fulfill({ response: live, path: join(DIST, 'index.html') });
      });
    }
    // P1942_VOICE=<wav>: the other person speaks it. The browser's own stand-in is a faint tick nobody can place by ear.
    if (process.env.P1942_VOICE) speaker = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${process.env.P1942_VOICE}`] });
    walk = await makeWalk('p1942', speaker ?? browser, { phone: 'Phone Example', mac: 'Mac Example' }, APP);
    const { data } = await anonClient().auth.signInWithPassword({ email: walk.people.phone!.email, password: TEST_PASSWORD });
    expect(data.session).toBeTruthy();
    const key = `sb-${new URL(process.env.VITE_SUPABASE_URL!).hostname.split('.')[0]}-auth-token`;
    await phone.evaluate(([k, s]) => localStorage.setItem(k!, s!), [key, JSON.stringify(data.session)]);
    await phone.goto(`${APP}/chats/c/${walk.conv}`);
    if (WAY === 'menu') expect(await phone.evaluate(() => /proof build [A-Z]/.exec(document.documentElement.outerHTML)?.[0]), 'the page from P1942_DIST').toBe('proof build M');
    await phone.evaluate(async (music) => {
      await navigator.wakeLock.request('screen').catch(() => undefined);
      if (!music) return;
      const md = navigator.mediaDevices; const real = md.getUserMedia.bind(md);
      md.getUserMedia = (c) => real(c?.audio ? { ...c, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } } : c);
    }, WAY === 'music');
    // Every connection the page makes, so a lost-headset round can read what the phone itself sends.
    await phone.evaluate(() => {
      const w = window as unknown as { p1942pcs: RTCPeerConnection[]; RTCPeerConnection: typeof RTCPeerConnection };
      w.p1942pcs = [];
      w.RTCPeerConnection = new Proxy(w.RTCPeerConnection, { construct(T, a) { const pc = Reflect.construct(T, a) as RTCPeerConnection; w.p1942pcs.push(pc); return pc; } });
    });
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
    if (WAY === 'menu') {
      await tap('[data-testid="call-more"]');
      await tap('[data-testid="more-devices"]');
      await phone.waitForSelector('[data-testid="device-option-speaker"]', { timeout: 15_000 });
      console.log(`[P1942 menu] list: ${JSON.stringify(await phone.evaluate(() => [...document.querySelectorAll('[data-testid="device-menu-body"] [role="radio"]')].map((e) => `${e.getAttribute('data-testid')}:${e.textContent}`)))}`);
      await phone.screenshot({ path: 'test-results/p1942-menu-start.png' });
      if (process.env.P1942_TAP === 'othercall') {
        // A person answers another app's call during the split and hangs up; P1738's log lines say when Clarity was held.
        await pick('mic', OWN_MIC);
        console.log('[P1942 menu] READY for the other call');
        const read = () => phone.evaluate(() => ({ soundOff: [...document.querySelectorAll('audio')].map((a) => a.muted) }));
        for (let t = 5; t <= 600; t += 5) {
          await pause(5000);
          await probe(`${t} s ${JSON.stringify(await read())} received ${await loudest(mac, 1500)}`, ['report'], 300);
          keepAppLines();
          if (appLines.some((l) => l.includes('ended, resume'))) { await pause(6000); await probe('after the other call'); break; }
        }
        return;
      }
      if (process.env.P1942_TAP === 'headset') {
        // The ordinary headset call, untouched, then after each way back to it. What the sound hardware does is printed too.
        const hardware = () => console.log(`  hardware: ${adb('shell', 'dumpsys', 'media.audio_flinger').split('\n').reduce<string[]>((a, l, i, all) => (/Standby: no/.test(l) ? [...a, (all.slice(i, i + 25).find((x) => x.includes('Output devices:')) ?? '').trim()] : a), []).join('; ')}\n  ${adb('shell', 'dumpsys', 'audio').split('\n').filter((l) => /mScoAudioState|mBluetoothScoOn|SCO state/i.test(l)).slice(0, 3).map((l) => l.trim()).join(' | ')}`);
        const ask = async (nth: string, said: string) => { await pause(1500); await probe(said); hardware(); await whereHeard(phone, nth, said); };
        if (process.env.P1942_FROM_SPEAKER) {
          for (const nth of ['1 of 3', '2 of 3', '3 of 3']) {
            await pick('speaker', 'speaker');
            await pick('mic', 'headset');
            await ask(nth, 'the headset, ordinary call, its microphone picked while on the phone speaker');
          }
          return;
        }
        await ask('1 of 3', 'the headset, ordinary call, nothing chosen yet');
        await pick('speaker', 'speaker');
        await pick('speaker', 'headset');
        await ask('2 of 3', 'the headset, ordinary call, after the phone speaker');
        await pick('mic', OWN_MIC);
        await pick('mic', 'headset');
        await ask('3 of 3', 'the headset, ordinary call, after the split');
        return;
      }
      if (process.env.P1942_LOSE_HEADSET) expect(await pick('mic', OWN_MIC), 'a headset to lose').toEqual({ checked: [expect.anything(), expect.not.stringMatching(/Earpiece|Phone speaker/)], error: false });
      else if (process.env.P1942_SAY) {
        // The Mac speaks aloud beside the phone: does the other side get it through the microphone in use?
        const compare = async (where: string) => {
          const quiet = await loudest(mac, 4000);
          const voice = spawn('say', ['-r', '170', 'One two three four five, this is a test of the microphone, six seven eight nine ten.']);
          await pause(500);
          const spoken = await loudest(mac, 4000);
          voice.kill();
          await probe(`${where}: quiet ${quiet}, the Mac speaking ${spoken}`);
          return spoken / Math.max(quiet, 0.0001);
        };
        await pick('mic', OWN_MIC);
        const gains = [await compare('split')];
        await pick('speaker', 'speaker');
        gains.push(await compare('phone speaker'));
        await pick('speaker', 'headset');
        adb('shell', 'svc', 'bluetooth', 'disable');
        try { await pause(9000); gains.push(await compare('headset lost')); } finally { adb('shell', 'svc', 'bluetooth', 'enable'); }
        console.log(`[P1942 say] speaking against quiet: ${gains.map((g) => g.toFixed(1)).join(', ')}`);
        for (const g of gains) expect(g).toBeGreaterThan(3);
        return;
      }
      if (process.env.P1942_TAP) {
        await pick('mic', OWN_MIC);
        await whereHeard(phone, '1 of 3', 'the headset, split');
        await probe('sound 1');
        await pick('speaker', 'speaker');
        await whereHeard(phone, '2 of 3', 'the phone speaker');
        await pick('mic', 'headset');
        await whereHeard(phone, '3 of 3', 'the headset, ordinary call');
        if (process.env.P1942_TAP === 'listen') return;
        await pick('mic', OWN_MIC);
        await tapCheck(phone, mac);
        await probe('after the tap check');
        return;
      }
      for (let i = 0; i < Number(process.env.P1942_REPEAT ?? 0); i++) { await pick('mic', OWN_MIC); await pick('speaker', 'speaker'); await pick('speaker', 'headset'); }
      if (process.env.P1942_REPEAT) return;
      if (!process.env.P1942_LOSE_HEADSET) {
        await pick('speaker', 'speaker');
        await pick('speaker', 'headset');
        await pick('mic', OWN_MIC);
        await phone.screenshot({ path: 'test-results/p1942-menu-split.png' });
        await pause(30_000);
        await probe('split, 30 seconds later');
        await pick('speaker', 'speaker');
        await pick('speaker', 'headset');
        await pick('mic', 'headset');
        const split = await pick('mic', OWN_MIC);
        // Android records the plugged-in microphone, so the phone's own is refused and nothing moves.
        if (OWN_MIC === 'usb') expect(await pick('mic', 'phone')).toEqual({ checked: split.checked, error: true });
      }
    } else if (WAY === 'music') {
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
    for (let t = 15; t <= HOLD_S; t += 15) { await pause(15_000); await probe(`held ${t} s`, ['report'], 700); }
    if (process.env.P1942_LOSE_HEADSET) {
      // Each microphone opening and each request to the app, with its time, and what the app reports once a second.
      await phone.evaluate(() => {
        const w = window as unknown as { p1942: string[]; Capacitor: { Plugins: { StoreShell?: { getCallSound: () => Promise<{ split?: boolean; output?: string; mic?: string }> } } } };
        const t0 = Date.now(); w.p1942 = [];
        const say = (s: string) => w.p1942.push(`${((Date.now() - t0) / 1000).toFixed(1)} ${s}`);
        const md = navigator.mediaDevices; const gum = md.getUserMedia.bind(md); let n = 0;
        md.getUserMedia = async (c) => {
          const k = ++n; say(`open ${k} ${JSON.stringify(c?.audio)}`);
          try { const r = await gum(c); say(`open ${k} ok`); return r; } catch (e) { say(`open ${k} ${String(e)}`); throw e; }
        };
        let last = ''; let lastApp = '';
        const timer = setInterval(() => {
          const list = [...document.querySelectorAll('[data-testid="device-menu-body"] [role="radio"]')].map((e) => `${e.getAttribute('aria-checked') === 'true' ? '*' : ''}${e.textContent}`).join(', ');
          if (list !== last) say(`list ${last = list}`);
          void w.Capacitor.Plugins.StoreShell?.getCallSound().then((a) => { const x = `split ${a.split} output ${a.output} mic ${a.mic}`; if (x !== lastApp) say(`app ${lastApp = x}`); });
          if (Date.now() - t0 > 600_000) clearInterval(timer);
        }, 200);
      });
      const steps = () => phone.evaluate(() => (window as unknown as { p1942: string[] }).p1942.splice(0).join('\n    '));
      const lost: number[] = [];
      for (let round = 1; round <= Number(process.env.P1942_LOSE_HEADSET); round++) {
        await pick('mic', OWN_MIC);
        await pick('speaker', 'speaker');
        await pick('speaker', 'headset');
        adb('shell', 'svc', 'bluetooth', 'disable');
        try {
          await pause(12_000);
          await probe(`round ${round}, headset lost`, ['report'], 300);
          // The Mac speaks beside the phone: a quiet room can come out of the phone's noise removal as exactly 0.
          const sent = () => phone.evaluate(async () => {
            const out: string[] = [];
            for (const pc of (window as unknown as { p1942pcs: RTCPeerConnection[] }).p1942pcs) for (const x of pc.getSenders()) {
              if (x.track?.kind !== 'audio') continue;
              const t = x.track; const all = [...(await x.getStats()).values()] as Record<string, unknown>[];
              const src = all.find((e) => e.type === 'media-source'); const rtp = all.find((e) => e.type === 'outbound-rtp');
              out.push(`${pc.connectionState} track ${t.readyState}${t.muted ? ' muted' : ''}${t.enabled ? '' : ' off'} "${t.label}" level ${src?.audioLevel} energy ${src?.totalAudioEnergy} of ${src?.totalSamplesDuration} s, bytes ${rtp?.bytesSent}`);
            }
            return out.join(' | ');
          });
          const before = await sent();
          const voice = spawn('say', ['-r', '170', 'One two three four five, this is a test of the microphone, six seven eight nine ten.']);
          await pause(500);
          const [sound, during] = await Promise.all([loudest(mac, 3500), pause(1500).then(sent)]);
          voice.kill();
          console.log(`[P1942 lost] round ${round}: the other side receives ${sound}\n    before ${before}\n    during ${during}\n    after  ${await sent()}`);
          lost.push(sound < 0.01 ? 1 : await phone.evaluate(async () => {
            const a = await (window as unknown as { Capacitor: { Plugins: { StoreShell: { getCallSound: () => Promise<{ split?: boolean; mic?: string }> } } } }).Capacitor.Plugins.StoreShell.getCallSound();
            return a.split === false && typeof a.mic === 'string' ? 0 : 1;
          }));
        } finally {
          adb('shell', 'svc', 'bluetooth', 'enable');
        }
        await phone.waitForSelector('[data-testid="device-option-speaker"][data-device-id="headset"]', { timeout: 60_000 }).catch(() => undefined);
        await pause(3000);
        console.log(`[P1942 lost] round ${round} ${lost.at(-1) ? 'NOTHING RECORDS' : 'ok'}\n    ${await steps()}`);
        if (!(await phone.$('[data-testid="device-option-speaker"][data-device-id="headset"]'))) { console.log('[P1942 lost] the headset did not come back'); break; }
      }
      expect(lost.length, 'a round ran').toBeGreaterThan(0);
      expect(lost.filter(Boolean), 'the call records again after every lost headset').toEqual([]);
      return;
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
    keepAppLines();
    if (WAY === 'menu') expect(appLines.filter((l) => l.includes('another call')), 'nothing here is another app\'s call').toEqual([]);
  } catch (e) {
    await phone.screenshot({ path: `test-results/p1942-${WAY}-phone.png` }).catch(() => undefined);
    await walk?.failedShots();
    throw e;
  } finally {
    keepAppLines();
    console.log(`[P1942 ${WAY}] the app said: ${[...new Set(appLines)].join('\n  ') || 'nothing'}`);
    await phone.evaluate(() => { [...document.querySelectorAll<HTMLElement>('[data-testid="chat-call-leave"]')][0]?.click(); }).catch(() => undefined);
    await pause(3000);
    await probe('after the call').catch(() => undefined);
    await phone.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => undefined);
    await phone.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.endsWith('-auth-token')) localStorage.removeItem(k); location.href = '/feed'; }).catch(() => undefined);
    await walk?.cleanup();
    await speaker?.close();
  }
});
