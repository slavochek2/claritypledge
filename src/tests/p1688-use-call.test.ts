/**
 * P1688: the call hook's state machine. The engine (a fake Room with a stateful connection), acquireMic,
 * openCamera and the pass request are stand-ins: no network, no real engine, no real devices. One test
 * group uses the REAL mic-owner with a faked getUserMedia.
 */
import { StrictMode, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { ConnectionError, RoomEvent } from 'livekit-client';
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

class FakeTrack {
  enabled = true;
  readyState: 'live' | 'ended' = 'live';
  stops = 0;
  clones: FakeTrack[] = [];
  private listeners = new Map<string, Set<() => void>>();
  constructor(readonly kind: 'audio' | 'video', readonly isClone = false) {}
  clone() {
    const c = new FakeTrack(this.kind, true);
    this.clones.push(c);
    return c;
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
    expect(opts).not.toHaveProperty('publishDefaults');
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
    expect(rig.cameras[0]!.clones).toContain(second);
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
      cam.clone = () => { throw new Error('InvalidStateError'); };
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
    expect(rig.cameras[0]!.clones).toHaveLength(0);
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
    const fresh = rig.fake.local.publishTrack.mock.calls[1][0] as FakeTrack;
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

  it('ask-again with Mute not chosen publishes the plain clone, not wrapped', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => clone0(rig).emit('ended'));
    rig.acquireMic.mockResolvedValueOnce(streamOf(new FakeTrack('audio')));
    await act(async () => hook.result.current.reacquireMic());
    expect(rig.fake.atPublish[1]).toEqual({ wrapped: false, engineMuted: false, enabled: true });
  });

  it('a mute asked for during joining is ignored (a raw track would be switched back on at the first publish)', async () => {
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
    expect(hook.result.current.muted).toBe(false);
    expect(rig.fake.atPublish[0]).toEqual({ wrapped: false, engineMuted: false, enabled: true });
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

  it('muting and leaving the call never ends or silences the recorder\'s track', async () => {
    const recorder = (await recorderStream()).getAudioTracks()[0] as unknown as FakeTrack;
    const { rig } = realMicRig();
    const hook = renderHook(() => useCall({ signedIn: true, requestPass: rig.requestPass, createRoom: rig.createRoom }));
    await act(async () => {
      await hook.result.current.join('chat-1');
    });
    expect(hook.result.current.status).toBe('in-call');
    await act(async () => hook.result.current.toggleMute());
    expect(recorder.enabled).toBe(true);
    await act(async () => hook.result.current.leave());
    expect(recorder.readyState).toBe('live');
    expect(recorder.enabled).toBe(true);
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
