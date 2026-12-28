/**
 * P1942: in a call in the Android app, Devices lists the app's outputs and microphones with the ones in use checked, and a
 * pick moves the call. The app is a fake that answers as CallSound.java does; getUserMedia is a stub.
 */
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ shell: null as Record<string, unknown> | null, emit: null as ((d: unknown) => void) | null }));
vi.mock('@/lib/store-app-calls', async (orig) => ({
  ...(await orig<typeof import('@/lib/store-app-calls')>()),
  shell: () => h.shell,
  listen: (_e: string, fn: (d: unknown) => void) => { h.emit = fn; return () => { h.emit = null; }; },
}));

import { DeviceLists } from '@/app/components/calls/DeviceMenu';
import { onMicSwitch, resetMicOwnerForTests } from '@/lib/audio/mic-owner';
import { micIsRaw, preferredDevice, rememberDevice } from '@/lib/calls/call-devices';
import { callSound, pickCallSound, planPick, watchCallSound, type CallSound } from '@/lib/store-app-call-sound';

const OUTPUTS = [{ id: 'headset', name: 'PD-BT533N' }, { id: 'speaker', name: '' }, { id: 'earpiece', name: '' }];
const MICS = [{ id: 'headset', name: 'PD-BT533N' }, { id: 'usb', name: 'Wireless microphone' }];
const START = { available: true, split: false, output: 'headset', mic: 'headset', outputs: OUTPUTS, mics: MICS };

let state: Record<string, unknown>;
let setCallSound: ReturnType<typeof vi.fn>;
let watching = false; // from here on nothing records when the app is asked: the old microphone was let go
let gum: ReturnType<typeof vi.fn>;
let stop: () => void;
const silenceEnds = vi.fn(async () => undefined);
const flush = () => act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); });
const checked = () => screen.getAllByRole('radio').filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.textContent);

beforeEach(async () => {
  localStorage.clear();
  resetMicOwnerForTests();
  vi.stubGlobal('AudioContext', undefined);
  state = { ...START };
  setCallSound = vi.fn(async ({ output, split }: { output: string; split: boolean }) => {
    state = { ...state, output, split, mic: output === 'headset' && !split ? 'headset' : 'usb' };
    return { ...state, ok: true };
  });
  h.shell = { getCallSound: vi.fn(async () => (watching ? { ...state, mic: null } : state)), setCallSound };
  watching = false;
  const track = () => ({ kind: 'audio', readyState: 'live', enabled: true, stop: vi.fn(), clone: () => track() });
  vi.stubGlobal('MediaStream', class { constructor(private t: unknown[] = []) {} getTracks() { return this.t; } getAudioTracks() { return this.t; } });
  vi.stubGlobal('MediaStreamTrackGenerator', class {
    kind = 'audio'; readyState = 'live'; enabled = true; stop = vi.fn();
    writable = { getWriter: () => ({ close: silenceEnds }) };
    clone() { return track(); }
  });
  silenceEnds.mockClear();
  gum = vi.fn(async () => new MediaStream([track() as unknown as MediaStreamTrack]));
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: gum,
    enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'w1', label: 'Headset earpiece' }, { kind: 'audioinput', deviceId: 'w2', label: 'Speakerphone' }],
  } });
  stop = watchCallSound();
  await flush();
  watching = true;
});
afterEach(() => { cleanup(); stop(); h.shell = null; vi.unstubAllGlobals(); });

/** A track that lists itself and every copy of it in `all`. */
function newTrack(all: { stop: ReturnType<typeof vi.fn> }[]) {
  const t = { kind: 'audio', readyState: 'live', enabled: true, stop: vi.fn(() => { t.readyState = 'ended'; }), clone: () => newTrack(all) };
  all.push(t);
  return t;
}
const inCall = { pick: vi.fn(async () => true), pickSound: pickCallSound };

describe('P1942 the lists', () => {
  it('show the app\'s devices with the ones in use checked, not the browser\'s', async () => {
    render(<DeviceLists sections={['mic']} actions={inCall} />);
    await flush();
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['PD-BT533N', 'Wireless microphone', 'PD-BT533N', 'Phone speaker', 'Earpiece']);
    expect(checked()).toEqual(['PD-BT533N', 'PD-BT533N']);
  });

  it('an output Android does not name shows no check mark', async () => {
    render(<DeviceLists sections={['mic']} actions={inCall} />);
    await flush();
    act(() => h.emit?.({ ...START, output: null }));
    expect(checked()).toEqual(['PD-BT533N']);
  });

  it('outside a call (lobby, ringing) and in an older app the menu is the browser\'s, with no Speaker list', async () => {
    const { unmount } = render(<DeviceLists sections={['mic']} actions={{ pick: vi.fn(async () => true) }} />);
    await flush();
    expect(screen.queryByText('Speaker')).toBeNull();
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['Headset earpiece', 'Speakerphone']);
    unmount();
    stop();
    h.shell = {};
    stop = watchCallSound();
    await flush();
    render(<DeviceLists sections={['mic']} actions={inCall} />);
    await flush();
    expect(screen.queryByText('Speaker')).toBeNull();
  });
});

describe('P1942 a pick', () => {
  it('another microphone with the headset: opened without voice processing first, then the split is asked for', async () => {
    render(<DeviceLists sections={['mic']} actions={inCall} />);
    await flush();
    gum.mockClear();
    fireEvent.click(screen.getByText('Wireless microphone'));
    await flush();
    expect(gum.mock.calls[0]![0]).toEqual({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    expect(gum.mock.invocationCallOrder[0]!).toBeLessThan(setCallSound.mock.invocationCallOrder[0]!);
    expect(setCallSound).toHaveBeenCalledWith({ output: 'headset', split: true, mic: 'usb' });
    expect(checked()).toEqual(['Wireless microphone', 'PD-BT533N']);
  });

  it('the phone\'s speaker leaves the split with voice processing back on, and the headset picked again keeps the own microphone', async () => {
    await pickCallSound('mic', 'usb');
    await pickCallSound('speaker', 'speaker');
    expect(setCallSound).toHaveBeenLastCalledWith({ output: 'speaker', split: false });
    expect(gum).toHaveBeenLastCalledWith({ audio: true });
    await pickCallSound('speaker', 'headset');
    expect(setCallSound).toHaveBeenLastCalledWith({ output: 'headset', split: true });
  });

  it('a headset picked without choosing a microphone is an ordinary headset call', async () => {
    await pickCallSound('speaker', 'speaker');
    gum.mockClear();
    await pickCallSound('speaker', 'headset');
    expect(setCallSound).toHaveBeenLastCalledWith({ output: 'headset', split: false });
    expect(gum).not.toHaveBeenCalled();
  });

  it('refused: the error shows, the check marks stay on the real devices and voice processing is back', async () => {
    setCallSound.mockImplementation(async ({ split }: { split: boolean }) => ({ ...START, ok: !split }));
    render(<DeviceLists sections={['mic']} actions={inCall} />);
    await flush();
    fireEvent.click(screen.getByText('Wireless microphone'));
    await flush();
    expect(screen.getByRole('radiogroup', { name: 'Microphone' }).nextElementSibling).toBe(screen.getByTestId('device-menu-failed'));
    expect(checked()).toEqual(['PD-BT533N', 'PD-BT533N']);
    expect(micIsRaw()).toBe(false);
  });

  it('the phone\'s own microphone beside a plugged-in one: refused by the app, the split and its microphone stay', async () => {
    await pickCallSound('mic', 'usb');
    setCallSound.mockClear().mockImplementation(async () => ({ ...state, ok: false }));
    gum.mockClear();
    expect(await pickCallSound('mic', 'phone')).toBe(false);
    expect(setCallSound.mock.calls).toEqual([[{ output: 'headset', split: true, mic: 'phone' }]]);
    expect(gum).not.toHaveBeenCalled();
    expect(callSound()).toMatchObject({ split: true, mic: 'usb' });
    expect(micIsRaw()).toBe(true);
  });

  it('a refused split from a call whose output Android did not name is still given back to the calling system', async () => {
    await pickCallSound('mic', 'usb');
    await pickCallSound('speaker', 'speaker');
    state = { ...state, output: null };
    h.emit?.(state);
    setCallSound.mockClear().mockImplementation(async ({ split }: { split: boolean }) => ({ ...state, ok: !split }));
    expect(await pickCallSound('speaker', 'headset')).toBe(false);
    expect(setCallSound).toHaveBeenLastCalledWith({ output: 'headset', split: false });
    expect(micIsRaw()).toBe(false);
  });

  it('two picks at once are made one after the other, the second from where the first ended', async () => {
    const answer = setCallSound.getMockImplementation() as (p: unknown) => Promise<unknown>;
    let release = () => {};
    setCallSound.mockImplementationOnce(async (p: unknown) => {
      await new Promise<void>((r) => { release = r; });
      return answer(p);
    });
    const both = Promise.all([pickCallSound('mic', 'usb'), pickCallSound('speaker', 'speaker')]);
    await flush();
    expect(setCallSound).toHaveBeenCalledTimes(1);
    release();
    expect(await both).toEqual([true, true]);
    expect(callSound()).toMatchObject({ split: false, output: 'speaker' });
    expect(micIsRaw()).toBe(false);
  });

  it('a microphone that does not open changes nothing', async () => {
    rememberDevice('mic', 'w1');
    gum.mockRejectedValueOnce(new Error('no'));
    expect(await pickCallSound('mic', 'usb')).toBe(false);
    expect(setCallSound).not.toHaveBeenCalled();
    expect(micIsRaw()).toBe(false);
    expect(preferredDevice('mic')).toBe('w1');
    expect(gum).toHaveBeenLastCalledWith({ audio: { deviceId: { exact: 'w1' } } });
    expect(silenceEnds).not.toHaveBeenCalled();
  });

  it('no microphone opens any more: the call is told, never left silent', async () => {
    gum.mockRejectedValue(new Error('no'));
    expect(await pickCallSound('mic', 'usb')).toBe(false);
    expect(silenceEnds).toHaveBeenCalledTimes(1);
  });

  it('the new microphone is opened only after every consumer let go of the old one', async () => {
    const seen: string[] = [];
    const off = onMicSwitch((take) => { take(); seen.push(`moved, ${gum.mock.calls.length} opened`); return true; });
    await pickCallSound('mic', 'usb');
    off();
    expect(seen).toEqual(['moved, 0 opened', 'moved, 1 opened']);
  });
});

describe('P1942 a headset lost during the split', () => {
  const lost = { ...START, split: true, output: 'speaker', mic: 'usb', outputs: OUTPUTS.slice(1), mics: MICS.slice(1) };

  it('the call goes back to an ordinary one on the phone\'s speaker', async () => {
    await pickCallSound('mic', 'usb');
    h.emit?.(lost);
    await flush();
    expect(setCallSound).toHaveBeenLastCalledWith({ output: 'speaker', split: false });
    expect(micIsRaw()).toBe(false);
  });

  it('refused, it is tried once and not over and over', async () => {
    await pickCallSound('mic', 'usb');
    setCallSound.mockClear().mockImplementation(async () => ({ ...lost, ok: false }));
    for (let i = 0; i < 4; i++) { h.emit?.(lost); await flush(); }
    expect(setCallSound.mock.calls).toEqual([[{ output: 'speaker', split: false }]]);
    expect(micIsRaw()).toBe(false); // on the phone's speaker the others would hear themselves back
  });

  it('the open menu\'s level lets go of the old microphone before the new one is opened', async () => {
    const tracks: { stop: ReturnType<typeof vi.fn> }[] = [];
    gum.mockImplementation(async () => new MediaStream([newTrack(tracks) as unknown as MediaStreamTrack]));
    await pickCallSound('mic', 'usb');
    render(<DeviceLists sections={['mic']} actions={inCall} />);
    await flush();
    const held = () => tracks.filter((t) => t.stop.mock.calls.length === 0).length;
    expect(held()).toBe(1); // the level listens in
    let atOpening: number | null = null;
    // Until nothing records, as on the phone: Android reports the microphone for as long as the level holds it.
    (h.shell!.getCallSound as ReturnType<typeof vi.fn>).mockImplementation(async () => ({ ...lost, mic: held() ? 'usb' : null }));
    gum.mockImplementation(async () => { atOpening ??= held(); return new MediaStream([newTrack(tracks) as unknown as MediaStreamTrack]); });
    h.emit?.(lost);
    await vi.waitFor(() => expect(atOpening).not.toBeNull(), { timeout: 4000 });
    expect(atOpening).toBe(0);
    await flush();
  });

  it('a microphone that does not open is tried again, and the call has one', async () => {
    vi.useFakeTimers();
    try {
      await pickCallSound('mic', 'usb');
      setCallSound.mockClear();
      const opens = gum.getMockImplementation() as (c?: unknown) => Promise<unknown>;
      let failures = 2;
      gum.mockImplementation(async (c: unknown) => { if (failures-- > 0) throw new DOMException('busy', 'NotReadableError'); return opens(c); });
      h.emit?.(lost);
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(setCallSound).not.toHaveBeenCalled();
      expect(silenceEnds).not.toHaveBeenCalled(); // an ended track is muted by the call library, for good
      await act(() => vi.advanceTimersByTimeAsync(4000));
      expect(setCallSound.mock.calls).toEqual([[{ output: 'speaker', split: false }]]);
      expect(micIsRaw()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('no microphone opens at all: after the last try the call is told', async () => {
    vi.useFakeTimers();
    try {
      await pickCallSound('mic', 'usb');
      silenceEnds.mockClear();
      gum.mockImplementation(async () => { throw new DOMException('busy', 'NotReadableError'); });
      h.emit?.(lost);
      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(silenceEnds).not.toHaveBeenCalled();
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(silenceEnds).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a call that ends between two tries opens no microphone again', async () => {
    vi.useFakeTimers();
    try {
      await pickCallSound('mic', 'usb');
      gum.mockImplementation(async () => { throw new DOMException('busy', 'NotReadableError'); });
      gum.mockClear();
      silenceEnds.mockClear();
      h.emit?.(lost);
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(gum).toHaveBeenCalledTimes(1);
      stop();
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(gum).toHaveBeenCalledTimes(1);
      expect(silenceEnds).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('no opening ever answers: the call is told, and the next pick is not stuck behind it', async () => {
    vi.useFakeTimers();
    try {
      await pickCallSound('mic', 'usb');
      const opens = gum.getMockImplementation() as (c?: unknown) => Promise<unknown>;
      gum.mockImplementation(() => new Promise(() => {}));
      silenceEnds.mockClear();
      setCallSound.mockClear();
      h.emit?.(lost);
      await act(() => vi.advanceTimersByTimeAsync(35_000));
      expect(silenceEnds).toHaveBeenCalled();
      gum.mockImplementation(opens);
      const picked = pickCallSound('speaker', 'speaker');
      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(await picked).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('an opening that never answers counts as failed, and what it gives later is let go', async () => {
    vi.useFakeTimers();
    try {
      await pickCallSound('mic', 'usb');
      setCallSound.mockClear();
      const opens = gum.getMockImplementation() as (c?: unknown) => Promise<unknown>;
      const late = newTrack([]);
      let answer = () => {};
      gum.mockImplementationOnce(() => new Promise((r) => { answer = () => r(new MediaStream([late as unknown as MediaStreamTrack])); })).mockImplementation(opens);
      h.emit?.(lost);
      await act(() => vi.advanceTimersByTimeAsync(12_000));
      expect(setCallSound).toHaveBeenLastCalledWith({ output: 'speaker', split: false });
      answer();
      await act(() => vi.advanceTimersByTimeAsync(10));
      expect(late.stop).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

it('the end of the call leaves nothing behind for the next one', async () => {
  await pickCallSound('mic', 'usb');
  stop();
  expect(callSound()).toBeNull();
  expect(micIsRaw()).toBe(false);
  state = { ...START };
  watching = false;
  stop = watchCallSound();
  await flush();
  await pickCallSound('speaker', 'headset');
  expect(setCallSound).toHaveBeenLastCalledWith({ output: 'headset', split: false });
});

it('a call that ends while its microphone is being reopened leaves voice processing on for the next', async () => {
  await pickCallSound('mic', 'usb');
  setCallSound.mockClear();
  gum.mockImplementationOnce(async () => { stop(); throw new Error('no'); });
  expect(await pickCallSound('speaker', 'speaker')).toBe(false);
  expect(micIsRaw()).toBe(false);
  expect(setCallSound).not.toHaveBeenCalled();
});

it('a microphone Android will not give with this output is refused, not pretended', () => {
  expect(planPick({ ...START, output: 'speaker', mic: 'phone' } as CallSound, 'mic', 'usb', false)).toBeNull();
});

it('the names the app and the page share', () => {
  const java = readFileSync('android/app/android/app/src/main/java/com/claritypledge/app/StoreShellPlugin.java', 'utf8');
  for (const m of ['getCallSound', 'setCallSound']) expect(java).toContain(`public void ${m}(PluginCall call) {\n        whenTrusted(call,`);
  for (const k of ['notifyListeners("callSound"', 'getString("output"', 'getBoolean("split"', 'getString("mic"', 'put("ok"', 'put("available"']) expect(java).toContain(k);
});
