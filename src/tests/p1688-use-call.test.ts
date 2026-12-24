/**
 * P1688: the call hook's state machine. The engine (a fake Room with a stateful connection), acquireMic,
 * openCamera and the pass request are stand-ins: no network, no real engine, no real devices. One test
 * group uses the REAL mic-owner with a faked getUserMedia.
 */
import { StrictMode, createElement, useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook } from '@testing-library/react';
import { AudioPresets, ConnectionError, DisconnectReason, RoomEvent } from 'livekit-client';
import {
  CALL_ROOM_OPTIONS,
  CAMERA_PUBLISH_ATTEMPTS,
  RECONNECT_MAX_ATTEMPTS,
  RECONNECT_MAX_TOTAL_MS,
  RELEASE_TIMEOUT_MS,
  callReconnectPolicy,
  useCall,
  type CallRoom,
} from '@/lib/calls/use-call';
import { resetMicOwnerForTests } from '@/lib/audio/mic-owner';
import { callMuted } from '@/lib/audio/call-mute-signal';
import {
  CALL_CAMERA_CONSTRAINTS,
  CALL_VIDEO_MAX_BITRATE,
  ROOM_CALL_MAX_MS,
  callLimitDelayMs,
  isFinalEnd,
  tilesOf,
} from '@/lib/calls/call-engine';
import { endFromDisconnect } from '@/lib/calls/call-join';
import { useCameraOnJoin } from '@/lib/calls/use-camera-on-join';
import type { CallStatus } from '@/lib/calls/call-config';

class FakeTrack {
  enabled = true;
  readyState: 'live' | 'ended' = 'live';
  stops = 0;
  clones: FakeTrack[] = [];
  applied: MediaTrackConstraints[] = [];
  private listeners = new Map<string, Set<() => void>>();
  constructor(readonly kind: 'audio' | 'video', readonly isClone = false) {}
  clone() {
    const c = new FakeTrack(this.kind, true);
    this.clones.push(c);
    return c;
  }
  applyConstraints(c: MediaTrackConstraints) {
    this.applied.push(c);
    return Promise.resolve();
  }
  stop() {
    this.stops += 1;
    this.readyState = 'ended';
  }
  addEventListener(name: string, fn: () => void) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name)!.add(fn);
  }
  removeEventListener(name: string, fn: () => void) {
    this.listeners.get(name)?.delete(fn);
  }
  emit(name: string) {
    this.listeners.get(name)?.forEach((fn) => fn());
  }
}

function streamOf(...tracks: FakeTrack[]) {
  return {
    getTracks: () => tracks,
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
  } as unknown as MediaStream;
}

type Handler = (...args: unknown[]) => void;

interface FakeEngineTrack {
  kind: 'audio';
  mediaStreamTrack: FakeTrack;
  isMuted: boolean;
  mute: () => Promise<void>;
  unmute: () => Promise<void>;
}

function makeFakeRoom() {
  const handlers = new Map<string, Set<Handler>>();
  const published: { kind: string; track: { mediaStreamTrack: FakeTrack } }[] = [];
  const state = { connected: false };
  const hold = { mute: null as Promise<void> | null };
  const atPublish: { wrapped: boolean; engineMuted: boolean; enabled: boolean }[] = [];
  const wrapped: FakeEngineTrack[] = [];
  /** Stands in for the engine's LocalAudioTrack around a user-provided microphone copy. */
  const wrap = (t: FakeTrack): FakeEngineTrack => {
    const w: FakeEngineTrack = {
      kind: 'audio',
      mediaStreamTrack: t,
      isMuted: false,
      mute: vi.fn(async () => {
        const held = hold.mute;
        hold.mute = null;
        if (held) await held;
        t.enabled = false;
        w.isMuted = true;
      }),
      unmute: vi.fn(async () => {
        t.enabled = true;
        w.isMuted = false;
      }),
    };
    wrapped.push(w);
    return w;
  };
  let micPub: { isMuted: boolean; track: { mute: () => Promise<void>; unmute: () => Promise<void> } } | null = null;
  const local = {
    identity: 'me',
    name: 'Me',
    isSpeaking: false,
    publishTrack: vi.fn(async (given: FakeTrack | FakeEngineTrack, opts?: { source?: string }) => {
      // The engine's own track wrapper (the muted path) or a raw track (the normal path).
      const wrapper = 'mediaStreamTrack' in given ? given : null;
      const t = wrapper ? wrapper.mediaStreamTrack : given;
      atPublish.push({ wrapped: !!wrapper, engineMuted: wrapper?.isMuted ?? false, enabled: t.enabled });
      published.push({ kind: t.kind, track: { mediaStreamTrack: t } });
      if (wrapper && opts?.source === 'microphone') {
        micPub = { get isMuted() { return wrapper.isMuted; }, track: wrapper };
        return { track: wrapper };
      }
      if (opts?.source === 'microphone') {
        const pub = {
          isMuted: false,
          track: {
            mute: vi.fn(async () => {
              const held = hold.mute;
              hold.mute = null;
              if (held) await held; // a test can keep the engine's mute pending
              t.enabled = false;
              pub.isMuted = true;
            }),
            unmute: vi.fn(async () => {
              t.enabled = true;
              pub.isMuted = false;
            }),
          },
        };
        micPub = pub;
        return { track: pub.track };
      }
      return {};
    }),
    unpublishTrack: vi.fn(async (t: FakeTrack) => {
      const i = published.findIndex((p) => p.track.mediaStreamTrack === t);
      if (i >= 0) published.splice(i, 1);
      return undefined;
    }),
    getTrackPublication: (source: string) => (source === 'microphone' ? micPub : undefined),
    getTrackPublications: () => [...published],
  };
  const room = {
    connect: vi.fn(async () => {
      state.connected = true;
    }),
    disconnect: vi.fn(async () => {
      state.connected = false;
    }),
    on: vi.fn((ev: string, fn: Handler) => {
      if (!handlers.has(ev)) handlers.set(ev, new Set());
      handlers.get(ev)!.add(fn);
      return room;
    }),
    off: vi.fn((ev: string, fn: Handler) => {
      handlers.get(ev)?.delete(fn);
      return room;
    }),
    localParticipant: local,
    remoteParticipants: new Map(),
    canPlaybackAudio: true,
    startAudio: vi.fn(async () => {
      room.canPlaybackAudio = true;
    }),
  };
  return {
    room,
    local,
    published,
    state,
    hold,
    atPublish,
    wrapped,
    wrap,
    emit: (ev: string, ...args: unknown[]) => handlers.get(ev)?.forEach((fn) => fn(...args)),
    handlerCount: () => [...handlers.values()].reduce((n, s) => n + s.size, 0),
  };
}

const PASS = { ok: true as const, pass: { token: 'tkn', url: 'wss://engine.example' } };

interface Rig {
  fake: ReturnType<typeof makeFakeRoom>;
  mic: FakeTrack;
  requestPass: ReturnType<typeof vi.fn>;
  acquireMic: ReturnType<typeof vi.fn>;
  openCamera: ReturnType<typeof vi.fn>;
  createRoom: ReturnType<typeof vi.fn>;
  cameras: FakeTrack[];
}

function makeRig(): Rig {
  const fake = makeFakeRoom();
  const mic = new FakeTrack('audio');
  const cameras: FakeTrack[] = [];
  return {
    fake,
    mic,
    cameras,
    requestPass: vi.fn(async () => PASS),
    acquireMic: vi.fn(async () => streamOf(mic)),
    openCamera: vi.fn(async () => {
      const cam = new FakeTrack('video');
      cameras.push(cam);
      return streamOf(cam);
    }),
    createRoom: vi.fn(() => fake.room as unknown as CallRoom),
  };
}

function mount(rig: Rig, extra: Record<string, unknown> = {}, wrapper?: ({ children }: { children: ReactNode }) => ReactNode) {
  return renderHook((props: { signedIn: boolean }) =>
    useCall({
      signedIn: props.signedIn,
      requestPass: rig.requestPass,
      acquireMic: rig.acquireMic,
      openCamera: rig.openCamera,
      createRoom: rig.createRoom,
      wrapMicTrack: rig.fake.wrap as never,
      ...extra,
    }), { initialProps: { signedIn: true }, wrapper });
}

async function joined(rig: Rig, extra: Record<string, unknown> = {}) {
  const hook = mount(rig, extra);
  await act(async () => {
    await hook.result.current.join('chat-1');
  });
  expect(hook.result.current.status).toBe('in-call');
  return hook;
}

/** A promise settled from the test, to hold a step at one await. */
function gate<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const never = () => new Promise<never>(() => undefined);
const tick = (n = 3) => act(async () => { for (let i = 0; i < n; i++) await Promise.resolve(); });
const clone0 = (rig: Rig) => rig.fake.local.publishTrack.mock.calls[0][0] as FakeTrack;

beforeEach(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('P1688 call hook: join and the engine contract', () => {
  it('a page hidden while the microphone prompt is open opens no connection and releases the microphone', async () => {
    const rig = makeRig();
    const g = gate<MediaStream>();
    rig.acquireMic.mockReturnValueOnce(g.promise);
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.join('chat-1');
    });
    await tick(6);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    await act(async () => {
      g.resolve(streamOf(rig.mic));
      await p;
    });
    expect(rig.createRoom).not.toHaveBeenCalled();
    expect(hook.result.current.status).toBe('failed');
    expect(hook.result.current.failure).toBe('unavailable');
    expect(rig.mic.readyState).toBe('ended');
    expect(rig.mic.clones.every((c) => c.readyState === 'ended')).toBe(true);
  });

  // New (P1847): a one-on-one call the person just placed or accepted; the test above is the control.
  it('a call just placed or accepted: it passes that to the pass request and connects from a hidden page', async () => {
    const rig = makeRig();
    rig.requestPass.mockResolvedValue({ ok: true, pass: { ...PASS.pass, callId: 'call1' } } as never);
    const hook = mount(rig);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    await act(async () => { await hook.result.current.join('chat-1', { callId: 'call1' }); });
    expect(rig.requestPass).toHaveBeenCalledWith('chat-1', expect.any(AbortSignal), true);
    expect(hook.result.current.status).toBe('in-call');
    // A Rejoin of the same call does not.
    const again = makeRig();
    again.requestPass.mockResolvedValue({ ok: true, pass: { ...PASS.pass, callId: 'call1' } } as never);
    const other = mount(again);
    await act(async () => { await other.result.current.join('chat-1', { callId: 'call1', rejoin: true }); });
    expect(again.requestPass).toHaveBeenCalledWith('chat-1', expect.any(AbortSignal), false);
    expect(again.createRoom).not.toHaveBeenCalled();
    expect(other.result.current.failure).toBe('unavailable');
  });

  it("P1892: keeps what this join's pass said of the host's hours, and nothing from the call before", async () => {
    const rig = makeRig();
    rig.requestPass.mockResolvedValueOnce({ ok: true, pass: { ...PASS.pass, callId: 'call1', hostMinutesLeft: 30 } } as never);
    const hook = await joined(rig);
    const said = hook.result.current.hostHoursLeft;
    expect(said).toEqual({ callId: 'call1', minutes: 30 });
    // The same object through a reconnect: the notice is said once per answer.
    await act(async () => rig.fake.emit(RoomEvent.Reconnecting));
    expect(hook.result.current.status).toBe('reconnecting');
    await act(async () => rig.fake.emit(RoomEvent.Reconnected));
    expect(hook.result.current.hostHoursLeft).toBe(said);
    await act(async () => { await hook.result.current.leave(); });
    await act(async () => { await hook.result.current.join('chat-1'); });
    expect(hook.result.current.status).toBe('in-call');
    expect(hook.result.current.hostHoursLeft).toBeNull();
  });

  it('goes idle -> joining -> in-call and shows the local tile', async () => {
    const rig = makeRig();
    const hook = mount(rig);
    expect(hook.result.current.status).toBe('idle');
    const gated = gate<typeof PASS>();
    rig.requestPass.mockReturnValueOnce(gated.promise);
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.join('chat-1');
    });
    expect(hook.result.current.status).toBe('joining');
    await act(async () => {
      gated.resolve(PASS);
      await p;
    });
    expect(hook.result.current.status).toBe('in-call');
    expect(hook.result.current.tiles.map((t) => t.identity)).toEqual(['me']);
    expect(rig.requestPass.mock.calls[0][0]).toBe('chat-1');
    expect(rig.fake.room.connect).toHaveBeenCalledWith('wss://engine.example', 'tkn', {});
  });

  // P1711 review round 1 (Codex 3): a mute chosen while a direct call rang must hold from the first publish. A raw
  // track would be switched back on by the engine, so the muted start publishes the engine's wrapper, already muted.
  it('a join asked to start muted publishes the microphone already muted, and Unmute turns it on', async () => {
    const rig = makeRig();
    const hook = mount(rig);
    await act(async () => {
      await hook.result.current.join('chat-1', { muted: true });
    });
    expect(hook.result.current.status).toBe('in-call');
    expect(rig.fake.atPublish).toEqual([{ wrapped: true, engineMuted: true, enabled: false }]);
    expect(hook.result.current.muted).toBe(true);
    await act(async () => {
      await hook.result.current.toggleMute();
    });
    expect(hook.result.current.muted).toBe(false);
    // The published object is the engine's wrapper here; the track it carries is the clone.
    const sent = rig.fake.local.publishTrack.mock.calls[0][0] as unknown as { mediaStreamTrack: FakeTrack; isMuted: boolean };
    expect(sent.mediaStreamTrack.enabled).toBe(true);
    expect(sent.isMuted).toBe(false);
  });

  it('control: a join with no mute publishes the raw clone, live', async () => {
    const rig = makeRig();
    await joined(rig);
    expect(rig.fake.atPublish).toEqual([{ wrapped: false, engineMuted: false, enabled: true }]);
  });

  // P1711 review round 1 (Codex 8): a direct join names its call; a pass for another call in the chat (the expected one
  // ended and a new one began while the pass was on its way) is not used.
  it('a join for one call refuses a pass for another call: no microphone, no room, the call is over', async () => {
    const rig = makeRig();
    rig.requestPass.mockResolvedValueOnce({ ok: true, pass: { ...PASS.pass, callId: 'call-y' } });
    const hook = mount(rig);
    await act(async () => { await hook.result.current.join('chat-1', { callId: 'call-x' }); });
    expect(rig.acquireMic).not.toHaveBeenCalled();
    expect(rig.createRoom).not.toHaveBeenCalled();
    expect(hook.result.current.failure).toBe('call_over');
  });

  it('control: a join whose pass names the same call connects', async () => {
    const rig = makeRig();
    rig.requestPass.mockResolvedValueOnce({ ok: true, pass: { ...PASS.pass, callId: 'call-x' } });
    const hook = mount(rig);
    await act(async () => { await hook.result.current.join('chat-1', { callId: 'call-x' }); });
    expect(hook.result.current.status).toBe('in-call');
  });

  it('publishes a CLONE of the microphone track, never the original', async () => {
    const rig = makeRig();
    await joined(rig);
    expect(rig.fake.local.publishTrack).toHaveBeenCalledTimes(1);
    const published = clone0(rig);
    expect(published).not.toBe(rig.mic);
    expect(published.isClone).toBe(true);
    expect(rig.mic.clones).toContain(published);
  });

  it('turns stopLocalTrackOnUnpublish OFF and sets adaptiveStream and dynacast, no audio processing option', async () => {
    const rig = makeRig();
    await joined(rig);
    const opts = rig.createRoom.mock.calls[0][0];
    expect(opts).toBe(CALL_ROOM_OPTIONS);
    expect(opts.stopLocalTrackOnUnpublish).toBe(false);
    expect(opts.adaptiveStream).toBe(true);
    expect(opts.dynacast).toBe(true);
    expect(opts).not.toHaveProperty('audioCaptureDefaults');
    // P1711 D5 (spec lines 223-225) changed this line from "no publishDefaults": speech quality with redundancy and a
    // capped single-layer video are now set; the exact values are asserted in the P1711 block below. Audio
    // processing stays untouched (the line above).
    expect(opts).toHaveProperty('publishDefaults');
  });

  it('passes the bounded reconnect policy to the engine and the policy exhausts', async () => {
    const rig = makeRig();
    await joined(rig);
    expect(rig.createRoom.mock.calls[0][0].reconnectPolicy).toBe(callReconnectPolicy);
    let delays = 0;
    for (let n = 0; n < 100; n++) {
      if (callReconnectPolicy.nextRetryDelayInMs({ retryCount: n, elapsedMs: 0 }) === null) break;
      delays += 1;
    }
    expect(delays).toBe(RECONNECT_MAX_ATTEMPTS);
    expect(callReconnectPolicy.nextRetryDelayInMs({ retryCount: 0, elapsedMs: RECONNECT_MAX_TOTAL_MS })).toBeNull();
    expect(callReconnectPolicy.nextRetryDelayInMs({ retryCount: 0, elapsedMs: RECONNECT_MAX_TOTAL_MS - 1 })).not.toBeNull();
  });

  it('forces the relay path only when asked', async () => {
    const rig = makeRig();
    await joined(rig, { forceRelay: true });
    expect(rig.fake.room.connect).toHaveBeenCalledWith('wss://engine.example', 'tkn', { rtcConfig: { iceTransportPolicy: 'relay' } });
  });

  it('opens no camera on join', async () => {
    const rig = makeRig();
    await joined(rig);
    expect(rig.openCamera).not.toHaveBeenCalled();
  });

  it('a second join while joining opens one room and one clone', async () => {
    const rig = makeRig();
    const g = gate<typeof PASS>();
    rig.requestPass.mockReturnValueOnce(g.promise);
    const hook = mount(rig);
    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => {
      p1 = hook.result.current.join('chat-1');
      p2 = hook.result.current.join('chat-1');
    });
    await act(async () => {
      g.resolve(PASS);
      await Promise.all([p1, p2]);
    });
    expect(rig.requestPass).toHaveBeenCalledTimes(1);
    expect(rig.createRoom).toHaveBeenCalledTimes(1);
    expect(rig.mic.clones).toHaveLength(1);
  });
});

// P1711 review round 2 (Codex 12): Mute is on the call screen while the call connects. A press then must hold: before
// the microphone is open, while the pass is out, and while the microphone is being published.
describe('P1711 call hook: Mute pressed while the call connects', () => {
  it('a Mute before the microphone opens publishes it already muted', async () => {
    const rig = makeRig();
    const g = gate<typeof PASS>();
    rig.requestPass.mockReturnValueOnce(g.promise);
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => { p = hook.result.current.join('chat-1'); });
    await act(async () => { await hook.result.current.toggleMute(); });
    expect(hook.result.current.muted).toBe(true);
    await act(async () => { g.resolve(PASS); await p; });
    expect(hook.result.current.status).toBe('in-call');
    expect(rig.fake.atPublish).toEqual([{ wrapped: true, engineMuted: true, enabled: false }]);
    expect(hook.result.current.muted).toBe(true);
    expect(hook.result.current.tiles[0].micMuted).toBe(true);
  });

  it('a Mute while the microphone is being published leaves it muted once published', async () => {
    const rig = makeRig();
    const g = gate<undefined>();
    const publish = rig.fake.local.publishTrack.getMockImplementation()!;
    rig.fake.local.publishTrack.mockImplementationOnce(async (given, opts) => {
      await g.promise;
      return publish(given, opts);
    });
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => { p = hook.result.current.join('chat-1'); });
    await tick(12);
    expect(rig.fake.local.publishTrack).toHaveBeenCalledTimes(1);
    await act(async () => { await hook.result.current.toggleMute(); });
    await act(async () => { g.resolve(undefined); await p; });
    expect(hook.result.current.status).toBe('in-call');
    const pub = rig.fake.local.getTrackPublication('microphone') as unknown as { isMuted: boolean };
    expect(pub.isMuted).toBe(true);
    expect(clone0(rig).enabled).toBe(false);
    expect(hook.result.current.muted).toBe(true);
  });

  // Review round 3 (Gemini 9): presses keep coming while the published track is brought in line. Three of them during
  // three engine steps need a fourth step; the published track ends on the last choice, as the screen does.
  it('four presses around the publish leave the published track on the last choice', async () => {
    const rig = makeRig();
    const g = gate<undefined>();
    const steps: ReturnType<typeof gate<undefined>>[] = [];
    const publish = rig.fake.local.publishTrack.getMockImplementation()!;
    rig.fake.local.publishTrack.mockImplementationOnce(async (given, opts) => {
      await g.promise;
      const r = (await publish(given, opts)) as { track: { mute: () => Promise<void>; unmute: () => Promise<void> } };
      const { mute, unmute } = r.track;
      const held = (fn: () => Promise<void>) => async () => {
        const s = gate<undefined>();
        steps.push(s);
        await s.promise;
        await fn();
      };
      r.track.mute = held(mute);
      r.track.unmute = held(unmute);
      return r;
    });
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => { p = hook.result.current.join('chat-1'); });
    await tick(12);
    await act(async () => { await hook.result.current.toggleMute(); }); // muted, during the publish
    await act(async () => { g.resolve(undefined); await Promise.resolve(); });
    for (let i = 0; i < 3; i++) {
      await tick(6);
      expect(steps).toHaveLength(i + 1);
      await act(async () => { await hook.result.current.toggleMute(); }); // a press while the engine step is out
      await act(async () => { steps[i].resolve(undefined); await Promise.resolve(); });
    }
    await tick(6);
    steps[3]?.resolve(undefined);
    await act(async () => { await p; });
    expect(hook.result.current.status).toBe('in-call');
    const pub = rig.fake.local.getTrackPublication('microphone') as unknown as { isMuted: boolean };
    expect(hook.result.current.muted).toBe(false);
    expect(pub.isMuted).toBe(false);
  });

  it('a muted start unmuted while the pass is out publishes the microphone live', async () => {
    const rig = makeRig();
    const g = gate<typeof PASS>();
    rig.requestPass.mockReturnValueOnce(g.promise);
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => { p = hook.result.current.join('chat-1', { muted: true }); });
    expect(hook.result.current.muted).toBe(true);
    await act(async () => { await hook.result.current.toggleMute(); });
    await act(async () => { g.resolve(PASS); await p; });
    expect(rig.fake.atPublish).toEqual([{ wrapped: false, engineMuted: false, enabled: true }]);
    expect(hook.result.current.muted).toBe(false);
  });

  it('control: Mute then Unmute while connecting publishes the microphone live', async () => {
    const rig = makeRig();
    const g = gate<typeof PASS>();
    rig.requestPass.mockReturnValueOnce(g.promise);
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => { p = hook.result.current.join('chat-1'); });
    await act(async () => { await hook.result.current.toggleMute(); });
    await act(async () => { await hook.result.current.toggleMute(); });
    await act(async () => { g.resolve(PASS); await p; });
    expect(rig.fake.atPublish).toEqual([{ wrapped: false, engineMuted: false, enabled: true }]);
    expect(hook.result.current.muted).toBe(false);
  });
});

// P1711 review round 2 (Codex 5): a direct call the server ended at the hour or the month's limit leaves as ended, so
// the screen shows the end message. Control: with nothing open, nothing happens.
describe('P1711 call hook: ended by the server', () => {
  it('in a call: lands on failed, ended, with the microphone released', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => { await hook.result.current.endedByServer(); });
    expect(hook.result.current.status).toBe('failed');
    expect(hook.result.current.failure).toBe('ended');
    expect(rig.mic.readyState).toBe('ended');
  });

  it('control: idle stays idle with no failure', async () => {
    const rig = makeRig();
    const hook = mount(rig);
    await act(async () => { await hook.result.current.endedByServer(); });
    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.failure).toBeNull();
  });

  // P1711 review round 73 (Codex 1): the server removes the call's people before it deletes the room, so the engine may
  // already be leaving as "removed" (or a lost connection) when the page learns the server ended the call: it lands as
  // ended, so the hour's or the month's message shows. Control: a person's own Leave during that release still wins (idle).
  it.each([
    [DisconnectReason.PARTICIPANT_REMOVED],
    [DisconnectReason.SIGNAL_CLOSE],
  ] as const)('a release already under way after %s lands as ended', async (reason) => {
    const rig = makeRig();
    const hook = await joined(rig);
    const g = gate<undefined>();
    rig.fake.local.unpublishTrack.mockImplementation(() => g.promise);
    await act(async () => rig.fake.emit(RoomEvent.Disconnected, reason));
    expect(hook.result.current.status).toBe('leaving');
    let p!: Promise<void>;
    act(() => { p = hook.result.current.endedByServer(); });
    await act(async () => { g.resolve(undefined); await p; });
    expect(hook.result.current.status).toBe('failed');
    expect(hook.result.current.failure).toBe('ended');
  });
  it('control: a Leave during that release still lands on idle', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const g = gate<undefined>();
    rig.fake.local.unpublishTrack.mockImplementation(() => g.promise);
    await act(async () => rig.fake.emit(RoomEvent.Disconnected, DisconnectReason.PARTICIPANT_REMOVED));
    let p!: Promise<void>;
    act(() => { p = hook.result.current.leave(); });
    act(() => { void hook.result.current.endedByServer(); });
    await act(async () => { g.resolve(undefined); await p; });
    expect(hook.result.current.status).toBe('idle');
  });
});

describe('P1688 call hook: mute', () => {
  it('mutes through the engine on the published clone, not on the owned stream track', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const clone = clone0(rig);
    await act(async () => hook.result.current.toggleMute());
    expect(clone.enabled).toBe(false);
    expect(rig.mic.enabled).toBe(true);
    expect(hook.result.current.muted).toBe(true);
    await act(async () => hook.result.current.toggleMute());
    expect(clone.enabled).toBe(true);
    expect(hook.result.current.muted).toBe(false);
  });

  it('shows the engine mute state on the tile', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => hook.result.current.toggleMute());
    expect(hook.result.current.tiles[0].micMuted).toBe(true);
  });
});

describe('P1825 call hook: JoinOptions.camera', () => {
  it('a join with camera: true opens the camera once, after in-call', async () => {
    const rig = makeRig();
    const hook = mount(rig);
    await act(async () => {
      await hook.result.current.join('chat-1', { camera: true });
    });
    await tick();
    expect(hook.result.current.status).toBe('in-call');
    expect(rig.openCamera).toHaveBeenCalledTimes(1);
    expect(hook.result.current.cameraOn).toBe(true);
    await tick(); // a later render of the same call does not open it again
    expect(rig.openCamera).toHaveBeenCalledTimes(1);
  });

  it('a join without camera leaves the camera off', async () => {
    const rig = makeRig();
    const hook = mount(rig);
    await act(async () => {
      await hook.result.current.join('chat-1', { muted: false });
    });
    await tick();
    expect(rig.openCamera).not.toHaveBeenCalled();
    expect(hook.result.current.cameraOn).toBe(false);
  });

  it('a join with camera that was superseded by a join without camera never turns the camera on in the second', async () => {
    const rig = makeRig();
    const g = gate<unknown>();
    rig.requestPass.mockReturnValueOnce(g.promise);
    const hook = mount(rig);
    let first!: Promise<void>;
    act(() => {
      first = hook.result.current.join('chat-1', { camera: true });
    });
    await act(async () => {
      await hook.result.current.leave();
    });
    g.resolve(PASS);
    await act(async () => {
      await first;
      await hook.result.current.join('chat-1');
    });
    await tick();
    expect(hook.result.current.status).toBe('in-call');
    expect(rig.openCamera).not.toHaveBeenCalled();
    expect(hook.result.current.cameraOn).toBe(false);
  });
});

describe('P1825 useCameraOnJoin: camera already on or opening', () => {
  it.each([[true, false], [false, true]])('does not toggle when cameraOn=%s cameraPending=%s at in-call, and clears the wish', (on, pending) => {
    const toggle = vi.fn(async () => undefined);
    const join = vi.fn(async () => undefined);
    const hook = renderHook(
      (p: { status: CallStatus }) => useCameraOnJoin(join, p.status, toggle, on, pending),
      { initialProps: { status: 'connecting' as CallStatus } },
    );
    act(() => void hook.result.current('chat-1', { camera: true }));
    hook.rerender({ status: 'in-call' });
    expect(toggle).not.toHaveBeenCalled();
    hook.rerender({ status: 'in-call' });
    expect(toggle).not.toHaveBeenCalled();
  });

  it('toggles once when the camera is off', () => {
    const toggle = vi.fn(async () => undefined);
    const hook = renderHook(
      (p: { status: CallStatus }) => useCameraOnJoin(vi.fn(async () => undefined), p.status, toggle, false, false),
      { initialProps: { status: 'connecting' as CallStatus } },
    );
    act(() => void hook.result.current('chat-1', { camera: true }));
    hook.rerender({ status: 'in-call' });
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it('a join retried after a failure in the same chat keeps the mic and camera choices (/finish round 4)', () => {
    const join = vi.fn(async () => undefined);
    const hook = renderHook(
      (p: { status: CallStatus }) => useCameraOnJoin(join, p.status, vi.fn(async () => undefined), false, false),
      { initialProps: { status: 'idle' as CallStatus } },
    );
    act(() => void hook.result.current('c1', { muted: true, camera: true }));
    hook.rerender({ status: 'failed' });
    act(() => void hook.result.current('c1')); // Join call passes no options
    expect(join).toHaveBeenLastCalledWith('c1', { muted: true, camera: true });
    hook.rerender({ status: 'idle' });
    act(() => void hook.result.current('c2'));
    expect(join).toHaveBeenLastCalledWith('c2', undefined);
  });

  it('a join after a dropped call (in-call, then failed) does not bring back the lobby choices (/finish round 5)', () => {
    const join = vi.fn(async () => undefined);
    const hook = renderHook(
      (p: { status: CallStatus }) => useCameraOnJoin(join, p.status, vi.fn(async () => undefined), false, false),
      { initialProps: { status: 'idle' as CallStatus } },
    );
    act(() => void hook.result.current('c1', { muted: true, camera: true }));
    hook.rerender({ status: 'in-call' });
    hook.rerender({ status: 'failed' });
    act(() => void hook.result.current('c1'));
    expect(join).toHaveBeenLastCalledWith('c1', undefined);
  });

  it('keeps the wish when the leaving call\'s idle renders after the new join asked for the camera (/finish round 3)', () => {
    const toggle = vi.fn(async () => undefined);
    const hook = renderHook(
      (p: { status: CallStatus }) => useCameraOnJoin(vi.fn(async () => undefined), p.status, toggle, false, false),
      { initialProps: { status: 'leaving' as CallStatus } },
    );
    act(() => void hook.result.current('chat-2', { camera: true })); // start() left the old call, then joined
    hook.rerender({ status: 'idle' }); // the old call's end commits late
    hook.rerender({ status: 'joining' });
    hook.rerender({ status: 'in-call' });
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});

describe('P1688 call hook: camera', () => {
  it('asks for the camera only when first turned on, then publishes it', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    expect(rig.openCamera).toHaveBeenCalledTimes(0);
    await act(async () => hook.result.current.toggleCamera());
    expect(rig.openCamera).toHaveBeenCalledTimes(1);
    expect(hook.result.current.cameraOn).toBe(true);
    expect(rig.fake.local.publishTrack).toHaveBeenCalledTimes(2);
  });

  it('P1799 review r1 (GLM 2): the copy the call sends is held at the call size; the source is not', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => hook.result.current.toggleCamera());
    const source = rig.cameras[0];
    expect(source.clones).toHaveLength(1);
    expect(source.clones[0].applied).toEqual([CALL_CAMERA_CONSTRAINTS]);
    expect(source.applied).toEqual([]);
  });

  it('turning the camera off stops and unpublishes every video track', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => hook.result.current.toggleCamera());
    await act(async () => hook.result.current.toggleCamera());
    expect(rig.cameras[0].readyState).toBe('ended');
    expect(rig.fake.local.unpublishTrack).toHaveBeenCalledWith(rig.cameras[0], false);
    expect(hook.result.current.cameraOn).toBe(false);
  });

  it('a refused camera shows an error and leaves the call running', async () => {
    const rig = makeRig();
    rig.openCamera.mockRejectedValueOnce(new Error('denied'));
    const hook = await joined(rig);
    await act(async () => hook.result.current.toggleCamera());
    expect(hook.result.current.cameraError).toBe(true);
    expect(hook.result.current.status).toBe('in-call');
  });

  it('two quick taps open one camera', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const g = gate<MediaStream>();
    rig.openCamera.mockReturnValueOnce(g.promise);
    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => {
      p1 = hook.result.current.toggleCamera();
      p2 = hook.result.current.toggleCamera();
    });
    expect(hook.result.current.cameraPending).toBe(true);
    const cam = new FakeTrack('video');
    await act(async () => {
      g.resolve(streamOf(cam));
      await Promise.all([p1, p2]);
    });
    expect(rig.openCamera).toHaveBeenCalledTimes(1);
    expect(rig.fake.local.publishTrack).toHaveBeenCalledTimes(2);
    expect(hook.result.current.cameraPending).toBe(false);
  });

  it('a camera stream without a video track is stopped, not leaked', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const odd = new FakeTrack('audio');
    rig.openCamera.mockResolvedValueOnce(streamOf(odd));
    await act(async () => hook.result.current.toggleCamera());
    expect(odd.readyState).toBe('ended');
    expect(hook.result.current.cameraOn).toBe(false);
  });

  it('turning the camera off works while reconnecting and stops the hardware at once', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => hook.result.current.toggleCamera());
    await act(async () => rig.fake.emit(RoomEvent.Reconnecting));
    expect(hook.result.current.status).toBe('reconnecting');
    rig.fake.local.unpublishTrack.mockImplementation(never);
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.toggleCamera();
    });
    expect(rig.cameras[0].readyState).toBe('ended'); // before any unpublish answers
    expect(p).toBeInstanceOf(Promise);
  });

  it('a camera that fails to publish is released and reported', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    rig.fake.local.publishTrack.mockRejectedValueOnce(new Error('no'));
    await act(async () => hook.result.current.toggleCamera());
    expect(rig.cameras[0].readyState).toBe('ended');
    expect(hook.result.current.cameraOn).toBe(false);
    expect(hook.result.current.cameraError).toBe(true);
    expect(hook.result.current.status).toBe('in-call');
  });

  // On a slow link the server's answer to the camera request can arrive after the engine's fixed wait; the
  // engine then drops that copy of the track. The call asks again with a fresh copy of the same camera.
  const publishTimeout = () => ConnectionError.timeout('publication of local track timed out, no response from server');
  const cameraCalls = (rig: Rig) => rig.fake.local.publishTrack.mock.calls.filter((c) => (c[1] as { source?: string } | undefined)?.source === 'camera');

  it('a camera publish that times out is asked for again with a fresh copy, and the camera comes on', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    rig.fake.local.publishTrack.mockRejectedValueOnce(publishTimeout());
    await act(async () => hook.result.current.toggleCamera());
    const calls = cameraCalls(rig);
    expect(calls).toHaveLength(2);
    const [first, second] = calls.map((c) => c[0] as FakeTrack) as [FakeTrack, FakeTrack];
    expect(second).not.toBe(first);
    // P1799 §2: the call sends a copy of the camera, and a retry copies that copy (so it keeps the call's size).
    expect(rig.cameras[0]!.clones).toContain(first);
    expect(first.clones).toContain(second);
    expect(first.readyState).toBe('ended'); // the dropped copy is stopped
    expect(second.readyState).toBe('live');
    expect(hook.result.current.cameraOn).toBe(true);
    expect(hook.result.current.cameraError).toBe(false);
    expect(hook.result.current.cameraSendFailed).toBe(false);
    // Turning it off stops the copy that is live.
    await act(async () => hook.result.current.toggleCamera());
    expect(second.readyState).toBe('ended');
    expect(rig.fake.local.unpublishTrack).toHaveBeenCalledWith(second, false);
  });

  it('a camera publish that keeps timing out stops after its attempts and says the camera could not be sent', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    for (let i = 0; i < CAMERA_PUBLISH_ATTEMPTS; i++) rig.fake.local.publishTrack.mockRejectedValueOnce(publishTimeout());
    await act(async () => hook.result.current.toggleCamera());
    expect(cameraCalls(rig)).toHaveLength(CAMERA_PUBLISH_ATTEMPTS);
    for (const c of cameraCalls(rig)) expect((c[0] as FakeTrack).readyState).toBe('ended');
    expect(rig.cameras[0]!.readyState).toBe('ended');
    expect(hook.result.current.cameraOn).toBe(false);
    expect(hook.result.current.cameraError).toBe(true);
    expect(hook.result.current.cameraSendFailed).toBe(true);
    expect(hook.result.current.cameraPending).toBe(false);
    expect(hook.result.current.status).toBe('in-call');
  });

  it('a camera publish refused for another reason is not asked for again, and still reads as not sent (the camera opened)', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    rig.fake.local.publishTrack.mockRejectedValueOnce(new Error('no'));
    await act(async () => hook.result.current.toggleCamera());
    expect(cameraCalls(rig)).toHaveLength(1);
    expect(hook.result.current.cameraError).toBe(true);
    expect(hook.result.current.cameraSendFailed).toBe(true);
  });

  it('a connection error that is not the publish timeout is not asked for again', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    rig.fake.local.publishTrack.mockRejectedValueOnce(ConnectionError.serverUnreachable('down'));
    await act(async () => hook.result.current.toggleCamera());
    expect(cameraCalls(rig)).toHaveLength(1);
    expect(hook.result.current.cameraSendFailed).toBe(true);
    expect(hook.result.current.cameraOn).toBe(false);
  });

  it('a copy that cannot be made after a timeout releases the camera and reads as not sent', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    rig.fake.local.publishTrack.mockRejectedValueOnce(publishTimeout());
    rig.openCamera.mockImplementationOnce(async () => {
      const cam = new FakeTrack('video');
      // P1799 §2: the call sends a copy of the camera; it is that copy which cannot be copied again after the timeout.
      cam.clone = () => {
        const sent = new FakeTrack('video', true);
        sent.clone = () => { throw new Error('InvalidStateError'); };
        cam.clones.push(sent);
        return sent;
      };
      rig.cameras.push(cam);
      return streamOf(cam);
    });
    await act(async () => hook.result.current.toggleCamera());
    expect(cameraCalls(rig)).toHaveLength(1);
    expect(hook.result.current.cameraError).toBe(true);
    expect(hook.result.current.cameraSendFailed).toBe(true);
    expect(hook.result.current.cameraPending).toBe(false);
    expect(rig.cameras[0]!.readyState).toBe('ended');
  });

  it('a camera that ended during the wait is not asked for again', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    rig.fake.local.publishTrack.mockImplementationOnce(async (given: FakeTrack | FakeEngineTrack) => {
      (given as FakeTrack).stop();
      throw publishTimeout();
    });
    await act(async () => hook.result.current.toggleCamera());
    expect(cameraCalls(rig)).toHaveLength(1);
    // P1799 §2: the one copy is the call's own (it is what was sent); no fresh copy of it was made.
    expect(rig.cameras[0]!.clones).toHaveLength(1);
    expect(rig.cameras[0]!.clones[0]!.clones).toHaveLength(0);
    expect(hook.result.current.cameraSendFailed).toBe(true);
    expect(hook.result.current.cameraPending).toBe(false);
  });

  it('a rejoin clears a camera that could not be sent', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    rig.fake.local.publishTrack.mockRejectedValueOnce(new Error('no'));
    await act(async () => hook.result.current.toggleCamera());
    expect(hook.result.current.cameraSendFailed).toBe(true);
    await act(async () => hook.result.current.leave());
    await act(async () => { await hook.result.current.join('chat-1'); });
    expect(hook.result.current.status).toBe('in-call');
    expect(hook.result.current.cameraError).toBe(false);
    expect(hook.result.current.cameraSendFailed).toBe(false);
  });

  it('a timeout then another refusal reads as not sent, never as a camera that could not be opened', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    rig.fake.local.publishTrack.mockRejectedValueOnce(publishTimeout()).mockRejectedValueOnce(new Error('no'));
    await act(async () => hook.result.current.toggleCamera());
    expect(cameraCalls(rig)).toHaveLength(2);
    expect(hook.result.current.cameraSendFailed).toBe(true);
    for (const c of rig.cameras[0]!.clones) expect(c.readyState).toBe('ended');
  });

  it('a camera that could not be opened is not called a send failure', async () => {
    const rig = makeRig();
    rig.openCamera.mockRejectedValueOnce(new Error('denied'));
    const hook = await joined(rig);
    await act(async () => hook.result.current.toggleCamera());
    expect(hook.result.current.cameraError).toBe(true);
    expect(hook.result.current.cameraSendFailed).toBe(false);
  });

  it('a leave during the second attempt releases the fresh copy and the camera', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const g = gate<never>();
    rig.fake.local.publishTrack.mockRejectedValueOnce(publishTimeout()).mockImplementationOnce(() => g.promise);
    let on!: Promise<void>;
    act(() => {
      on = hook.result.current.toggleCamera();
    });
    await tick(6);
    expect(cameraCalls(rig)).toHaveLength(2);
    await act(async () => hook.result.current.leave());
    await act(async () => {
      g.reject(publishTimeout());
      await on;
    });
    expect(cameraCalls(rig)).toHaveLength(2);
    expect(rig.cameras[0]!.readyState).toBe('ended');
    for (const c of rig.cameras[0]!.clones) expect(c.readyState).toBe('ended');
    expect(hook.result.current.status).toBe('idle');
  });

  it('a leave during the wait for a camera answer asks no second time and releases the camera', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const g = gate<never>();
    rig.fake.local.publishTrack.mockImplementationOnce(() => g.promise);
    let on!: Promise<void>;
    act(() => {
      on = hook.result.current.toggleCamera();
    });
    await tick();
    await act(async () => hook.result.current.leave());
    await act(async () => {
      g.reject(publishTimeout());
      await on;
    });
    expect(cameraCalls(rig)).toHaveLength(1);
    expect(rig.cameras[0]!.readyState).toBe('ended');
    for (const c of rig.cameras[0]!.clones) expect(c.readyState).toBe('ended');
    expect(hook.result.current.status).toBe('idle');
  });

  it('a new camera attempt clears the slow-connection message', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    for (let i = 0; i < CAMERA_PUBLISH_ATTEMPTS; i++) rig.fake.local.publishTrack.mockRejectedValueOnce(publishTimeout());
    await act(async () => hook.result.current.toggleCamera());
    expect(hook.result.current.cameraSendFailed).toBe(true);
    await act(async () => hook.result.current.toggleCamera());
    expect(hook.result.current.cameraSendFailed).toBe(false);
    expect(hook.result.current.cameraOn).toBe(true);
  });

  it('camera-off racing a leave never throws and leaves the call idle', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => hook.result.current.toggleCamera());
    const g = gate<undefined>();
    rig.fake.local.unpublishTrack.mockImplementation(() => g.promise);
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    let off!: Promise<void>;
    let out!: Promise<void>;
    act(() => {
      off = hook.result.current.toggleCamera();
      out = hook.result.current.leave();
    });
    await act(async () => {
      g.resolve(undefined);
      await Promise.all([off, out]);
    });
    await tick();
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(hook.result.current.status).toBe('idle');
    expect(rig.cameras[0].readyState).toBe('ended');
  });
});

describe('P1688 call hook: leaving releases everything', () => {
  it('leave releases the camera, the call\'s microphone copy and its stream, and closes the connection', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => hook.result.current.toggleCamera());
    const clone = clone0(rig);
    await act(async () => hook.result.current.leave());
    expect(hook.result.current.status).toBe('idle');
    expect(clone.readyState).toBe('ended');
    expect(rig.mic.readyState).toBe('ended');
    expect(rig.cameras[0].readyState).toBe('ended');
    expect(rig.fake.state.connected).toBe(false);
    expect(rig.fake.local.unpublishTrack).toHaveBeenCalledWith(clone, false);
    expect(rig.fake.handlerCount()).toBe(0);
  });

  it('a leave during the pass request opens nothing and aborts the request', async () => {
    const rig = makeRig();
    const g = gate<typeof PASS>();
    rig.requestPass.mockReturnValueOnce(g.promise);
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.join('chat-1');
    });
    const signal = rig.requestPass.mock.calls[0][1] as AbortSignal;
    expect(signal.aborted).toBe(false);
    await act(async () => hook.result.current.leave());
    expect(signal.aborted).toBe(true);
    await act(async () => {
      g.resolve(PASS);
      await p;
    });
    expect(rig.acquireMic).not.toHaveBeenCalled();
    expect(rig.createRoom).not.toHaveBeenCalled();
    expect(hook.result.current.status).toBe('idle');
  });

  it('a leave while the microphone is opening stops the stream that arrives', async () => {
    const rig = makeRig();
    const g = gate<MediaStream>();
    rig.acquireMic.mockReturnValueOnce(g.promise);
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.join('chat-1');
    });
    await tick();
    await act(async () => hook.result.current.leave());
    await act(async () => {
      g.resolve(streamOf(rig.mic));
      await p;
    });
    expect(rig.mic.readyState).toBe('ended');
    expect(rig.createRoom).not.toHaveBeenCalled();
    expect(hook.result.current.status).toBe('idle');
  });

  it('a leave while connecting leaves the connection closed afterwards, not merely disconnected once', async () => {
    const rig = makeRig();
    const g = gate<undefined>();
    rig.fake.room.connect.mockImplementationOnce(async () => {
      await g.promise;
      rig.fake.state.connected = true; // a connection that finishes opening after the leave
    });
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.join('chat-1');
    });
    await tick(6);
    await act(async () => hook.result.current.leave());
    await act(async () => {
      g.resolve(undefined);
      await p;
    });
    expect(rig.fake.state.connected).toBe(false);
    expect(rig.mic.readyState).toBe('ended');
    expect(rig.mic.clones[0].readyState).toBe('ended');
    expect(rig.fake.local.publishTrack).not.toHaveBeenCalled();
    expect(hook.result.current.status).toBe('idle');
  });

  it('a leave during the publish await releases everything', async () => {
    const rig = makeRig();
    const g = gate<object>();
    rig.fake.local.publishTrack.mockImplementationOnce(() => g.promise);
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.join('chat-1');
    });
    await tick(8);
    await act(async () => hook.result.current.leave());
    await act(async () => {
      g.resolve({});
      await p;
    });
    expect(rig.mic.readyState).toBe('ended');
    expect(rig.mic.clones[0].readyState).toBe('ended');
    expect(rig.fake.state.connected).toBe(false);
    expect(hook.result.current.status).toBe('idle');
  });

  it('unmounting during the join leaves nothing open', async () => {
    const rig = makeRig();
    const g = gate<undefined>();
    rig.fake.room.connect.mockImplementationOnce(async () => {
      await g.promise;
      rig.fake.state.connected = true;
    });
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.join('chat-1');
    });
    await tick(6);
    hook.unmount();
    await act(async () => {
      g.resolve(undefined);
      await p;
    });
    expect(rig.mic.readyState).toBe('ended');
    expect(rig.mic.clones[0].readyState).toBe('ended');
    expect(rig.fake.state.connected).toBe(false);
    expect(rig.fake.local.publishTrack).not.toHaveBeenCalled();
  });

  it('unmounting during a call releases the microphone and connection', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    hook.unmount();
    await tick();
    expect(rig.mic.readyState).toBe('ended');
    expect(rig.fake.state.connected).toBe(false);
  });

  it('signing out leaves the call', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => {
      hook.rerender({ signedIn: false });
    });
    expect(hook.result.current.status).toBe('idle');
    expect(rig.mic.readyState).toBe('ended');
    expect(rig.fake.state.connected).toBe(false);
  });

  it('signing out during joining cancels the join and aborts the pass request', async () => {
    const rig = makeRig();
    const g = gate<typeof PASS>();
    rig.requestPass.mockReturnValueOnce(g.promise);
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.join('chat-1');
    });
    await act(async () => {
      hook.rerender({ signedIn: false });
    });
    expect((rig.requestPass.mock.calls[0][1] as AbortSignal).aborted).toBe(true);
    await act(async () => {
      g.resolve(PASS);
      await p;
    });
    expect(hook.result.current.status).toBe('idle');
    expect(rig.acquireMic).not.toHaveBeenCalled();
  });

  it('unmounting mid-join and mounting again under StrictMode joins fine, with no stuck joining state', async () => {
    const rig = makeRig();
    const g = gate<typeof PASS>();
    rig.requestPass.mockReturnValueOnce(g.promise);
    const strict = ({ children }: { children: ReactNode }) => createElement(StrictMode, null, children);
    const first = mount(rig, {}, strict);
    let p!: Promise<void>;
    act(() => {
      p = first.result.current.join('chat-1');
    });
    expect(first.result.current.status).toBe('joining');
    first.unmount();
    await act(async () => {
      g.resolve(PASS);
      await p;
    });
    expect(rig.createRoom).not.toHaveBeenCalled();
    const second = mount(rig, {}, strict);
    expect(second.result.current.status).toBe('idle');
    await act(async () => {
      await second.result.current.join('chat-1');
    });
    expect(second.result.current.status).toBe('in-call');
  });
});

describe('P1688 call hook: teardown cannot hang or reach a newer call', () => {
  // P1711 review round 15 (Opus H1): the call provider is remounted on sign-out or another account; a switch that was
  // waiting on the old call's leave then called join on the unmounted hook, which opened the microphone and connected
  // with nothing on screen to end it. An unmounted hook joins nothing. Control: the same join on a mounted hook runs.
  it('a join on an unmounted hook does nothing (no pass, no microphone, no connection)', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const disc = gate<undefined>();
    rig.fake.room.disconnect.mockImplementationOnce(() => disc.promise);
    const { join, leave } = hook.result.current;
    let left: Promise<void> | undefined;
    act(() => { left = leave(); });
    hook.unmount();
    await act(async () => { disc.resolve(undefined); await left; });
    rig.requestPass.mockClear();
    rig.acquireMic.mockClear();
    rig.fake.room.connect.mockClear();
    await act(async () => { await join('chat-2'); });
    expect(rig.requestPass).not.toHaveBeenCalled();
    expect(rig.acquireMic).not.toHaveBeenCalled();
    expect(rig.fake.room.connect).not.toHaveBeenCalled();
  });
  it('control: a join on the mounted hook after a leave runs', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => { await hook.result.current.leave(); });
    rig.acquireMic.mockClear();
    await act(async () => { await hook.result.current.join('chat-2'); });
    expect(rig.acquireMic).toHaveBeenCalledTimes(1);
  });
  // P1711 review round 16 (Opus L1): StrictMode re-runs a child's mount effect before its parent's, so a guard that turned
  // back on in the parent's passive effect refused that join. Control: the same tree without StrictMode joins.
  const joinFromChildMount = async (strict: boolean) => {
    const rig = makeRig();
    let status = '';
    function Child({ join }: { join: (id: string) => Promise<void> }) {
      useEffect(() => { void join('chat-1'); }, [join]);
      return null;
    }
    function Parent() {
      const c = useCall({ signedIn: true, requestPass: rig.requestPass, acquireMic: rig.acquireMic, openCamera: rig.openCamera, createRoom: rig.createRoom, wrapMicTrack: rig.fake.wrap as never });
      status = c.status;
      return createElement(Child, { join: c.join });
    }
    const tree = createElement(Parent);
    await act(async () => { render(strict ? createElement(StrictMode, null, tree) : tree); });
    await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
    return status;
  };
  it('under StrictMode, a join from a child\'s mount effect connects', async () => {
    expect(await joinFromChildMount(true)).toBe('in-call');
  });
  it('control: without StrictMode it connects', async () => {
    expect(await joinFromChildMount(false)).toBe('in-call');
  });
  it('a stalled unpublish does not stop the connection from closing', async () => {
    vi.useFakeTimers();
    const rig = makeRig();
    const hook = await joined(rig);
    rig.fake.local.unpublishTrack.mockImplementation(never);
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.leave();
    });
    expect(rig.fake.room.disconnect).toHaveBeenCalledTimes(1);
    expect(rig.fake.state.connected).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RELEASE_TIMEOUT_MS + 1);
      await p;
    });
    expect(hook.result.current.status).toBe('idle');
  });

  it('a late teardown of the first call never touches the second call', async () => {
    vi.useFakeTimers();
    const rig = makeRig();
    const hook = await joined(rig);
    const g = gate<undefined>();
    rig.fake.local.unpublishTrack.mockImplementation(() => g.promise);
    let first!: Promise<void>;
    let again!: Promise<void>;
    act(() => {
      first = hook.result.current.leave();
      again = hook.result.current.leave(); // leave twice
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RELEASE_TIMEOUT_MS + 1);
      await Promise.all([first, again]);
    });
    expect(hook.result.current.status).toBe('idle');
    // a new call on a new microphone and a new room
    const second = makeRig();
    rig.requestPass.mockResolvedValueOnce(PASS);
    rig.acquireMic.mockResolvedValueOnce(streamOf(second.mic));
    rig.createRoom.mockReturnValueOnce(second.fake.room as unknown as CallRoom);
    await act(async () => {
      await hook.result.current.join('chat-2');
    });
    expect(hook.result.current.status).toBe('in-call');
    const tilesBefore = hook.result.current.tiles;
    await act(async () => {
      g.resolve(undefined); // the first call's unpublish finally answers
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(hook.result.current.status).toBe('in-call');
    expect(hook.result.current.tiles).toBe(tilesBefore);
    expect(second.mic.readyState).toBe('live');
    expect(second.mic.clones[0].readyState).toBe('live');
    expect(second.fake.state.connected).toBe(true);
    expect(second.fake.room.disconnect).not.toHaveBeenCalled();
  });

  it('a Leave that lands during a limit release wins: idle, no failure', async () => {
    vi.useFakeTimers();
    const rig = makeRig();
    const hook = await joined(rig, { maxCallMs: 1000, hiddenMaxMs: 60000 });
    const g = gate<undefined>();
    rig.fake.local.unpublishTrack.mockImplementation(() => g.promise);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1001);
    });
    expect(hook.result.current.status).toBe('leaving'); // the limit end reads leaving while it releases
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.leave();
    });
    await act(async () => {
      g.resolve(undefined);
      await p;
    });
    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.failure).toBeNull();
  });

  it('a limit that lands during a person\'s Leave does not turn it into a failure', async () => {
    vi.useFakeTimers();
    const rig = makeRig();
    const hook = await joined(rig, { maxCallMs: 1000, hiddenMaxMs: 60000 });
    const g = gate<undefined>();
    rig.fake.local.unpublishTrack.mockImplementation(() => g.promise);
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.leave();
    });
    await act(async () => {
      rig.fake.emit(RoomEvent.Disconnected);
      g.resolve(undefined);
      await p;
    });
    expect(hook.result.current.status).toBe('idle');
    expect(hook.result.current.failure).toBeNull();
  });

  it('an engine disconnect reads leaving while it releases', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const g = gate<undefined>();
    rig.fake.local.unpublishTrack.mockImplementation(() => g.promise);
    await act(async () => rig.fake.emit(RoomEvent.Disconnected));
    expect(hook.result.current.status).toBe('leaving');
    await act(async () => {
      g.resolve(undefined);
    });
    expect(hook.result.current.status).toBe('failed');
    expect(hook.result.current.failure).toBe('connection_lost');
  });
});

describe('P1688 call hook: failures', () => {
  it('microphone refusal shows its failure and calls nothing further', async () => {
    const rig = makeRig();
    rig.acquireMic.mockRejectedValueOnce(new Error('NotAllowedError'));
    const hook = mount(rig);
    await act(async () => {
      await hook.result.current.join('chat-1');
    });
    expect(hook.result.current.status).toBe('failed');
    expect(hook.result.current.failure).toBe('mic_refused');
    expect(rig.createRoom).not.toHaveBeenCalled();
    expect(rig.fake.room.connect).not.toHaveBeenCalled();
  });

  it.each([['signed_out'], ['refused'], ['unavailable'], ['failed']] as const)('a %s pass opens no microphone', async (reason) => {
    const rig = makeRig();
    rig.requestPass.mockResolvedValueOnce({ ok: false, reason });
    const hook = mount(rig);
    await act(async () => {
      await hook.result.current.join('chat-1');
    });
    expect(hook.result.current.status).toBe('failed');
    expect(hook.result.current.failure).toBe(reason);
    expect(rig.acquireMic).not.toHaveBeenCalled();
  });

  it('a failed connect releases the microphone and reports failed', async () => {
    const rig = makeRig();
    rig.fake.room.connect.mockRejectedValueOnce(new Error('nope'));
    const hook = mount(rig);
    await act(async () => {
      await hook.result.current.join('chat-1');
    });
    expect(hook.result.current.failure).toBe('failed');
    expect(rig.mic.readyState).toBe('ended');
    expect(rig.mic.clones[0].readyState).toBe('ended');
  });

  it('a microphone publish failure releases everything', async () => {
    const rig = makeRig();
    rig.fake.local.publishTrack.mockRejectedValueOnce(new Error('no'));
    const hook = mount(rig);
    await act(async () => {
      await hook.result.current.join('chat-1');
    });
    expect(hook.result.current.status).toBe('failed');
    expect(hook.result.current.failure).toBe('failed');
    expect(rig.mic.readyState).toBe('ended');
    expect(rig.mic.clones[0].readyState).toBe('ended');
    expect(rig.fake.state.connected).toBe(false);
  });

  it('an engine that cannot be created releases the microphone and lands on failed, not joining', async () => {
    const rig = makeRig();
    rig.createRoom.mockImplementationOnce(() => {
      throw new Error('no engine');
    });
    const hook = mount(rig);
    await act(async () => {
      await hook.result.current.join('chat-1');
    });
    expect(hook.result.current.status).toBe('failed');
    expect(hook.result.current.failure).toBe('failed');
    expect(rig.mic.readyState).toBe('ended');
    expect(rig.mic.clones[0].readyState).toBe('ended');
  });

  it('reconnecting and reconnected move the state', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => rig.fake.emit(RoomEvent.Reconnecting));
    expect(hook.result.current.status).toBe('reconnecting');
    await act(async () => rig.fake.emit(RoomEvent.Reconnected));
    expect(hook.result.current.status).toBe('in-call');
  });

  it('an engine disconnect ends the call as connection_lost and releases the microphone', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => rig.fake.emit(RoomEvent.Disconnected));
    expect(hook.result.current.status).toBe('failed');
    expect(hook.result.current.failure).toBe('connection_lost');
    expect(rig.mic.readyState).toBe('ended');
  });

  it('a call that ended clears the camera error and the microphone-lost flag', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    rig.openCamera.mockRejectedValueOnce(new Error('denied'));
    await act(async () => hook.result.current.toggleCamera());
    await act(async () => clone0(rig).emit('ended'));
    expect(hook.result.current.cameraError).toBe(true);
    expect(hook.result.current.micLost).toBe(true);
    await act(async () => hook.result.current.leave());
    expect(hook.result.current.cameraError).toBe(false);
    expect(hook.result.current.micLost).toBe(false);
  });
});

describe('P1688 call hook: microphone lost', () => {
  it('is reported and not reopened by itself', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => clone0(rig).emit('ended'));
    expect(hook.result.current.micLost).toBe(true);
    expect(hook.result.current.status).toBe('in-call');
    await tick(10);
    expect(rig.acquireMic).toHaveBeenCalledTimes(1);
  });

  it('asks again only on the press: once, publishing a new clone in place of the dead one', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const dead = clone0(rig);
    await act(async () => dead.emit('ended'));
    const mic2 = new FakeTrack('audio');
    rig.acquireMic.mockResolvedValueOnce(streamOf(mic2));
    expect(rig.acquireMic).toHaveBeenCalledTimes(1);
    await act(async () => hook.result.current.reacquireMic());
    expect(rig.acquireMic).toHaveBeenCalledTimes(2);
    expect(hook.result.current.micLost).toBe(false);
    expect(rig.fake.local.unpublishTrack).toHaveBeenCalledWith(dead, false);
    // P1711 D6 changed these lines: every replacement is handed to the engine already wrapped, so the publish
    // receives the wrapper and the new clone is the track inside it (it used to receive the raw clone).
    const given = rig.fake.local.publishTrack.mock.calls[1][0] as unknown as { mediaStreamTrack: FakeTrack };
    const fresh = given.mediaStreamTrack;
    expect(fresh.isClone).toBe(true);
    expect(mic2.clones).toContain(fresh);
  });

  it('a failed ask keeps the lost message', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => clone0(rig).emit('ended'));
    rig.acquireMic.mockRejectedValueOnce(new Error('still gone'));
    await act(async () => hook.result.current.reacquireMic());
    expect(hook.result.current.micLost).toBe(true);
  });

  it('does nothing when the microphone is not lost', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => hook.result.current.reacquireMic());
    expect(rig.acquireMic).toHaveBeenCalledTimes(1);
  });
});

describe('P1688 call hook: ask-again never leaks a microphone', () => {
  /** A joined call whose microphone was lost; the replacement microphone is `mic2`. */
  async function lost() {
    const rig = makeRig();
    const hook = await joined(rig);
    const dead = clone0(rig);
    await act(async () => dead.emit('ended'));
    const mic2 = new FakeTrack('audio');
    rig.acquireMic.mockResolvedValueOnce(streamOf(mic2));
    return { rig, hook, dead, mic2 };
  }

  it('Leave during the old track\'s unpublish: the replacement ends and nothing new is published', async () => {
    const { rig, hook, mic2 } = await lost();
    const g = gate<undefined>();
    rig.fake.local.unpublishTrack.mockImplementation(() => g.promise);
    let ask!: Promise<void>;
    let out!: Promise<void>;
    act(() => {
      ask = hook.result.current.reacquireMic();
    });
    await tick(6);
    act(() => {
      out = hook.result.current.leave();
    });
    await act(async () => {
      g.resolve(undefined);
      await Promise.all([ask, out]);
    });
    expect(mic2.readyState).toBe('ended');
    expect(mic2.clones.every((c) => c.readyState === 'ended')).toBe(true);
    expect(rig.fake.local.publishTrack).toHaveBeenCalledTimes(1); // only the original join
    expect(hook.result.current.status).toBe('idle');
  });

  it('Leave during the new publish: the replacement ends and is taken back after the publish resolves', async () => {
    const { rig, hook, mic2 } = await lost();
    const g = gate<object>();
    rig.fake.local.publishTrack.mockImplementationOnce(() => g.promise);
    let ask!: Promise<void>;
    act(() => {
      ask = hook.result.current.reacquireMic();
    });
    await tick(6);
    await act(async () => hook.result.current.leave());
    await act(async () => {
      g.resolve({});
      await ask;
    });
    const fresh = mic2.clones[0];
    expect(mic2.readyState).toBe('ended');
    expect(fresh.readyState).toBe('ended');
    expect(rig.fake.local.unpublishTrack).toHaveBeenCalledWith(fresh, false);
    expect(rig.fake.state.connected).toBe(false);
  });

  it('Leave during the new publish while muted: the muted replacement ends and is never promoted', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => hook.result.current.toggleMute()); // muted before the loss
    await act(async () => clone0(rig).emit('ended'));
    const mic2 = new FakeTrack('audio');
    rig.acquireMic.mockResolvedValueOnce(streamOf(mic2));
    const g = gate<object>();
    // Like the fake room's own publishTrack: the engine lands the publication when it answers.
    rig.fake.local.publishTrack.mockImplementationOnce(async (w: { mediaStreamTrack: FakeTrack }) => {
      await g.promise;
      rig.fake.published.push({ kind: 'audio', track: { mediaStreamTrack: w.mediaStreamTrack } });
      return { track: w };
    });
    let ask!: Promise<void>;
    act(() => {
      ask = hook.result.current.reacquireMic();
    });
    await tick(12);
    // The scenario was reached: the replacement was wrapped and its publish (the second) is pending.
    const replacement = mic2.clones[0];
    expect(replacement).toBeDefined();
    expect(rig.fake.wrapped).toHaveLength(1);
    expect(rig.fake.wrapped[0].mediaStreamTrack).toBe(replacement);
    expect(rig.fake.local.publishTrack).toHaveBeenCalledTimes(2);
    expect(rig.fake.local.publishTrack.mock.calls[1][0]).toBe(rig.fake.wrapped[0]);
    await act(async () => hook.result.current.leave());
    await act(async () => {
      g.resolve({});
      await ask;
    });
    expect(rig.fake.local.unpublishTrack).toHaveBeenCalledWith(replacement, false);
    expect(rig.fake.published).toHaveLength(0);
    expect(mic2.readyState).toBe('ended');
    expect(replacement.readyState).toBe('ended');
    expect(hook.result.current.status).toBe('idle');
    expect(rig.fake.state.connected).toBe(false);
  });

  it('Leave while the new publish never answers: teardown alone stops the replacement', async () => {
    const { rig, hook, mic2 } = await lost();
    rig.fake.local.publishTrack.mockImplementationOnce(never);
    act(() => {
      void hook.result.current.reacquireMic();
    });
    await tick(6);
    await act(async () => hook.result.current.leave());
    expect(mic2.readyState).toBe('ended');
    expect(mic2.clones[0].readyState).toBe('ended');
    expect(hook.result.current.status).toBe('idle');
  });

  it('a publish failure ends the replacement and keeps the lost message', async () => {
    const { rig, hook, mic2 } = await lost();
    rig.fake.local.publishTrack.mockRejectedValueOnce(new Error('no'));
    await act(async () => hook.result.current.reacquireMic());
    expect(mic2.readyState).toBe('ended');
    expect(mic2.clones[0].readyState).toBe('ended');
    expect(hook.result.current.micLost).toBe(true);
  });
});

describe('P1688 call hook: mute state agrees everywhere', () => {
  it('when the engine mute throws, the hook state, the clone and the tile still agree', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const pub = rig.fake.local.getTrackPublication('microphone')!;
    (pub.track.mute as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('engine said no'));
    await act(async () => hook.result.current.toggleMute());
    expect(hook.result.current.muted).toBe(true);
    expect(clone0(rig).enabled).toBe(false);
    expect(hook.result.current.tiles[0].micMuted).toBe(true);
  });

  it('after ask-again the new clone carries what the person last chose', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => hook.result.current.toggleMute()); // muted
    await act(async () => clone0(rig).emit('ended'));
    const mic2 = new FakeTrack('audio');
    rig.acquireMic.mockResolvedValueOnce(streamOf(mic2));
    await act(async () => hook.result.current.reacquireMic());
    const fresh = mic2.clones[0];
    expect(fresh.enabled).toBe(false);
    expect(hook.result.current.muted).toBe(true);
    expect(hook.result.current.tiles[0].micMuted).toBe(true);
    // and unmuting works on the new clone
    await act(async () => hook.result.current.toggleMute());
    expect(fresh.enabled).toBe(true);
    expect(hook.result.current.muted).toBe(false);
  });
});

describe('P1688 call hook: a muted person is never published live', () => {
  it('ask-again with Mute chosen hands the engine an already-muted track with a disabled clone, and it stays so until Unmute', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => hook.result.current.toggleMute()); // chose Mute
    await act(async () => clone0(rig).emit('ended'));
    const mic2 = new FakeTrack('audio');
    rig.acquireMic.mockResolvedValueOnce(streamOf(mic2));
    await act(async () => hook.result.current.reacquireMic());
    expect(rig.fake.atPublish).toHaveLength(2);
    expect(rig.fake.atPublish[1]).toEqual({ wrapped: true, engineMuted: true, enabled: false }); // at the moment of publish
    const fresh = mic2.clones[0];
    expect(fresh.enabled).toBe(false);
    expect(hook.result.current.muted).toBe(true);
    await act(async () => hook.result.current.toggleMute());
    expect(fresh.enabled).toBe(true);
  });

  // P1711 D6 changed this test: it said "publishes the plain clone, not wrapped". Every replacement is now wrapped, so
  // a Mute pressed during the publish reaches the engine's own track; the person's choice (live, unmuted) is unchanged.
  it('ask-again with Mute not chosen publishes a wrapped, unmuted, live track (P1711 D6)', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => clone0(rig).emit('ended'));
    rig.acquireMic.mockResolvedValueOnce(streamOf(new FakeTrack('audio')));
    await act(async () => hook.result.current.reacquireMic());
    expect(rig.fake.atPublish[1]).toEqual({ wrapped: true, engineMuted: false, enabled: true });
  });

  // Test changed, P1711 review round 2 (Codex 12): P1688's page offered no Mute while joining, so a press then was
  // ignored to keep a raw track from going out live after showing "muted". The P1711 call screen offers Mute while the
  // call connects, so the press now holds; the invariant this test guarded (never live audio after a mute) is asserted
  // instead: the microphone goes out as the engine's wrapper, already muted, and the state says muted.
  it('a mute asked for during joining never goes out as live audio: published already muted, and the state says so', async () => {
    const rig = makeRig();
    const g = gate<typeof PASS>();
    rig.requestPass.mockReturnValueOnce(g.promise);
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.join('chat-1');
    });
    await act(async () => hook.result.current.toggleMute());
    await act(async () => {
      g.resolve(PASS);
      await p;
    });
    expect(hook.result.current.muted).toBe(true);
    expect(rig.fake.atPublish[0]).toEqual({ wrapped: true, engineMuted: true, enabled: false });
  });
});

describe('P1688 call hook: mute races', () => {
  it('Unmute pressed while ask-again\'s engine mute is pending: the new clone ends enabled, state and tile agree', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => hook.result.current.toggleMute()); // muted
    await act(async () => clone0(rig).emit('ended')); // microphone lost
    const mic2 = new FakeTrack('audio');
    rig.acquireMic.mockResolvedValueOnce(streamOf(mic2));
    const g = gate<undefined>();
    rig.fake.hold.mute = g.promise; // the NEW publication's mute stays pending
    let ask!: Promise<void>;
    act(() => {
      ask = hook.result.current.reacquireMic();
    });
    await tick(12);
    await act(async () => hook.result.current.toggleMute()); // the person presses Unmute meanwhile
    await act(async () => {
      g.resolve(undefined);
      await ask;
    });
    const fresh = mic2.clones[0];
    expect(fresh.enabled).toBe(true);
    expect(hook.result.current.muted).toBe(false);
    expect(hook.result.current.tiles[0].micMuted).toBe(false);
    expect(hook.result.current.micLost).toBe(false);
  });

  it('Mute pressed while ask-again\'s publish is pending: the replacement goes silent at once and stays so', async () => {
    const rig = makeRig();
    const hook = await joined(rig); // unmuted
    await act(async () => clone0(rig).emit('ended')); // microphone lost
    const mic2 = new FakeTrack('audio');
    rig.acquireMic.mockResolvedValueOnce(streamOf(mic2));
    const g = gate<object>();
    rig.fake.local.publishTrack.mockImplementationOnce(() => g.promise);
    let ask!: Promise<void>;
    act(() => {
      ask = hook.result.current.reacquireMic();
    });
    await tick(12);
    await act(async () => hook.result.current.toggleMute()); // Mute while the publish is pending
    const fresh = mic2.clones[0];
    expect(fresh.enabled).toBe(false);
    await act(async () => {
      g.resolve({});
      await ask;
    });
    expect(hook.result.current.muted).toBe(true);
    expect(hook.result.current.micLost).toBe(false);
    expect(fresh.enabled).toBe(false);
  });

  it('two quick presses end unmuted everywhere; three end muted', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const g = gate<undefined>();
    rig.fake.hold.mute = g.promise; // the first press's engine call stays pending
    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => {
      p1 = hook.result.current.toggleMute();
    });
    await tick();
    act(() => {
      p2 = hook.result.current.toggleMute();
    });
    await act(async () => {
      g.resolve(undefined);
      await Promise.all([p1, p2]);
    });
    expect(clone0(rig).enabled).toBe(true);
    expect(hook.result.current.muted).toBe(false);
    expect(hook.result.current.tiles[0].micMuted).toBe(false);

    const g2 = gate<undefined>();
    rig.fake.hold.mute = g2.promise;
    const ps: Promise<void>[] = [];
    act(() => {
      ps.push(hook.result.current.toggleMute());
    });
    await tick();
    act(() => {
      ps.push(hook.result.current.toggleMute());
    });
    await tick();
    act(() => {
      ps.push(hook.result.current.toggleMute());
    });
    await act(async () => {
      g2.resolve(undefined);
      await Promise.all(ps);
    });
    expect(clone0(rig).enabled).toBe(false);
    expect(hook.result.current.muted).toBe(true);
    expect(hook.result.current.tiles[0].micMuted).toBe(true);
  });
});

describe('P1688 call hook: blocked sound', () => {
  it('is not blocked when the browser allows playback, and startAudio is not called by itself', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    expect(hook.result.current.audioBlocked).toBe(false);
    expect(rig.fake.room.startAudio).not.toHaveBeenCalled();
  });

  it('reports blocked playback at join, starts audio only on the press, and clears once allowed', async () => {
    const rig = makeRig();
    rig.fake.room.canPlaybackAudio = false;
    const hook = await joined(rig);
    expect(hook.result.current.audioBlocked).toBe(true);
    expect(rig.fake.room.startAudio).not.toHaveBeenCalled();
    await act(async () => hook.result.current.startAudio());
    expect(rig.fake.room.startAudio).toHaveBeenCalledTimes(1);
    expect(hook.result.current.audioBlocked).toBe(false);
  });

  it('follows the engine\'s playback-changed event both ways', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => {
      rig.fake.room.canPlaybackAudio = false;
      rig.fake.emit(RoomEvent.AudioPlaybackStatusChanged);
    });
    expect(hook.result.current.audioBlocked).toBe(true);
    await act(async () => {
      rig.fake.room.canPlaybackAudio = true;
      rig.fake.emit(RoomEvent.AudioPlaybackStatusChanged);
    });
    expect(hook.result.current.audioBlocked).toBe(false);
  });

  it('a press that does not unblock keeps the control', async () => {
    const rig = makeRig();
    rig.fake.room.canPlaybackAudio = false;
    rig.fake.room.startAudio.mockImplementationOnce(async () => {
      throw new Error('still blocked');
    });
    const hook = await joined(rig);
    await act(async () => hook.result.current.startAudio());
    expect(hook.result.current.audioBlocked).toBe(true);
  });
});

describe('P1688 call hook: late engine answers after a cancel', () => {
  it('a connect that resolves after Leave publishes nothing and leaves the connection closed with no live track', async () => {
    const rig = makeRig();
    const g = gate<undefined>();
    rig.fake.room.connect.mockImplementationOnce(async () => {
      await g.promise;
      rig.fake.state.connected = true;
    });
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.join('chat-1');
    });
    await tick(8);
    await act(async () => hook.result.current.leave());
    await act(async () => {
      g.resolve(undefined);
      await p;
    });
    expect(rig.fake.local.publishTrack).not.toHaveBeenCalled();
    expect(rig.fake.published).toHaveLength(0);
    expect(rig.fake.state.connected).toBe(false);
    expect(rig.mic.readyState).toBe('ended');
    expect(rig.mic.clones.every((c) => c.readyState === 'ended')).toBe(true);
  });

  it('a microphone publish that resolves after Leave is taken back: nothing stays published, nothing live, connection closed', async () => {
    const rig = makeRig();
    const g = gate<object>();
    rig.fake.local.publishTrack.mockImplementationOnce(async (t: FakeTrack) => {
      await g.promise;
      rig.fake.published.push({ kind: t.kind, track: { mediaStreamTrack: t } }); // the engine lands it late
      rig.fake.state.connected = true;
      return {};
    });
    const hook = mount(rig);
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.join('chat-1');
    });
    await tick(10);
    await act(async () => hook.result.current.leave());
    await act(async () => {
      g.resolve({});
      await p;
    });
    expect(rig.fake.published).toHaveLength(0);
    expect(rig.fake.state.connected).toBe(false);
    expect(rig.mic.clones.every((c) => c.readyState === 'ended')).toBe(true);
  });
});

describe('P1688 call hook: remote tiles', () => {
  it('a remote camera that is turned off stops showing video even if the engine drops it just after the event', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const video = { attach: vi.fn(), detach: vi.fn() };
    let cam: { isMuted: boolean; track: unknown } | undefined = { isMuted: false, track: video };
    rig.fake.room.remoteParticipants.set('b', {
      identity: 'b', name: 'B', isSpeaking: false,
      getTrackPublication: (src: string) => (src === 'camera' ? cam : undefined),
    });
    await act(async () => rig.fake.emit(RoomEvent.TrackSubscribed, { kind: 'video', attach: vi.fn(), detach: vi.fn() }));
    expect(hook.result.current.tiles.find((t) => t.identity === 'b')?.video).toBe(video);
    await act(async () => {
      rig.fake.emit(RoomEvent.TrackUnsubscribed, { kind: 'video' });
      cam = undefined; // dropped right after the event was emitted
    });
    expect(hook.result.current.tiles.find((t) => t.identity === 'b')?.video).toBeNull();
  });

  // New (P1711 review round 9, Codex 3): a caller's identity is their account identifier, which the privacy policy says
  // is shown to nobody; a person with no display name shows as "Someone".
  it.each(['', '   ', undefined])('a remote person with no display name (%j) shows as "Someone", never their identity', (name) => {
    const nobody = { getTrackPublication: () => undefined, isSpeaking: false };
    const room = {
      localParticipant: { ...nobody, identity: 'me', name: 'Me' },
      remoteParticipants: new Map([['acct-1234', { ...nobody, identity: 'acct-1234', name }]]),
    } as unknown as Parameters<typeof tilesOf>[0];
    const remote = tilesOf(room, false).find((t) => !t.isLocal);
    expect(remote?.name).toBe('Someone');
    expect(remote?.identity).toBe('acct-1234');
  });
  it('control: a remote person with a display name shows it', () => {
    const nobody = { getTrackPublication: () => undefined, isSpeaking: false };
    const room = {
      localParticipant: { ...nobody, identity: 'me', name: 'Me' },
      remoteParticipants: new Map([['acct-1234', { ...nobody, identity: 'acct-1234', name: 'Alex' }]]),
    } as unknown as Parameters<typeof tilesOf>[0];
    expect(tilesOf(room, false).find((t) => !t.isLocal)?.name).toBe('Alex');
  });
});

// P1892: the engine first looks at a camera's visibility when an element is attached, so a camera no tile has drawn must be
// shown an element that is not in the page, and let go of it, or it keeps arriving.
describe('P1892 call hook: a camera waits until it is on screen', () => {
  const incoming = (source: string) => ({ kind: 'video', source, attach: vi.fn(), detach: vi.fn() });

  it('an incoming camera is looked at once, off the page, and left without an element', async () => {
    const rig = makeRig();
    await joined(rig);
    const cam = incoming('camera');
    await act(async () => rig.fake.emit(RoomEvent.TrackSubscribed, cam));
    expect(cam.attach).toHaveBeenCalledTimes(1);
    const el = cam.attach.mock.calls[0]?.[0] as HTMLElement;
    expect(document.body.contains(el)).toBe(false);
    expect(cam.detach).toHaveBeenCalledWith(el);
  });

  it('a shared screen is left alone', async () => {
    const rig = makeRig();
    await joined(rig);
    const screenShare = incoming('screen_share');
    await act(async () => rig.fake.emit(RoomEvent.TrackSubscribed, screenShare));
    expect(screenShare.attach).not.toHaveBeenCalled();
  });
});

describe('P1688 call hook: remote audio', () => {
  const remoteAudio = () => {
    const el = document.createElement('audio');
    return { kind: 'audio', attach: vi.fn(() => el), detach: vi.fn(), el };
  };

  it('attaches a subscribed audio track and detaches it on unsubscribe', async () => {
    const rig = makeRig();
    await joined(rig);
    const t = remoteAudio();
    await act(async () => rig.fake.emit(RoomEvent.TrackSubscribed, t));
    expect(t.attach).toHaveBeenCalledTimes(1);
    expect(document.body.contains(t.el)).toBe(true);
    await act(async () => rig.fake.emit(RoomEvent.TrackUnsubscribed, t));
    expect(t.detach).toHaveBeenCalledWith(t.el);
    expect(document.body.contains(t.el)).toBe(false);
  });

  it('leave detaches every remote audio element with the track\'s own detach', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const a = remoteAudio();
    const b = remoteAudio();
    await act(async () => {
      rig.fake.emit(RoomEvent.TrackSubscribed, a);
      rig.fake.emit(RoomEvent.TrackSubscribed, b);
    });
    await act(async () => hook.result.current.leave());
    expect(a.detach).toHaveBeenCalledWith(a.el);
    expect(b.detach).toHaveBeenCalledWith(b.el);
    expect(document.body.contains(a.el) || document.body.contains(b.el)).toBe(false);
  });

  it('ignores a video track', async () => {
    const rig = makeRig();
    await joined(rig);
    const v = { kind: 'video', attach: vi.fn(), detach: vi.fn() };
    await act(async () => rig.fake.emit(RoomEvent.TrackSubscribed, v));
    expect(v.attach).not.toHaveBeenCalled();
  });
});

describe('P1688 call hook: limits', () => {
  it('takes the person out after the call limit (shortened)', async () => {
    vi.useFakeTimers();
    const rig = makeRig();
    const hook = await joined(rig, { maxCallMs: 5000, hiddenMaxMs: 60000 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4999);
    });
    expect(hook.result.current.status).toBe('in-call');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2);
    });
    expect(hook.result.current.status).toBe('failed');
    expect(hook.result.current.failure).toBe('time_limit');
    expect(rig.mic.readyState).toBe('ended');
  });

  it('P1787: an event meeting joined early is not cut before its latest end, then is (plus the 5-minute lag)', async () => {
    vi.useFakeTimers();
    const t0 = Date.now();
    const rig = makeRig();
    // Joined 45 minutes before the start; the meeting may run to start + 180 = t0 + 225 minutes.
    const latestEndMs = t0 + 225 * 60_000;
    rig.requestPass.mockResolvedValueOnce({ ok: true, pass: { ...PASS.pass, meetingLatestEnd: Math.floor(latestEndMs / 1000) } });
    const hook = await joined(rig, { maxCallMs: 185 * 60_000, hiddenMaxMs: null });
    expect(hook.result.current.eventMeeting).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(229 * 60_000);
    });
    expect(hook.result.current.status).toBe('in-call');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60_000);
    });
    expect(hook.result.current.failure).toBe('time_limit');
  });

  it('P1787: a chat call (no meeting end on its pass) keeps its own limit and no alone check', async () => {
    vi.useFakeTimers();
    const rig = makeRig();
    const hook = await joined(rig, { maxCallMs: 5000, hiddenMaxMs: null });
    expect(hook.result.current.eventMeeting).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5001);
    });
    expect(hook.result.current.failure).toBe('time_limit');
  });

  it('P1787: callLimitDelayMs takes the later of the own limit and the meeting end plus lag', () => {
    expect(callLimitDelayMs(1000, null, 0)).toBe(1000);
    expect(callLimitDelayMs(185 * 60_000, 225 * 60_000, 0)).toBe(230 * 60_000);
    expect(callLimitDelayMs(185 * 60_000, 60 * 60_000, 0)).toBe(185 * 60_000);
  });

  it('takes the person out after the page has been hidden too long (shortened), and a return cancels it', async () => {
    vi.useFakeTimers();
    const rig = makeRig();
    const hook = await joined(rig, { maxCallMs: 600000, hiddenMaxMs: 2000 });
    let state = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(1500);
    });
    state = 'visible';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(hook.result.current.status).toBe('in-call');
    state = 'hidden';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(2001);
    });
    expect(hook.result.current.status).toBe('failed');
    expect(hook.result.current.failure).toBe('hidden_limit');
  });
});

describe('P1688 call hook with the REAL microphone owner', () => {
  class FakeStream {
    constructor(private tracks: FakeTrack[]) {}
    getTracks() {
      return this.tracks;
    }
    getAudioTracks() {
      return this.tracks.filter((t) => t.kind === 'audio');
    }
  }

  beforeEach(() => {
    resetMicOwnerForTests();
    vi.stubGlobal('MediaStream', FakeStream);
    const device = new FakeTrack('audio');
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => new FakeStream([device])) },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetMicOwnerForTests();
  });

  async function recorderStream() {
    const { acquireMic } = await import('@/lib/audio/mic-owner');
    return acquireMic();
  }

  function realMicRig() {
    const rig = makeRig();
    return { rig, extra: { acquireMic: undefined as never } };
  }

  // P1802 reverses this case's old rule ("muting never silences the recorder"): Mute now pauses the transcript. It does so
  // through the mute signal at the PRESS, never by touching the recorder's own track (one microphone opening, P1688).
  it('muting reaches the transcript at the press and leaving clears it once the call has let go; the recorder\'s track is never ended or switched off', async () => {
    const recorder = (await recorderStream()).getAudioTracks()[0] as unknown as FakeTrack;
    const { rig } = realMicRig();
    const hook = renderHook(() => useCall({ signedIn: true, requestPass: rig.requestPass, createRoom: rig.createRoom }));
    await act(async () => {
      await hook.result.current.join('chat-1');
    });
    expect(hook.result.current.status).toBe('in-call');
    expect(callMuted()).toBe(false);
    const engine = gate<undefined>();
    rig.fake.hold.mute = engine.promise; // the engine's mute stays pending
    let pressed: Promise<void> | undefined;
    act(() => { pressed = hook.result.current.toggleMute(); });
    expect(hook.result.current.muted, 'the engine has not confirmed the mute yet').toBe(false);
    expect(callMuted(), 'the transcript is told at the press, not after the engine').toBe(true);
    await act(async () => { engine.resolve(undefined); await pressed; });
    expect(recorder.enabled, 'the recorder\'s own track is not switched off').toBe(true);
    const disc = gate<undefined>();
    rig.fake.room.disconnect.mockImplementationOnce(() => disc.promise);
    let left: Promise<void> | undefined;
    act(() => { left = hook.result.current.leave(); });
    expect(hook.result.current.status).toBe('leaving');
    expect(callMuted(), 'still muted on the way out, so a transcript that stops with the call never resumes first').toBe(true);
    await act(async () => { disc.resolve(undefined); await left; });
    expect(hook.result.current.status).toBe('idle');
    expect(callMuted(), 'the call let go: a transcript that runs on resumes').toBe(false);
    expect(recorder.readyState).toBe('live');
    expect(recorder.enabled).toBe(true);
  });

  it('P1802: unmute reaches the transcript at the press; a mute chosen before the call holds it from the join', async () => {
    const rig = makeRig();
    const hook = mount(rig);
    await act(async () => {
      await hook.result.current.join('chat-1', { muted: true });
    });
    expect(hook.result.current.muted).toBe(true);
    expect(callMuted(), 'a call that starts muted holds the transcript').toBe(true);
    let pressed: Promise<void> | undefined;
    act(() => { pressed = hook.result.current.toggleMute(); });
    expect(callMuted(), 'unmute is heard at the press').toBe(false);
    await act(async () => { await pressed; });
    expect(hook.result.current.muted).toBe(false);
    hook.unmount();
    expect(callMuted()).toBe(false);
  });

  it('P1802: a Mute pressed while the call connects, then the join fails: nothing stays held', async () => {
    const rig = makeRig();
    const pass = gate<{ ok: false; reason: 'failed' }>();
    rig.requestPass.mockReturnValueOnce(pass.promise);
    const hook = mount(rig);
    let joining: Promise<void> | undefined;
    act(() => { joining = hook.result.current.join('chat-1'); });
    await act(async () => { await hook.result.current.toggleMute(); });
    expect(callMuted()).toBe(true);
    await act(async () => { pass.resolve({ ok: false, reason: 'failed' }); await joining; });
    expect(hook.result.current.status).toBe('failed');
    expect(callMuted(), 'a call that never started holds no transcript paused').toBe(false);
  });

  it('P1802: a Mute pressed while the call connects is heard at once; an unmounted call never leaves the transcript held', async () => {
    const { rig } = realMicRig();
    const pass = gate<typeof PASS>();
    rig.requestPass.mockReturnValueOnce(pass.promise);
    const hook = renderHook(() => useCall({ signedIn: true, requestPass: rig.requestPass, createRoom: rig.createRoom }));
    let joining: Promise<void> | undefined;
    act(() => { joining = hook.result.current.join('chat-1'); });
    expect(hook.result.current.status).toBe('joining');
    await act(async () => { await hook.result.current.toggleMute(); });
    expect(callMuted(), 'a Mute pressed while connecting holds the transcript').toBe(true);
    hook.unmount();
    expect(callMuted(), 'the call is gone: nothing holds the transcript').toBe(false);
    pass.resolve(PASS);
    await act(async () => { await joining?.catch(() => undefined); });
    expect(callMuted(), 'a join that finishes after its call unmounted holds nothing').toBe(false);
  });

  it('a failed join leaves the recorder\'s track live and enabled', async () => {
    const recorder = (await recorderStream()).getAudioTracks()[0] as unknown as FakeTrack;
    const { rig } = realMicRig();
    rig.fake.room.connect.mockRejectedValueOnce(new Error('nope'));
    const hook = renderHook(() => useCall({ signedIn: true, requestPass: rig.requestPass, createRoom: rig.createRoom }));
    await act(async () => {
      await hook.result.current.join('chat-1');
    });
    expect(hook.result.current.status).toBe('failed');
    expect(recorder.readyState).toBe('live');
    expect(recorder.enabled).toBe(true);
  });

  it('after the recorder stops, the call\'s published track is still live', async () => {
    const recorder = (await recorderStream()).getAudioTracks()[0] as unknown as FakeTrack;
    const { rig } = realMicRig();
    const hook = renderHook(() => useCall({ signedIn: true, requestPass: rig.requestPass, createRoom: rig.createRoom }));
    await act(async () => {
      await hook.result.current.join('chat-1');
    });
    const published = clone0(rig);
    recorder.stop();
    expect(published.readyState).toBe('live');
    expect(published.enabled).toBe(true);
  });
});

describe('P1711 room calls: the call library', () => {
  it('D5: encodes speech with redundancy, video at most 500 kbit/s in one layer, and changes no audio processing', () => {
    expect(CALL_ROOM_OPTIONS.publishDefaults).toEqual({
      audioPreset: AudioPresets.speech,
      red: true,
      simulcast: false,
      videoEncoding: { maxBitrate: 500_000, maxFramerate: 30 },
    });
    expect(CALL_VIDEO_MAX_BITRATE).toBe(500_000);
    expect(CALL_ROOM_OPTIONS.audioCaptureDefaults).toBeUndefined();
    expect(CALL_ROOM_OPTIONS.stopLocalTrackOnUnpublish).toBe(false);
  });

  it('D5: the camera asks for at most 640x360', async () => {
    expect(CALL_CAMERA_CONSTRAINTS).toEqual({ width: { ideal: 640, max: 640 }, height: { ideal: 360, max: 360 } });
  });

  it('D7, P1787: a room call stays connected 185 minutes on the browser side, behind the server\'s 180', () => {
    expect(ROOM_CALL_MAX_MS).toBe(185 * 60 * 1000);
  });

  it.each([
    [DisconnectReason.DUPLICATE_IDENTITY, 'taken_over'],
    [DisconnectReason.PARTICIPANT_REMOVED, 'removed'],
    [DisconnectReason.ROOM_DELETED, 'ended'],
    [DisconnectReason.SIGNAL_CLOSE, 'connection_lost'],
    [undefined, 'connection_lost'],
  ] as const)('D8: the engine reason %s ends the call as %s', (reason, end) => {
    expect(endFromDisconnect(reason)).toBe(end);
  });

  it('D8: only a lost connection is not final', () => {
    expect(isFinalEnd('connection_lost')).toBe(false);
    expect(isFinalEnd(null)).toBe(false);
    for (const f of ['taken_over', 'removed', 'ended', 'call_full', 'time_limit'] as const) expect(isFinalEnd(f)).toBe(true);
  });

  it('D8: the same person joining elsewhere ends this call as taken_over and releases the microphone', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => rig.fake.emit(RoomEvent.Disconnected, DisconnectReason.DUPLICATE_IDENTITY));
    expect(hook.result.current.status).toBe('failed');
    expect(hook.result.current.failure).toBe('taken_over');
    expect(rig.mic.readyState).toBe('ended');
  });

  it("P1892: a removal at the end of this person's own time says so, from this join's pass and not the one before", async () => {
    const rig = makeRig();
    const over = Math.floor(Date.now() / 1000);
    rig.requestPass.mockResolvedValueOnce({ ok: true, pass: { ...PASS.pass, graceUntil: over } } as never);
    const hook = await joined(rig);
    await act(async () => rig.fake.emit(RoomEvent.Disconnected, DisconnectReason.PARTICIPANT_REMOVED));
    expect(hook.result.current.failure).toBe('own_time_over');
    await act(async () => { await hook.result.current.join('chat-1'); });
    expect(hook.result.current.status).toBe('in-call');
    await act(async () => rig.fake.emit(RoomEvent.Disconnected, DisconnectReason.PARTICIPANT_REMOVED));
    expect(hook.result.current.failure).toBe('removed');
  });

  it('D8: a call the server ended reads as ended, not as a lost connection', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => rig.fake.emit(RoomEvent.Disconnected, DisconnectReason.ROOM_DELETED));
    expect(hook.result.current.failure).toBe('ended');
  });

  it('D7: with no hidden limit, a page hidden for ten minutes keeps the call', async () => {
    vi.useFakeTimers();
    const rig = makeRig();
    const hook = await joined(rig, { maxCallMs: ROOM_CALL_MAX_MS, hiddenMaxMs: null });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    });
    expect(hook.result.current.status).toBe('in-call');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });

  it('D6: Mute pressed while a replacement publish is pending mutes the track the engine holds, at once', async () => {
    const rig = makeRig();
    const hook = await joined(rig); // unmuted
    await act(async () => clone0(rig).emit('ended')); // microphone lost
    const mic2 = new FakeTrack('audio');
    rig.acquireMic.mockResolvedValueOnce(streamOf(mic2));
    const g = gate<object>();
    rig.fake.local.publishTrack.mockImplementationOnce(() => g.promise); // the engine holds the publish
    let ask!: Promise<void>;
    act(() => {
      ask = hook.result.current.reacquireMic();
    });
    await tick(12);
    expect(rig.fake.wrapped).toHaveLength(1); // the replacement was handed to the engine wrapped
    const engineTrack = rig.fake.wrapped[0];
    expect(engineTrack.isMuted).toBe(false);
    await act(async () => hook.result.current.toggleMute()); // Mute while the publish is pending
    expect(engineTrack.mute).toHaveBeenCalled();
    expect(engineTrack.isMuted).toBe(true);
    expect(engineTrack.mediaStreamTrack.enabled).toBe(false);
    await act(async () => {
      g.resolve({});
      await ask;
    });
    expect(hook.result.current.muted).toBe(true);
    expect(engineTrack.mediaStreamTrack.enabled).toBe(false);
  });

  it('D6: a Mute switches the published copy off before the engine answers', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const g = gate<undefined>();
    rig.fake.hold.mute = g.promise; // the engine's mute stays pending
    let p!: Promise<void>;
    act(() => {
      p = hook.result.current.toggleMute();
    });
    expect(clone0(rig).enabled).toBe(false); // silent now, not when the engine answers
    await act(async () => {
      g.resolve(undefined);
      await p;
    });
    expect(clone0(rig).enabled).toBe(false);
    expect(hook.result.current.muted).toBe(true);
  });
});
