/**
 * P1857 round 6, D84, the engine: a join that may go without a microphone (`micOptional`). The room, the microphone and the pass
 * request are stand-ins, as in p1688-use-call.test.ts; the page's own question is in p1857-round6-mic.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useCall, type CallRoom } from '@/lib/calls/use-call';
import { openJoinMic } from '@/lib/calls/call-join-mic';
import { tilesOf } from '@/lib/calls/call-engine';
import { resetMicOwnerForTests } from '@/lib/audio/mic-owner';
import type { Session } from '@/lib/calls/call-config';
import { allowMicrophone } from '@/tests/helpers/p1857-mic-allowed';

class FakeTrack {
  enabled = true;
  readyState: 'live' | 'ended' = 'live';
  clones: FakeTrack[] = [];
  constructor(readonly kind: 'audio' | 'video', readonly isClone = false) {}
  clone() { const c = new FakeTrack(this.kind, true); this.clones.push(c); return c; }
  applyConstraints() { return Promise.resolve(); }
  stop() { this.readyState = 'ended'; }
  addEventListener() { /* the call watches its microphone; nothing here ends it */ }
  removeEventListener() { /* see above */ }
}
const streamOf = (...tracks: FakeTrack[]) => ({
  getTracks: () => tracks,
  getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
  getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
}) as unknown as MediaStream;

interface Wrapped { kind: 'audio'; mediaStreamTrack: FakeTrack; isMuted: boolean; mute: () => Promise<void>; unmute: () => Promise<void> }

function makeFakeRoom() {
  const wrap = (t: FakeTrack): Wrapped => {
    const w: Wrapped = {
      kind: 'audio', mediaStreamTrack: t, isMuted: false,
      mute: async () => { t.enabled = false; w.isMuted = true; },
      unmute: async () => { t.enabled = true; w.isMuted = false; },
    };
    return w;
  };
  const connect = { hold: null as Promise<void> | null };
  let micPub: { isMuted: boolean; track: Wrapped } | null = null;
  const published: FakeTrack[] = [];
  const local = {
    identity: 'me', name: 'Me', isSpeaking: false,
    publishTrack: vi.fn(async (given: FakeTrack | Wrapped, opts?: { source?: string }) => {
      const wrapper = 'mediaStreamTrack' in given ? (given as Wrapped) : null;
      const t = wrapper ? wrapper.mediaStreamTrack : (given as FakeTrack);
      published.push(t);
      if (opts?.source === 'microphone') {
        const track = wrapper ?? wrap(t);
        micPub = { get isMuted() { return track.isMuted; }, track };
        return { track };
      }
      return {};
    }),
    unpublishTrack: vi.fn(async () => undefined),
    getTrackPublication: (source: string) => (source === 'microphone' ? micPub : undefined),
    getTrackPublications: () => [],
  };
  const room = {
    connect: vi.fn(async () => { if (connect.hold) await connect.hold; }),
    disconnect: vi.fn(async () => undefined),
    on: vi.fn(() => room),
    off: vi.fn(() => room),
    localParticipant: local,
    remoteParticipants: new Map(),
    canPlaybackAudio: true,
    startAudio: vi.fn(async () => undefined),
  };
  return { room, local, wrap, published, connect };
}

const PASS = { ok: true as const, pass: { token: 'tkn', url: 'wss://engine.example' } };

function makeRig() {
  const fake = makeFakeRoom();
  const mic = new FakeTrack('audio');
  return {
    fake, mic,
    requestPass: vi.fn(async () => PASS),
    acquireMic: vi.fn(async () => streamOf(mic)),
    openCamera: vi.fn(async () => streamOf(new FakeTrack('video'))),
    createRoom: vi.fn(() => fake.room as unknown as CallRoom),
  };
}
type Rig = ReturnType<typeof makeRig>;

const mount = (rig: Rig) => renderHook(() => useCall({
  signedIn: true, requestPass: rig.requestPass, acquireMic: rig.acquireMic, openCamera: rig.openCamera, createRoom: rig.createRoom, wrapMicTrack: rig.fake.wrap as never,
} as never));
const refuse = () => Object.assign(new Error('x'), { name: 'NotAllowedError' });
const tick = (n = 5) => act(async () => { for (let i = 0; i < n; i++) await Promise.resolve(); });

beforeEach(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  resetMicOwnerForTests();
});
afterEach(() => { vi.useRealTimers(); });

describe('D84: openJoinMic, its four outcomes', () => {
  const session = (muted: boolean) => ({ muted } as unknown as Session);

  it('opened: the browser allowed it, and the session holds the stream and this call\'s copy', async () => {
    const mic = new FakeTrack('audio');
    const mine = session(false);
    expect(await openJoinMic(mine, async () => streamOf(mic), { micOptional: true })).toBe('opened');
    expect(mine.micStream).toBeDefined();
    expect(mine.clone).toBe(mic.clones[0]);
  });

  it('none: muted and not allowed yet, so nothing is opened and the browser asks nothing', async () => {
    const acquire = vi.fn(async () => streamOf(new FakeTrack('audio')));
    const mine = session(true);
    expect(await openJoinMic(mine, acquire, { micOptional: true })).toBe('none');
    expect(acquire).not.toHaveBeenCalled();
    expect(mine.clone).toBeUndefined();
  });

  it('a join that starts by itself asks nothing, though the microphone is wanted; once allowed it opens', async () => {
    const acquire = vi.fn(async () => streamOf(new FakeTrack('audio')));
    expect(await openJoinMic(session(false), acquire, { micOptional: true, unpressed: true })).toBe('none');
    expect(acquire).not.toHaveBeenCalled();
    const restore = allowMicrophone();
    try {
      expect(await openJoinMic(session(false), acquire, { micOptional: true, unpressed: true })).toBe('opened');
    } finally { restore(); }
  });

  it('muted but already allowed: it opens (the browser asks nothing then)', async () => {
    const restore = allowMicrophone();
    try {
      const mic = new FakeTrack('audio');
      expect(await openJoinMic(session(true), async () => streamOf(mic), { micOptional: true })).toBe('opened');
    } finally { restore(); }
  });

  it('none when refused or with no audio track and the join may go without; refused when it may not', async () => {
    const refused = async () => { throw refuse(); };
    expect(await openJoinMic(session(false), refused, { micOptional: true })).toBe('none');
    expect(await openJoinMic(session(false), refused)).toBe('refused');
    const silent = async () => streamOf();
    expect(await openJoinMic(session(false), silent, { micOptional: true })).toBe('none');
    expect(await openJoinMic(session(false), silent)).toBe('refused');
  });
});

describe('D84: a join without a microphone', () => {
  it('muted and not allowed: no microphone is opened, nothing is published for it, and the call is reached muted', async () => {
    const rig = makeRig();
    const hook = mount(rig);
    await act(async () => { await hook.result.current.join('chat-1', { muted: true, micOptional: true }); });
    expect(hook.result.current.status).toBe('in-call');
    expect(rig.acquireMic).not.toHaveBeenCalled();
    expect(rig.fake.local.publishTrack).not.toHaveBeenCalled();
    expect(hook.result.current.muted).toBe(true);
    expect(hook.result.current.tiles.find((t) => t.isLocal)?.micMuted).toBe(true);
  });

  it('refused and wanted: in the call and muted, with nothing published', async () => {
    const rig = makeRig();
    rig.acquireMic.mockRejectedValueOnce(refuse());
    const hook = mount(rig);
    await act(async () => { await hook.result.current.join('chat-1', { muted: false, micOptional: true }); });
    expect(rig.acquireMic).toHaveBeenCalledTimes(1);
    expect(hook.result.current.status).toBe('in-call');
    expect(hook.result.current.muted).toBe(true);
    expect(rig.fake.local.publishTrack).not.toHaveBeenCalled();
  });

  it('control: without micOptional a refusal still fails the join with mic_refused', async () => {
    const rig = makeRig();
    rig.acquireMic.mockRejectedValueOnce(refuse());
    const hook = mount(rig);
    await act(async () => { await hook.result.current.join('chat-1', { muted: false }); });
    expect(hook.result.current.status).toBe('failed');
    expect(hook.result.current.failure).toBe('mic_refused');
  });

  it('Unmute in such a call opens the microphone, publishes it, and the person is unmuted', async () => {
    const rig = makeRig();
    const hook = mount(rig);
    await act(async () => { await hook.result.current.join('chat-1', { muted: true, micOptional: true }); });
    await act(async () => { await hook.result.current.toggleMute(); });
    expect(rig.acquireMic).toHaveBeenCalledTimes(1);
    expect(rig.fake.local.publishTrack).toHaveBeenCalledTimes(1);
    expect(hook.result.current.muted).toBe(false);
    expect(hook.result.current.deviceError).toBeNull();
    expect(hook.result.current.status).toBe('in-call');
  });

  it('Unmute refused there: still in the call, muted, and deviceError says mic-off', async () => {
    const rig = makeRig();
    const hook = mount(rig);
    await act(async () => { await hook.result.current.join('chat-1', { muted: true, micOptional: true }); });
    rig.acquireMic.mockRejectedValueOnce(refuse());
    await act(async () => { await hook.result.current.toggleMute(); });
    expect(hook.result.current.status).toBe('in-call');
    expect(hook.result.current.muted).toBe(true);
    expect(hook.result.current.deviceError).toBe('mic-off');
    expect(rig.fake.local.publishTrack).not.toHaveBeenCalled();
  });

  it('Unmute pressed while the call connects: it opens the microphone once the call is reached', async () => {
    const rig = makeRig();
    let release!: () => void;
    rig.fake.connect.hold = new Promise<void>((r) => { release = r; });
    const hook = mount(rig);
    let joining!: Promise<void>;
    act(() => { joining = hook.result.current.join('chat-1', { muted: true, micOptional: true }); });
    await tick(12);
    expect(hook.result.current.status).toBe('joining');
    await act(async () => { await hook.result.current.toggleMute(); });
    expect(rig.acquireMic).not.toHaveBeenCalled();
    await act(async () => { release(); await joining; });
    await tick(12);
    expect(hook.result.current.status).toBe('in-call');
    expect(rig.acquireMic).toHaveBeenCalledTimes(1);
    expect(rig.fake.local.publishTrack).toHaveBeenCalledTimes(1);
    expect(hook.result.current.muted).toBe(false);
  });

  it('Leave while the browser asks: the late microphone is stopped and never published', async () => {
    const rig = makeRig();
    const hook = mount(rig);
    await act(async () => { await hook.result.current.join('chat-1', { muted: true, micOptional: true }); });
    let answer!: (s: MediaStream) => void;
    rig.acquireMic.mockReturnValueOnce(new Promise<MediaStream>((r) => { answer = r; }));
    act(() => { void hook.result.current.toggleMute(); });
    await tick(8);
    await act(async () => { await hook.result.current.leave(); });
    await act(async () => { answer(streamOf(rig.mic)); });
    await tick(12);
    expect(rig.mic.readyState).toBe('ended');
    expect(rig.mic.clones.every((c) => c.readyState === 'ended')).toBe(true);
    expect(rig.fake.local.publishTrack).not.toHaveBeenCalled();
  });

  it('a Rejoin in the same chat may go without a microphone too; another chat may not', async () => {
    const rig = makeRig();
    const hook = mount(rig);
    await act(async () => { await hook.result.current.join('chat-1', { muted: true, micOptional: true }); });
    await act(async () => { await hook.result.current.leave(); });
    rig.acquireMic.mockRejectedValue(refuse());
    await act(async () => { await hook.result.current.join('chat-1'); });
    expect(hook.result.current.status).toBe('in-call');
    expect(hook.result.current.muted).toBe(true);
    await act(async () => { await hook.result.current.leave(); });
    await act(async () => { await hook.result.current.join('chat-2'); });
    expect(hook.result.current.status).toBe('failed');
    expect(hook.result.current.failure).toBe('mic_refused');
  });
});

describe('D84: a person who sends no microphone', () => {
  it('tilesOf shows a remote person without a microphone as muted, and one with a live microphone as not', () => {
    const none = { getTrackPublication: () => undefined, isSpeaking: false };
    const live = { getTrackPublication: (s: string) => (s === 'microphone' ? { isMuted: false } : undefined), isSpeaking: false };
    const room = {
      localParticipant: { ...none, identity: 'me', name: 'Me' },
      remoteParticipants: new Map([['a', { ...none, identity: 'a', name: 'Grace' }], ['b', { ...live, identity: 'b', name: 'Noor' }]]),
    } as unknown as Parameters<typeof tilesOf>[0];
    const tiles = tilesOf(room, false);
    expect(tiles.find((t) => t.identity === 'a')?.micMuted).toBe(true);
    expect(tiles.find((t) => t.identity === 'b')?.micMuted).toBe(false);
  });
});
