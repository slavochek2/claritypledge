/**
 * @file p1942-devices-list.spec.ts
 * @description P1942: the Devices list of a call inside the Android app, on TEST, at four sizes. The app is a stand-in that
 * answers as CallSound.java does; the real one is walked by p1942-phone-route.spec.ts on a phone. The pictures are for a
 * separate reviewer and go to test-results/p1942-list-walk (git-ignored).
 *
 * Run: npx playwright test --project=chromium e2e/p1942-devices-list.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, type Page } from '@playwright/test';
import { DESKTOP, FAKE, NARROW, PHONE, STEP, fits, makeWalk, oneFilled, size, type Walk } from './helpers/p1857-walk';

test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: STEP, launchOptions: { args: FAKE } });

/** `withSound: false` is an app from before this feature. */
function standInApp(withSound: boolean) {
  const outputs = [{ id: 'headset', name: 'PD-BT533N' }, { id: 'speaker', name: '' }, { id: 'earpiece', name: '' }];
  const mics = [{ id: 'headset', name: 'PD-BT533N' }, { id: 'usb', name: 'Wireless microphone with a very long product name' }, { id: 'phone', name: '' }];
  let state = { available: true, split: false, output: 'headset', mic: 'headset' as string | null, outputs, mics };
  const sound = {
    getCallSound: async () => {
      const recording = (window as unknown as { micOpen?: () => boolean }).micOpen?.() ?? true;
      return { ...state, mic: recording ? state.mic : null };
    },
    setCallSound: async (p: { output: string; split: boolean; mic?: string }) => {
      if (p.mic === 'phone') return { ...state, ok: false }; // Android records the plugged-in microphone
      state = { ...state, output: p.output, split: p.split, mic: p.split ? 'usb' : p.output === 'headset' ? 'headset' : 'phone' };
      return { ...state, ok: true };
    },
  };
  const known: Record<string, unknown> = { getInfo: async () => ({ version: '9.9.9' }), addListener: async () => ({ remove: async () => undefined }), ...(withSound ? sound : {}) };
  const plugin = new Proxy(known, { get: (t, k) => (k in t ? t[k as string] : ['getCallSound', 'setCallSound', 'then'].includes(String(k)) ? undefined : async () => ({})) });
  delete (HTMLMediaElement.prototype as { setSinkId?: unknown }).setSinkId; // Android's web view has none
  Object.assign(window, { Capacitor: { isNativePlatform: () => true, Plugins: { StoreShell: plugin } } });
  // Which microphone tracks are open: the page waits for the app to say nothing records.
  const open = new Set<MediaStreamTrack>();
  const stop = MediaStreamTrack.prototype.stop;
  const clone = MediaStreamTrack.prototype.clone;
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  MediaStreamTrack.prototype.stop = function () { open.delete(this); return stop.call(this); };
  MediaStreamTrack.prototype.clone = function () { const c = clone.call(this); if (open.has(this)) open.add(c); return c; };
  navigator.mediaDevices.getUserMedia = async (c) => { const s = await real(c); s.getAudioTracks().forEach((t) => open.add(t)); return s; };
  (window as unknown as { micOpen: () => boolean }).micOpen = () => open.size > 0;
}

const names = (p: Page, kind: 'mic' | 'speaker') => p.getByTestId(`device-option-${kind}`).allInnerTexts();
const checked = (p: Page) => p.locator('[data-testid="device-menu-body"] [role="radiogroup"]:not([aria-label="Camera"]) [aria-checked="true"]').allInnerTexts();
const pick = async (p: Page, kind: 'mic' | 'speaker', id: string) => {
  await p.locator(`[data-testid="device-option-${kind}"][data-device-id="${id}"]`).click();
  await expect(p.getByTestId('device-menu-body')).not.toHaveAttribute('aria-busy', 'true', { timeout: STEP });
};

async function openDevices(walk: Walk, who: string, withSound: boolean): Promise<Page> {
  const p = await walk.open(who, `/chats/c/${walk.conv}`, PHONE, { first: (page) => page.addInitScript(standInApp, withSound) });
  await p.getByTestId('chat-call-control').click({ timeout: 60_000 });
  await expect(p.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
  await p.getByTestId('call-more').click();
  await p.getByTestId('more-devices').click();
  await expect(p.getByTestId('device-menu-body')).toBeVisible();
  return p;
}

test('the app\'s microphones and speakers, each picked separately; an older app shows no Speaker list', async ({ browser }) => {
  test.setTimeout(240_000);
  const walk = await makeWalk('p1942-list', browser, { ann: 'Ann Example' });
  try {
    const p = await openDevices(walk, 'ann', true);
    await expect.poll(() => names(p, 'speaker')).toEqual(['PD-BT533N', 'Phone speaker', 'Earpiece']);
    expect(await names(p, 'mic')).toEqual(['PD-BT533N', 'Wireless microphone with a very long product name', 'Phone microphone']);
    await walk.shot(p, 'phone-375-start');
    await pick(p, 'mic', 'usb');
    expect(await checked(p)).toEqual(['Wireless microphone with a very long product name', 'PD-BT533N']);
    await expect(p.getByTestId('device-menu-failed')).toHaveCount(0);
    for (const [name, s] of [['phone-375', PHONE], ['narrow-320', NARROW], ['tall-390', { width: 390, height: 844 }], ['desktop-1280', DESKTOP]] as const) {
      await size(p, s);
      await fits(p, name);
      await oneFilled(p, name);
      if (await p.getByTestId('device-menu-body').count()) await walk.shot(p, `${name}-split`);
    }
    await size(p, NARROW);
    if (await p.getByTestId('device-menu-body').count()) {
      await pick(p, 'mic', 'phone');
      await expect(p.getByTestId('device-menu-failed')).toBeVisible();
      expect(await checked(p)).toEqual(['Wireless microphone with a very long product name', 'PD-BT533N']);
      await expect(p.getByTestId('device-menu-failed')).toBeInViewport();
      await walk.shot(p, 'narrow-320-refused');
      await pick(p, 'speaker', 'speaker');
      expect(await checked(p)).toEqual(['Phone microphone', 'Phone speaker']);
    }
    await p.context().close();
    const old = await openDevices(walk, 'ann', false);
    await expect(old.getByTestId('device-option-mic').first()).toBeVisible();
    await expect(old.getByTestId('device-menu-failed')).toHaveCount(0);
    expect(await names(old, 'mic')).not.toContain('Phone microphone');
    await expect(old.getByRole('radiogroup', { name: 'Speaker' })).toHaveCount(0);
    await walk.shot(old, 'older-app-375');
    expect(walk.crashes).toEqual([]);
  } catch (e) {
    await walk.failedShots();
    throw e;
  } finally {
    await walk.cleanup();
  }
});
