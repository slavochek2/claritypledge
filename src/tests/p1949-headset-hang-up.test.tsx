/**
 * P1949: Android ends the call from outside the page (a Bluetooth headset's hang-up, the system). Through the REAL
 * CallProvider, direct flow and store-app hook; only the engine, the network, the microphone and the sounds are mocked.
 * A one-to-one ends for both, as the red button does (P1920), and Call in the same chat rings again at once.
 */
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatCallRow } from './helpers/p1711-call-fakes';

const h = vi.hoisted(() => ({
  status: 'idle', tiles: [] as { isLocal: boolean }[], muted: false,
  join: vi.fn(), leave: vi.fn(), toggleMute: vi.fn(),
  ringCall: vi.fn(), respondCall: vi.fn(), events: new Map<string, (d: unknown) => void>(),
}));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, session: { user: { id: 'u1' } } }) }));
vi.mock('@/lib/calls/use-call', async (orig) => ({
  ...(await orig<object>()),
  useCall: () => ({ status: h.status, failure: null, tiles: h.tiles, place: { room: null, session: null, seat: 0 }, moving: null, moveTo: vi.fn().mockResolvedValue(null), takenOver: vi.fn(), muted: h.muted, cameraOn: false, join: h.join, leave: h.leave, toggleMute: h.toggleMute, toggleCamera: vi.fn(), endedByServer: vi.fn() }),
}));
vi.mock('@/lib/audio/mic-owner', async (orig) => ({
  ...(await orig<object>()),
  acquireMic: () => Promise.resolve({ getTracks: () => [{ stop: vi.fn() }], getAudioTracks: () => [{ enabled: true }] }),
}));
vi.mock('@/lib/calls/call-sounds', async (orig) => ({ ...(await orig<object>()), playEndTone: vi.fn(), primeCallSound: vi.fn() }));
vi.mock('@/lib/visible-poll', async (orig) => ({ ...(await orig<object>()), startVisiblePoll: () => () => {} }));
vi.mock('@/app/data/call-recordings', async (orig) => ({ ...(await orig<object>()), getLiveRecording: vi.fn().mockResolvedValue(null) }));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: vi.fn().mockResolvedValue(null) }));
vi.mock('@/app/data/chat-calls', async (orig) => ({
  ...(await orig<object>()),
  ringCall: (...a: unknown[]) => h.ringCall(...a),
  respondCall: (...a: unknown[]) => h.respondCall(...a),
  getMyCalls: vi.fn().mockResolvedValue(null), getRunningCall: vi.fn().mockResolvedValue(null), getCall: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/store-app-calls', async (orig) => ({
  ...(await orig<object>()),
  onCallHold: (fn: (held: boolean) => void) => listen('hold', fn as (d: unknown) => void),
  onCallEndedBySystem: (fn: () => void) => listen('ended', fn),
}));
function listen(name: string, fn: (d: unknown) => void) {
  h.events.set(name, fn);
  return () => { if (h.events.get(name) === fn) h.events.delete(name); };
}

import { CallProvider } from '@/app/contexts/call-provider';
import { useRoomCall, type CallContextValue } from '@/app/contexts/call-context';

let ctx: CallContextValue | null = null;
function Probe() { ctx = useRoomCall(); return null; }
const tree = () => <CallProvider><Probe /></CallProvider>;
const settle = () => new Promise((r) => setTimeout(r, 0));
const now = new Date().toISOString();
const answered = (over = {}) => ({ call: chatCallRow({ id: 'call1', startedBy: 'u1', conversationId: 'c1', answeredAt: now, ...over }), clockOffsetMs: 0 });

let view: ReturnType<typeof render>;
const show = () => act(async () => { view.rerender(tree()); await settle(); });
/** The phone's own event, as StoreShellPlugin sends it. */
const system = (name: string, d?: unknown) => act(async () => { h.events.get(name)?.(d); await settle(); });

async function inDirectCall() {
  view = render(tree());
  await act(async () => { ctx?.ring('c1', false); await settle(); });
  expect(h.join).toHaveBeenCalledTimes(1);
  h.status = 'joining'; await show();
  h.status = 'in-call'; h.tiles = [{ isLocal: true }, { isLocal: false }]; await show();
  expect(ctx?.direct.directCallId).toBe('call1');
  expect(h.events.has('ended')).toBe(true);
}

beforeEach(() => {
  Object.assign(h, { status: 'idle', tiles: [], muted: false });
  h.events.clear();
  h.join.mockReset().mockResolvedValue(undefined);
  h.toggleMute.mockReset();
  h.leave.mockReset().mockImplementation(async () => { h.status = 'idle'; h.tiles = []; });
  h.ringCall.mockReset().mockResolvedValue({ ok: true, status: 'answered', answeredHere: true, state: answered() });
  h.respondCall.mockReset().mockResolvedValue({ ok: true, status: 'ended', state: answered({ endedAt: now, endReason: 'hung_up' }) });
});
afterEach(() => { view.unmount(); });

describe('P1949: the phone ends the call from outside the page', () => {
  it('a one-to-one ends for both with one hang-up, and Call in the same chat rings again', async () => {
    await inDirectCall();
    await system('ended');
    await show();
    expect(h.leave).toHaveBeenCalled();
    // The founder's symptom first: Call pressed again must ring.
    await act(async () => { ctx?.ring('c1', false); await settle(); });
    expect(h.ringCall).toHaveBeenCalledTimes(2);
    expect(h.respondCall.mock.calls).toEqual([['call1', 'hang_up']]);
  });

  it('Video call rings again too', async () => {
    await inDirectCall();
    await system('ended');
    await show();
    await act(async () => { ctx?.ring('c1', true); await settle(); });
    expect(h.ringCall).toHaveBeenLastCalledWith('c1', true);
    expect(h.ringCall).toHaveBeenCalledTimes(2);
  });

  // Review round 1: the hang-up usually arrives with the phone locked, so the page is hidden (metered-services rule 3).
  it('with the screen locked the one hang-up goes out at once; a second event sends nothing more', async () => {
    await inDirectCall();
    const was = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      const ended = h.events.get('ended');
      await system('ended');
      expect(h.respondCall.mock.calls).toEqual([['call1', 'hang_up']]);
      expect(ctx?.direct.directCallId).toBeNull();
      await act(async () => { ended?.(undefined); await settle(); });
      expect(h.respondCall).toHaveBeenCalledTimes(1);
    } finally {
      if (was) Object.defineProperty(document, 'visibilityState', was);
      else delete (document as unknown as Record<string, unknown>).visibilityState;
    }
  });

  it('control: a group call is only left, with no hang-up', async () => {
    view = render(tree());
    await act(async () => { await ctx?.start('g1'); });
    h.status = 'in-call'; h.tiles = [{ isLocal: true }, { isLocal: false }]; await show();
    await system('ended');
    expect(h.leave).toHaveBeenCalledTimes(1);
    expect(h.respondCall).not.toHaveBeenCalled();
  });

  it('control: a phone call answered meanwhile only holds the one-to-one', async () => {
    await inDirectCall();
    await system('hold', true);
    expect(h.toggleMute).toHaveBeenCalledTimes(1);
    expect(h.leave).not.toHaveBeenCalled();
    expect(h.respondCall).not.toHaveBeenCalled();
    expect(ctx?.direct.directCallId).toBe('call1');
  });
});
