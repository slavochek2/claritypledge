/**
 * P1865 §2: a mute by the host counts as the person's own mute everywhere: Session.muted, the shared signal, the
 * recording tap, the hook's state, the notice. It holds while joining and during a microphone switch, and the person's
 * own Unmute afterwards works. The fake room mirrors p1688-use-call.test.ts; the engine's own event is RoomEvent.TrackMuted
 * for the local participant (the call library mutes the track when the server asks).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { RoomEvent } from 'livekit-client';
import { useCall, type CallRoom } from '@/lib/calls/use-call';
import { callMuted, resetCallMuteSignalForTests } from '@/lib/audio/call-mute-signal';
import { resetMicOwnerForTests } from '@/lib/audio/mic-owner';
import { switchMic } from '@/lib/audio/mic-owner';

class FakeTrack {
  enabled = true;
  readyState: 'live' | 'ended' = 'live';
  clones: FakeTrack[] = [];
  constructor(readonly kind: 'audio' | 'video') {}
  clone() {
    const c = new FakeTrack(this.kind);
    this.clones.push(c);
    return c;
  }
  stop() { this.readyState = 'ended'; }
  addEventListener() {}
  removeEventListener() {}
}

function streamOf(...tracks: FakeTrack[]) {
  return {
    getTracks: () => tracks,
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
  } as unknown as MediaStream;
}

type Handler = (...args: unknown[]) => void;

/** A published microphone the fake engine can mute (as the engine does when the server asks) and replace. */
function makeRoom() {
  const handlers = new Map<string, Set<Handler>>();
  const hold = { publish: null as Promise<void> | null, replace: null as Promise<void> | null };
  const pubTrack = {
    isMuted: false,
    mute: vi.fn(async () => { pubTrack.isMuted = true; }),
    unmute: vi.fn(async () => { pubTrack.isMuted = false; }),
    replaceTrack: vi.fn(async () => { if (hold.replace) await hold.replace; }),
  };
  let published: FakeTrack | null = null;
  const local = {
    identity: 'me',
    name: 'Me',
    isSpeaking: false,
    publishTrack: vi.fn(async (t: FakeTrack) => {
      if (hold.publish) await hold.publish;
      published = t;
      return { track: pubTrack };
    }),
    unpublishTrack: vi.fn(async () => undefined),
    getTrackPublication: (source: string) => (source === 'microphone' && published ? { isMuted: pubTrack.isMuted, track: pubTrack } : undefined),
    getTrackPublications: () => [],
  };
  const room = {
    connect: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => undefined),
    on: vi.fn((ev: string, fn: Handler) => { if (!handlers.has(ev)) handlers.set(ev, new Set()); handlers.get(ev)!.add(fn); return room; }),
    off: vi.fn((ev: string, fn: Handler) => { handlers.get(ev)?.delete(fn); return room; }),
    localParticipant: local,
    remoteParticipants: new Map(),
    canPlaybackAudio: true,
    startAudio: vi.fn(async () => undefined),
  };
  /** What the engine does when the server mutes the microphone: the track goes silent, then the room says so. */
  const serverMutes = () => {
    pubTrack.isMuted = true;
    handlers.get(RoomEvent.TrackMuted)?.forEach((fn) => fn({ source: 'microphone' }, local));
  };
  return { room, local, pubTrack, hold, serverMutes };
}

function setup() {
  const fake = makeRoom();
  const mic = new FakeTrack('audio');
  const tap = { muted: vi.fn(), mic: vi.fn(), camera: vi.fn(), ended: vi.fn() };
  const hook = renderHook(() =>
    useCall({
      signedIn: true,
      requestPass: vi.fn(async () => ({ ok: true as const, pass: { token: 'tkn', url: 'wss://engine.example' } })),
      acquireMic: vi.fn(async () => streamOf(mic)),
      openCamera: vi.fn(),
      createRoom: vi.fn(() => fake.room as unknown as CallRoom),
      wrapMicTrack: ((t: FakeTrack) => ({ mediaStreamTrack: t, isMuted: false, mute: async () => { t.enabled = false; }, unmute: async () => undefined })) as never,
      recordingTap: tap as never,
    }));
  return { fake, mic, tap, hook };
}

const clone0 = (fake: ReturnType<typeof makeRoom>) => fake.local.publishTrack.mock.calls[0]![0] as FakeTrack;

beforeEach(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  resetCallMuteSignalForTests();
  resetMicOwnerForTests();
});
afterEach(() => {
  resetCallMuteSignalForTests();
  vi.restoreAllMocks();
});

describe('P1865: a host mute counts as the person\'s own mute', () => {
  it('in the call: the button, the shared signal, the recording and the notice all say muted; the person unmutes themselves', async () => {
    const { fake, tap, hook } = setup();
    await act(async () => { await hook.result.current.join('chat-1'); });
    expect(hook.result.current.status).toBe('in-call');
    expect(hook.result.current.muted).toBe(false);
    tap.muted.mockClear();

    await act(async () => { fake.serverMutes(); });

    expect(hook.result.current.muted, 'the hook state').toBe(true);
    expect(callMuted(), 'the shared signal the transcript reads').toBe(true);
    expect(tap.muted, 'the recording').toHaveBeenCalledWith(true);
    expect(clone0(fake).enabled, 'the copy of the microphone is silent').toBe(false);
    expect(hook.result.current.hostMuted, 'the notice').toBe(true);

    await act(async () => { await hook.result.current.toggleMute(); });
    expect(hook.result.current.muted, 'their own Unmute works').toBe(false);
    expect(callMuted(), 'the signal resumes').toBe(false);
    expect(tap.muted).toHaveBeenLastCalledWith(false);
    expect(clone0(fake).enabled).toBe(true);
    expect(hook.result.current.hostMuted, 'the notice goes once they are unmuted').toBe(false);
  });

  it('their own press is not a host mute: no notice', async () => {
    const { fake, hook } = setup();
    await act(async () => { await hook.result.current.join('chat-1'); });
    await act(async () => { await hook.result.current.toggleMute(); });
    // The engine reports the person's own mute with the same TrackMuted event as a server mute (review round 1, GLM):
    // the press set the session's muted first, so the event must not read as the host's.
    await act(async () => { fake.serverMutes(); });
    expect(hook.result.current.muted).toBe(true);
    expect(hook.result.current.hostMuted).toBe(false);
  });

  it('while joining: the mute lands before the publish finishes and the call comes up muted', async () => {
    const { fake, tap, hook } = setup();
    let release!: () => void;
    fake.hold.publish = new Promise<void>((r) => { release = r; });
    let joining!: Promise<void>;
    act(() => { joining = hook.result.current.join('chat-1'); });
    await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
    expect(hook.result.current.status).toBe('joining');

    await act(async () => { fake.serverMutes(); });
    expect(callMuted()).toBe(true);

    await act(async () => { release(); await joining; });
    expect(hook.result.current.status).toBe('in-call');
    expect(hook.result.current.muted).toBe(true);
    expect(callMuted()).toBe(true);
    expect(tap.muted).toHaveBeenCalledWith(true);
    expect(clone0(fake).enabled).toBe(false);
    expect(fake.pubTrack.isMuted).toBe(true);
  });

  it('during a microphone switch: the new microphone does not turn the sound back on', async () => {
    const { fake, tap, hook } = setup();
    await act(async () => { await hook.result.current.join('chat-1'); });
    const fresh = new FakeTrack('audio');
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(async () => streamOf(fresh)) } });
    vi.stubGlobal('MediaStream', class {
      constructor(private readonly tracks: FakeTrack[]) {}
      getTracks() { return this.tracks; }
      getAudioTracks() { return this.tracks.filter((t) => t.kind === 'audio'); }
    });
    let release!: () => void;
    fake.hold.replace = new Promise<void>((r) => { release = r; });
    let switching!: Promise<boolean>;
    act(() => { switching = switchMic('other'); });
    await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
    expect(fake.pubTrack.replaceTrack).toHaveBeenCalled();

    await act(async () => { fake.serverMutes(); });
    await act(async () => { release(); await switching; });

    expect(hook.result.current.muted).toBe(true);
    expect(callMuted()).toBe(true);
    const published = fake.pubTrack.replaceTrack.mock.calls[0] as unknown as [FakeTrack];
    expect(published[0].enabled, 'the replacement microphone stays silent').toBe(false);
    expect(tap.muted).toHaveBeenLastCalledWith(true);
    vi.unstubAllGlobals();
  });

  it('the shared signal never moves for a mute event that is not the local microphone', async () => {
    const { fake, hook } = setup();
    await act(async () => { await hook.result.current.join('chat-1'); });
    // A remote person's microphone, and the local camera: neither is this person's mute.
    await act(async () => {
      fake.room.on.mock.calls.filter(([ev]) => ev === RoomEvent.TrackMuted).forEach(([, fn]) => {
        (fn as Handler)({ source: 'microphone' }, { identity: 'someone' });
        (fn as Handler)({ source: 'camera' }, fake.local);
      });
    });
    expect(hook.result.current.muted).toBe(false);
    expect(callMuted()).toBe(false);
  });
});
