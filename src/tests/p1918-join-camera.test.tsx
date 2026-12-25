/**
 * P1918: Connecting… shows from the answer on, before the engine has a camera. Its Camera button must say what the join
 * will do and change it: a person who turns the camera off there must not be seen when the call connects. The real wiring
 * (use-direct-wiring.ts) and ringing flow run; the data layer, the microphone, the sounds and the engine are stand-ins.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatCall } from '@/app/data/chat-calls';
import type { CallStatus, UseCall } from '@/lib/calls/use-call';
import { chatCallRow } from './helpers/p1711-call-fakes';

const h = vi.hoisted(() => ({ server: new Map<string, unknown>(), listeners: new Set<(call: unknown) => void>(), ringCall: vi.fn() }));

vi.mock('@/app/data/chat-calls', () => ({
  ringCall: (...a: unknown[]) => h.ringCall(...a),
  respondCall: () => Promise.resolve({ ok: false, reason: 'failed' }),
  respondCallOnUnload: vi.fn(),
  getCall: () => Promise.resolve(null),
  getMyCalls: () => Promise.resolve([...h.server.values()]),
  onChatCall: (fn: (call: unknown) => void) => {
    h.listeners.add(fn);
    return () => { h.listeners.delete(fn); };
  },
  onChatCallGone: () => () => {},
  onChatResync: () => () => {},
}));
const track = (stop = vi.fn()) => ({ stop, s: { getTracks: () => [{ stop }], getVideoTracks: () => [{ stop }], getAudioTracks: () => [{ enabled: true }] } as unknown as MediaStream });
vi.mock('@/lib/audio/mic-owner', () => ({ onMicSwitch: () => () => undefined, acquireMic: () => Promise.resolve(track().s) }));
vi.mock('@/lib/calls/call-sounds', () => ({ playEndTone: vi.fn(), primeCallSound: vi.fn(), playConnectedTone: vi.fn() }));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => false }));
vi.mock('@/lib/calls/use-call', () => ({ CALL_CAMERA_CONSTRAINTS: {} }));

import { useDirectWiring } from '@/app/contexts/use-direct-wiring';

const T0 = Date.parse('2026-12-25T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const row = (over: Partial<ChatCall> = {}) => chatCallRow({ id: 'call1', startedBy: 'u1', ringUntil: iso(T0 + 30_000), ...over });
const state = (call: ChatCall) => ({ call, clockOffsetMs: 0 });

function setup() {
  const engineToggle = vi.fn().mockResolvedValue(undefined);
  const start = vi.fn().mockResolvedValue(undefined);
  const attempt = { current: 0 };
  const call = (status: CallStatus) =>
    ({ status, failure: null, tiles: [], cameraOn: false, muted: false, toggleCamera: engineToggle, toggleMute: vi.fn(), leave: vi.fn() }) as unknown as UseCall;
  const o = { account: 'u1', accessToken: 'token', busy: false, endedByServer: vi.fn().mockResolvedValue(undefined), quietEnd: vi.fn() };
  const view = renderHook((c: UseCall) => useDirectWiring(c, start, vi.fn(), attempt, o), { initialProps: call('idle') });
  let answer: (join: boolean) => void = () => {};
  view.result.current.askJoin.current = () => new Promise((r) => { answer = r; });
  return {
    engineToggle, start, now: () => view.result.current,
    engine: (status: CallStatus) => { const c = call(status); view.rerender(c); return c; },
    asked: () => act(async () => { answer(true); await vi.advanceTimersByTimeAsync(0); }),
  };
}
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });

/** Rings, with the camera turned on while ringing or not, and is answered: the recording question is out. */
async function answered(video: boolean) {
  const s = setup();
  const cam = track();
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue(cam.s) } });
  h.server.set('call1', { ...state(row()), callerName: null, callerAvatarUrl: null });
  h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: state(row()) });
  act(() => s.now().direct.ring('c1', false));
  await flush();
  if (video) {
    act(() => s.now().direct.togglePreCamera());
    await flush();
  }
  const a = row({ rangAt: iso(T0 + 500), answeredAt: iso(T0 + 1000) });
  h.server.set('call1', { ...state(a), callerName: null, callerAvatarUrl: null });
  await act(async () => { h.listeners.forEach((fn) => fn(a)); await vi.advanceTimersByTimeAsync(0); });
  expect(s.now().opening).toBe('c1');
  return { s, cam };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  h.server.clear();
  h.listeners.clear();
  h.ringCall.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('P1918 the camera on the Connecting screen', () => {
  it('stays on, as chosen while ringing, from the answer until the call connects, and the call turns it on', async () => {
    const { s } = await answered(true);
    expect(s.now().shownCall.cameraOn).toBe(true);
    s.engine('joining');
    await s.asked();
    expect(s.now().opening).toBeNull();
    expect(s.now().shownCall.cameraOn).toBe(true); // it does not flip off while the engine joins
    s.engine('in-call');
    expect(s.engineToggle).toHaveBeenCalledTimes(1);
  });

  it.each(['the recording question', 'the join'])('turned off during %s: the camera stops at once and the call never turns it on', async (when) => {
    const { s, cam } = await answered(true);
    if (when === 'the join') {
      await s.asked();
      s.engine('joining');
    }
    expect(cam.stop).not.toHaveBeenCalled();
    await act(() => s.now().shownCall.toggleCamera() as Promise<void>);
    expect(s.now().shownCall.cameraOn).toBe(false);
    expect(cam.stop).toHaveBeenCalled();
    expect(s.now().direct.preview).toBeNull();
    s.engine('joining');
    s.engine('in-call');
    expect(s.engineToggle).not.toHaveBeenCalled();
  });

  it('turned on there: the call turns it on when it connects', async () => {
    const { s } = await answered(false);
    expect(s.now().shownCall.cameraOn).toBe(false);
    await act(() => s.now().shownCall.toggleCamera() as Promise<void>);
    expect(s.now().shownCall.cameraOn).toBe(true);
    s.engine('joining');
    s.engine('in-call');
    expect(s.engineToggle).toHaveBeenCalledTimes(1);
  });

  it('control: once connected the engine\'s own call is shown, the same object', async () => {
    const { s } = await answered(false);
    await s.asked();
    s.engine('joining');
    const c = s.engine('in-call');
    expect(s.now().shownCall).toBe(c);
  });
});
