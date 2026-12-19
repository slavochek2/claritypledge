/**
 * P1777 D1: choosing the microphone, camera and speaker. Pins the spec's invariants:
 * a remembered device is a wish (ideal, then the default), a switch by hand is exact with no fallback, the one microphone
 * of the tab moves for every consumer together, a mute and a camera that is off survive a switch, and a failed switch
 * keeps the old device. Fakes: tracks with a device id, a fake room (copied from p1688-use-call.test.ts), a stubbed
 * getUserMedia. The REAL mic-owner and call-devices run.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { RoomEvent } from 'livekit-client';
import { useCall, type CallRoom } from '@/lib/calls/use-call';
import { CALL_CAMERA_CONSTRAINTS } from '@/lib/calls/call-engine';
import { acquireMic, onMicSwitch, resetMicOwnerForTests, switchMic } from '@/lib/audio/mic-owner';
import { useFollowMicSwitch } from '@/app/contexts/room-capture-switch';
import { useHeldMedia } from '@/app/contexts/use-held-media';
import {
  exactConstraints, listDevices, openWithWish, preferredDevice, rememberDevice, selectedId, speakerSelectable,
} from '@/lib/calls/call-devices';

class FakeTrack {
  enabled = true;
  readyState: 'live' | 'ended' = 'live';
  onended: (() => void) | null = null;
  stops = 0;
  clones: FakeTrack[] = [];
  private listeners = new Map<string, Set<() => void>>();
  constructor(readonly kind: 'audio' | 'video', readonly deviceId = 'dev', readonly parent: FakeTrack | null = null) {}
  clone() {
    const c = new FakeTrack(this.kind, this.deviceId, this);
    c.enabled = this.enabled;
    this.clones.push(c);
    return c;
  }
  getSettings() {
    return { deviceId: this.deviceId };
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

class FakeStream {
  constructor(private tracks: FakeTrack[] = []) {}
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks.filter((t) => t.kind === 'audio'); }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === 'video'); }
}
const streamOf = (...t: FakeTrack[]) => new FakeStream(t) as unknown as MediaStream;
const tracksOf = (s: MediaStream) => s.getTracks() as unknown as FakeTrack[];

let getUserMedia: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  resetMicOwnerForTests();
  vi.stubGlobal('MediaStream', FakeStream);
  getUserMedia = vi.fn(async () => streamOf(new FakeTrack('audio')));
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetMicOwnerForTests();
  localStorage.clear();
});

// P1857 D59: asked for as `exact`, then without it: an `ideal` can be answered with another device and no error.
describe('P1777 openWithWish: a remembered device is a wish', () => {
  it('nothing remembered: one plain request', async () => {
    await openWithWish('mic');
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
  });

  it('remembered: asks for it as ideal, and when that fails once more with no device id (joins on the default)', async () => {
    rememberDevice('mic', 'unplugged');
    const fallback = streamOf(new FakeTrack('audio', 'default-mic'));
    getUserMedia.mockRejectedValueOnce(new DOMException('gone', 'OverconstrainedError')).mockResolvedValueOnce(fallback);
    const stream = await openWithWish('mic');
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia.mock.calls[0]![0]).toEqual({ audio: { deviceId: { exact: 'unplugged' } } });
    expect(getUserMedia.mock.calls[1]![0]).toEqual({ audio: true });
    expect(JSON.stringify(getUserMedia.mock.calls[1]![0])).not.toContain('deviceId');
    expect(stream).toBe(fallback);
  });

  it('remembered and present: a single request, for exactly that device (P1857 D59)', async () => {
    rememberDevice('mic', 'here');
    await openWithWish('mic');
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia.mock.calls[0]![0]).toEqual({ audio: { deviceId: { exact: 'here' } } });
  });

  it('the camera keeps its size limits in both attempts', async () => {
    rememberDevice('cam', 'cam-old');
    getUserMedia.mockRejectedValueOnce(new Error('gone')).mockResolvedValueOnce(streamOf(new FakeTrack('video')));
    await openWithWish('cam', CALL_CAMERA_CONSTRAINTS);
    expect(getUserMedia.mock.calls[0]![0]).toEqual({ video: { ...CALL_CAMERA_CONSTRAINTS, deviceId: { exact: 'cam-old' } } });
    expect(getUserMedia.mock.calls[1]![0]).toEqual({ video: CALL_CAMERA_CONSTRAINTS });
  });

  it('a refused permission fails both attempts and rejects', async () => {
    rememberDevice('mic', 'x');
    getUserMedia.mockRejectedValue(new DOMException('no', 'NotAllowedError'));
    await expect(openWithWish('mic')).rejects.toBeTruthy();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('exactConstraints asks for exactly that device', () => {
    expect(exactConstraints('abc')).toEqual({ deviceId: { exact: 'abc' } });
  });

  it('acquireMic uses the wish and survives a stale remembered id', async () => {
    rememberDevice('mic', 'stale');
    getUserMedia.mockRejectedValueOnce(new Error('gone'));
    const s = await acquireMic();
    expect(tracksOf(s)).toHaveLength(1);
    expect(getUserMedia.mock.calls[0]![0]).toEqual({ audio: { deviceId: { exact: 'stale' } } });
    expect(getUserMedia.mock.calls[1]![0]).toEqual({ audio: true });
  });
});

describe('P1777 listDevices, selectedId, speakerSelectable', () => {
  const info = (kind: string, deviceId: string, label: string) => ({ kind, deviceId, label }) as MediaDeviceInfo;
  afterEach(() => {
    delete (HTMLMediaElement.prototype as { setSinkId?: unknown }).setSinkId;
  });

  it('drops the default and communications duplicates, marks named kinds, and leaves speakers out without setSinkId', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { enumerateDevices: async () => [
        info('audioinput', 'default', 'Default'), info('audioinput', 'm1', 'Mic One'), info('audioinput', 'm2', 'Mic Two'),
        info('videoinput', 'c1', ''), info('audiooutput', 's1', 'Speaker One'),
      ] },
    });
    expect(speakerSelectable()).toBe(false);
    const l = await listDevices();
    expect(l.mic.map((o) => o.deviceId)).toEqual(['m1', 'm2']);
    expect(l.speaker).toEqual([]);
    expect(l.named).toEqual({ mic: true, cam: false });
    expect(l.cam[0]!.label).toBe('Camera 1');
    (HTMLMediaElement.prototype as { setSinkId?: unknown }).setSinkId = () => Promise.resolve();
    expect(speakerSelectable()).toBe(true);
    expect((await listDevices()).speaker.map((o) => o.deviceId)).toEqual(['s1']);
  });

  it('selectedId prefers the device in use, then the remembered one, then the first', () => {
    const o = [{ deviceId: 'a', label: 'A' }, { deviceId: 'b', label: 'B' }];
    expect(selectedId(o, 'b', 'a')).toBe('b');
    expect(selectedId(o, null, 'b')).toBe('b');
    expect(selectedId(o, 'gone', 'gone2')).toBe('a');
  });
});

describe('P1777 switchMic (mic-owner)', () => {
  it('asks for exactly that device; a refusal returns false, tells nobody and changes no preference', async () => {
    rememberDevice('mic', 'old');
    const listener = vi.fn(() => true);
    onMicSwitch(listener);
    getUserMedia.mockRejectedValueOnce(new Error('missing'));
    expect(await switchMic('new')).toBe(false);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'new' } } });
    expect(listener).not.toHaveBeenCalled();
    expect(preferredDevice('mic')).toBe('old');
  });

  it('every listener gets its own copy, the opening itself is stopped, and the choice is remembered', async () => {
    const source = new FakeTrack('audio', 'new');
    getUserMedia.mockResolvedValueOnce(streamOf(source));
    const got: MediaStream[] = [];
    onMicSwitch((take) => { got.push(take()); return true; });
    onMicSwitch((take) => { got.push(take()); return true; });
    expect(await switchMic('new')).toBe(true);
    expect(got).toHaveLength(2);
    expect(got[0]).not.toBe(got[1]);
    for (const s of got) {
      const t = tracksOf(s)[0]!;
      expect(t.parent).toBe(source);
      expect(t.readyState).toBe('live');
    }
    expect(source.readyState).toBe('ended');
    expect(preferredDevice('mic')).toBe('new');
  });

  it('with no consumer only the choice is remembered', async () => {
    expect(await switchMic('solo')).toBe(true);
    expect(preferredDevice('mic')).toBe('solo');
  });

  it('a listener that cannot move: false, and the choice is not remembered', async () => {
    rememberDevice('mic', 'old');
    onMicSwitch((take) => { take(); return false; });
    onMicSwitch(() => true);
    expect(await switchMic('new')).toBe(false);
    expect(preferredDevice('mic')).toBe('old');
  });

  it('a follower (the transcript) moves only after the call took the switch', async () => {
    const order: string[] = [];
    onMicSwitch(() => { order.push('follow'); return true; }, { follow: true });
    onMicSwitch(async () => { await Promise.resolve(); order.push('call'); return true; });
    expect(await switchMic('new')).toBe(true);
    expect(order).toEqual(['call', 'follow']);
  });

  it('a refused call switch never moves the follower: the whole tab stays on the old microphone', async () => {
    rememberDevice('mic', 'old');
    const follow = vi.fn(() => true);
    onMicSwitch(follow, { follow: true });
    onMicSwitch(() => false);
    expect(await switchMic('new')).toBe(false);
    expect(follow).not.toHaveBeenCalled();
    expect(preferredDevice('mic')).toBe('old');
  });

  it('a listener that throws counts as a refusal', async () => {
    onMicSwitch(() => { throw new Error('boom'); });
    expect(await switchMic('new')).toBe(false);
    expect(preferredDevice('mic')).toBeNull();
  });

  it('acquireMic after a switch copies the NEW device, not the old one still being let go', async () => {
    const oldSource = new FakeTrack('audio', 'old');
    getUserMedia.mockResolvedValueOnce(streamOf(oldSource));
    await acquireMic(); // the call's copy on the old device stays live
    const newSource = new FakeTrack('audio', 'new');
    getUserMedia.mockResolvedValueOnce(streamOf(newSource));
    let kept: MediaStream | null = null;
    onMicSwitch((take) => { kept = take(); return true; });
    expect(await switchMic('new')).toBe(true);
    expect(oldSource.readyState).toBe('live');
    const next = await acquireMic();
    expect(tracksOf(next)[0]!.deviceId).toBe('new');
    expect(tracksOf(next)[0]!.parent).toBe(tracksOf(kept!)[0]!);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });
});

// ---- use-call: in-call switches --------------------------------------------------------------------------------
type Handler = (...args: unknown[]) => void;

function makeFakeRoom() {
  const handlers = new Map<string, Set<Handler>>();
  const published: { kind: string; track: { mediaStreamTrack: FakeTrack } }[] = [];
  let micPub: { isMuted: boolean; track: Record<string, unknown> } | null = null;
  const camOn = { value: false };
  const camPub = { isMuted: false, track: { replaceTrack: vi.fn(async (_t: FakeTrack, _s?: boolean) => undefined) } };
  const wrap = (t: FakeTrack) => {
    const w = {
      kind: 'audio', mediaStreamTrack: t, isMuted: false,
      mute: vi.fn(async () => { t.enabled = false; w.isMuted = true; }),
      unmute: vi.fn(async () => { t.enabled = true; w.isMuted = false; }),
      replaceTrack: vi.fn(async (_n: FakeTrack, _s?: boolean) => undefined),
    };
    return w;
  };
  const local = {
    identity: 'me', name: 'Me', isSpeaking: false,
    publishTrack: vi.fn(async (given: FakeTrack | ReturnType<typeof wrap>, opts?: { source?: string }) => {
      const wrapper = 'mediaStreamTrack' in given ? given : null;
      const t = wrapper ? wrapper.mediaStreamTrack : (given as FakeTrack);
      published.push({ kind: t.kind, track: { mediaStreamTrack: t } });
      if (opts?.source === 'microphone') {
        if (wrapper) {
          micPub = { get isMuted() { return wrapper.isMuted; }, track: wrapper as unknown as Record<string, unknown> };
          return { track: wrapper };
        }
        const pub = {
          isMuted: false,
          track: {
            mute: vi.fn(async () => { t.enabled = false; pub.isMuted = true; }),
            unmute: vi.fn(async () => { t.enabled = true; pub.isMuted = false; }),
            replaceTrack: vi.fn(async (_n: FakeTrack, _s?: boolean) => undefined),
          } as Record<string, unknown>,
        };
        micPub = pub;
        return { track: pub.track };
      }
      return {};
    }),
    unpublishTrack: vi.fn(async () => undefined),
    getTrackPublication: (source: string) => (source === 'microphone' ? micPub : source === 'camera' && camOn.value ? camPub : undefined),
    getTrackPublications: () => [...published],
  };
  const room = {
    connect: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => undefined),
    on: vi.fn((ev: string, fn: Handler) => { if (!handlers.has(ev)) handlers.set(ev, new Set()); handlers.get(ev)!.add(fn); return room; }),
    off: vi.fn((ev: string, fn: Handler) => { handlers.get(ev)?.delete(fn); return room; }),
    localParticipant: local, remoteParticipants: new Map(), canPlaybackAudio: true, startAudio: vi.fn(async () => undefined),
  };
  return {
    room, local, wrap, camPub, camOn,
    micTrack: () => micPub!.track as { replaceTrack: ReturnType<typeof vi.fn> },
    emit: (ev: string, ...args: unknown[]) => handlers.get(ev)?.forEach((fn) => fn(...args)),
  };
}

const PASS = { ok: true as const, pass: { token: 'tkn', url: 'wss://engine.example', callId: 'c' } };

function makeRig() {
  const fake = makeFakeRoom();
  const mic = new FakeTrack('audio', 'mic-old');
  const cameras: FakeTrack[] = [];
  return {
    fake, mic, cameras,
    openCamera: vi.fn(async () => { const c = new FakeTrack('video', 'cam-old'); cameras.push(c); fake.camOn.value = true; return streamOf(c); }),
    acquireMic: vi.fn(async () => streamOf(mic)),
  };
}
type Rig = ReturnType<typeof makeRig>;

function mount(rig: Rig) {
  return renderHook(() => useCall({
    signedIn: true,
    requestPass: vi.fn(async () => PASS) as never,
    acquireMic: rig.acquireMic,
    openCamera: rig.openCamera,
    createRoom: (() => rig.fake.room as unknown as CallRoom) as never,
    wrapMicTrack: rig.fake.wrap as never,
  }));
}

async function joined(rig: Rig, opts?: { muted?: boolean }) {
  const hook = mount(rig);
  await act(async () => { await hook.result.current.join('chat-1', opts); });
  expect(hook.result.current.status).toBe('in-call');
  return hook;
}

/** The track the call published: the first publishTrack argument, raw clone or the engine wrapper around it. */
const publishedClone = (rig: Rig): FakeTrack => {
  const given = rig.fake.local.publishTrack.mock.calls[0]![0] as FakeTrack | { mediaStreamTrack: FakeTrack };
  return 'mediaStreamTrack' in given ? given.mediaStreamTrack : given;
};

describe('P1777 use-call: switching the microphone during a call', () => {
  it('replaces the published track in place, lets go of the old clone and micStream, remembers the device', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const oldClone = publishedClone(rig);
    const source = new FakeTrack('audio', 'mic-new');
    getUserMedia.mockResolvedValueOnce(streamOf(source));
    let ok = false;
    await act(async () => { ok = await switchMic('mic-new'); });
    expect(ok).toBe(true);
    const replace = rig.fake.micTrack().replaceTrack;
    expect(replace).toHaveBeenCalledTimes(1);
    const fresh = replace.mock.calls[0]![0] as FakeTrack;
    expect(fresh).not.toBe(oldClone);
    expect(fresh.deviceId).toBe('mic-new');
    expect(fresh.readyState).toBe('live');
    expect(oldClone.readyState).toBe('ended');
    expect(rig.mic.readyState).toBe('ended'); // the old micStream's track
    expect(hook.result.current.deviceInUse('mic')).toBe('mic-new');
    expect(hook.result.current.deviceError).toBeNull();
    expect(preferredDevice('mic')).toBe('mic-new');
    expect(source.readyState).toBe('ended'); // the opening itself
  });

  it('a muted person stays muted: the new track is off and the state still says muted', async () => {
    const rig = makeRig();
    const hook = await joined(rig, { muted: true });
    expect(hook.result.current.muted).toBe(true);
    getUserMedia.mockResolvedValueOnce(streamOf(new FakeTrack('audio', 'mic-new')));
    await act(async () => { await switchMic('mic-new'); });
    const fresh = rig.fake.micTrack().replaceTrack.mock.calls[0]![0] as FakeTrack;
    expect(fresh.enabled).toBe(false);
    expect(hook.result.current.muted).toBe(true);
  });

  it('an unmuted person stays unmuted (the new track is on)', async () => {
    const rig = makeRig();
    await joined(rig);
    getUserMedia.mockResolvedValueOnce(streamOf(new FakeTrack('audio', 'mic-new')));
    await act(async () => { await switchMic('mic-new'); });
    expect((rig.fake.micTrack().replaceTrack.mock.calls[0]![0] as FakeTrack).enabled).toBe(true);
  });

  it('replaceTrack rejecting keeps the old clone live and current, reports mic, and remembers nothing', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const oldClone = publishedClone(rig);
    rig.fake.micTrack().replaceTrack.mockRejectedValueOnce(new Error('swap failed'));
    const source = new FakeTrack('audio', 'mic-new');
    getUserMedia.mockResolvedValueOnce(streamOf(source));
    let ok = true;
    await act(async () => { ok = await switchMic('mic-new'); });
    expect(ok).toBe(false);
    expect(oldClone.readyState).toBe('live');
    expect(rig.mic.readyState).toBe('live');
    expect(hook.result.current.deviceInUse('mic')).toBe('mic-old'); // still s.clone
    expect(hook.result.current.deviceError).toBe('mic');
    expect(preferredDevice('mic')).toBeNull();
    const tried = rig.fake.micTrack().replaceTrack.mock.calls[0]![0] as FakeTrack;
    expect(tried.readyState).toBe('ended'); // the copy made for the failed swap is let go
  });

  it('Leave while the swap is pending: the new microphone copy is let go, not left open on the ended call', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    let finish: () => void = () => undefined;
    rig.fake.micTrack().replaceTrack.mockImplementationOnce(() => new Promise<void>((r) => { finish = r; }));
    getUserMedia.mockResolvedValueOnce(streamOf(new FakeTrack('audio', 'mic-new')));
    let switching: Promise<boolean> = Promise.resolve(true);
    await act(async () => { switching = switchMic('mic-new'); await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { await hook.result.current.leave(); });
    let ok = true;
    await act(async () => { finish(); ok = await switching; });
    expect(ok).toBe(false);
    const tried = rig.fake.micTrack().replaceTrack.mock.calls[0]![0] as FakeTrack;
    expect(tried.readyState).toBe('ended');
  });

    it('a chosen microphone that will not open: the call notice says so and nothing changes', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    getUserMedia.mockRejectedValueOnce(new Error('gone'));
    let ok = true;
    await act(async () => { ok = await hook.result.current.switchMic('mic-gone'); });
    expect(ok).toBe(false);
    expect(hook.result.current.deviceError).toBe('mic');
    expect(rig.fake.micTrack().replaceTrack).not.toHaveBeenCalled();
    expect(preferredDevice('mic')).toBeNull();
  });

    it('a microphone that was lost is replaced by the switch: micLost goes false', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => { publishedClone(rig).emit('ended'); });
    expect(hook.result.current.micLost).toBe(true);
    getUserMedia.mockResolvedValueOnce(streamOf(new FakeTrack('audio', 'mic-new')));
    await act(async () => { await switchMic('mic-new'); });
    expect(hook.result.current.micLost).toBe(false);
  });

  it('while no call is up nothing moves, and the choice is remembered for the next opening', async () => {
    const rig = makeRig();
    mount(rig);
    getUserMedia.mockResolvedValueOnce(streamOf(new FakeTrack('audio', 'mic-new')));
    let ok = false;
    await act(async () => { ok = await switchMic('mic-new'); });
    expect(ok).toBe(true);
    expect(preferredDevice('mic')).toBe('mic-new');
  });
});

describe('P1777 use-call: switching the camera', () => {
  it('camera off: only remembers, never opens a camera, stays off', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    let ok = false;
    await act(async () => { ok = await hook.result.current.switchCamera('cam-2'); });
    expect(ok).toBe(true);
    expect(preferredDevice('cam')).toBe('cam-2');
    expect(rig.openCamera).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(hook.result.current.cameraOn).toBe(false);
  });

  it('Leave while the camera swap is pending: the new camera is stopped', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => { await hook.result.current.toggleCamera(); });
    let finish: () => void = () => undefined;
    rig.fake.camPub.track.replaceTrack.mockImplementationOnce(() => new Promise<undefined>((r) => { finish = () => r(undefined); }));
    const next = new FakeTrack('video', 'cam-2');
    getUserMedia.mockResolvedValueOnce(streamOf(next));
    let switching: Promise<boolean> = Promise.resolve(true);
    await act(async () => { switching = hook.result.current.switchCamera('cam-2'); await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { await hook.result.current.leave(); });
    // At once, not when the swap is done: the camera light must not outlive the call.
    expect([next, ...next.clones].map((t) => t.readyState)).toEqual(['ended', 'ended']);
    await act(async () => { finish(); await switching; });
    expect(next.readyState).toBe('ended');
  });

    it('camera on: opens exactly that camera, swaps the published video, stops the old track', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => { await hook.result.current.toggleCamera(); });
    expect(hook.result.current.cameraOn).toBe(true);
    const oldCam = rig.cameras[0]!;
    const next = new FakeTrack('video', 'cam-2');
    getUserMedia.mockResolvedValueOnce(streamOf(next));
    let ok = false;
    await act(async () => { ok = await hook.result.current.switchCamera('cam-2'); });
    expect(ok).toBe(true);
    expect(getUserMedia).toHaveBeenCalledWith({ video: { ...CALL_CAMERA_CONSTRAINTS, deviceId: { exact: 'cam-2' } } });
    // P1799 §2: the call sends a copy of the new camera, held at the call's size.
    expect(next.clones).toHaveLength(1);
    expect(rig.fake.camPub.track.replaceTrack).toHaveBeenCalledWith(next.clones[0], true);
    expect(oldCam.readyState).toBe('ended');
    expect(next.readyState).toBe('live');
    expect(hook.result.current.cameraOn).toBe(true);
    expect(hook.result.current.deviceInUse('cam')).toBe('cam-2');
    expect(preferredDevice('cam')).toBe('cam-2');
    expect(hook.result.current.deviceError).toBeNull();
  });

  it('an open failure keeps the old track and reports cam; nothing is remembered', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => { await hook.result.current.toggleCamera(); });
    getUserMedia.mockRejectedValueOnce(new Error('missing'));
    let ok = true;
    await act(async () => { ok = await hook.result.current.switchCamera('cam-2'); });
    expect(ok).toBe(false);
    expect(rig.cameras[0]!.readyState).toBe('live');
    expect(rig.fake.camPub.track.replaceTrack).not.toHaveBeenCalled();
    expect(hook.result.current.deviceError).toBe('cam');
    expect(hook.result.current.deviceInUse('cam')).toBe('cam-old');
    expect(preferredDevice('cam')).toBeNull();
  });

  describe('P1857 R4: a phone that holds one camera at a time', () => {
    const busy = () => new DOMException('in use', 'NotReadableError');
    /** Opens only while no other camera is on, as the phone does. */
    async function phone(refuse: string[] = []) {
      const rig = makeRig();
      const hook = await joined(rig);
      await act(async () => { await hook.result.current.toggleCamera(); });
      const opened: FakeTrack[] = [];
      const on = () => [...rig.cameras, ...rig.cameras.flatMap((c) => c.clones), ...opened, ...opened.flatMap((c) => c.clones)].some((t) => t.readyState === 'live');
      getUserMedia.mockImplementation(async ({ video }: { video: { deviceId: { exact: string } } }) => {
        const id = video.deviceId.exact;
        if (on() || refuse.includes(id)) throw busy();
        const t = new FakeTrack('video', id);
        opened.push(t);
        return streamOf(t);
      });
      return { rig, hook, opened };
    }

    it('lets the old camera go, then opens the chosen one', async () => {
      const { rig, hook, opened } = await phone();
      let ok = false;
      await act(async () => { ok = await hook.result.current.switchCamera('cam-2'); });
      expect(ok).toBe(true);
      expect(rig.cameras[0]!.readyState).toBe('ended');
      expect(rig.fake.camPub.track.replaceTrack).toHaveBeenLastCalledWith(opened[0]!.clones[0], true);
      expect(hook.result.current.deviceInUse('cam')).toBe('cam-2');
      expect(preferredDevice('cam')).toBe('cam-2');
      expect(hook.result.current.deviceError).toBeNull();
      expect(hook.result.current.cameraOn).toBe(true);
    });

    it('the chosen one still fails: the one before comes back, and it says so', async () => {
      const { hook, opened } = await phone(['cam-2']);
      let ok = true;
      await act(async () => { ok = await hook.result.current.switchCamera('cam-2'); });
      expect(ok).toBe(false);
      expect(opened.map((t) => [t.deviceId, t.readyState])).toEqual([['cam-old', 'live']]);
      expect(hook.result.current.deviceInUse('cam')).toBe('cam-old');
      expect(hook.result.current.cameraOn).toBe(true);
      expect(hook.result.current.deviceError).toBe('cam');
      expect(preferredDevice('cam')).toBeNull();
    });

    it('neither opens: the camera is off, not a frozen picture', async () => {
      const { hook } = await phone(['cam-2', 'cam-old']);
      await act(async () => { await hook.result.current.switchCamera('cam-2'); });
      expect(hook.result.current.cameraOn).toBe(false);
      expect(hook.result.current.deviceInUse('cam')).toBeNull();
      expect(hook.result.current.deviceError).toBe('cam');
    });

    it('Leave while the chosen camera opens: it is stopped', async () => {
      const { hook } = await phone();
      const late = new FakeTrack('video', 'cam-2');
      let finish: () => void = () => undefined;
      getUserMedia.mockReset().mockRejectedValueOnce(busy()).mockImplementationOnce(() => new Promise((r) => { finish = () => r(streamOf(late)); }));
      let switching: Promise<boolean> = Promise.resolve(true);
      await act(async () => { switching = hook.result.current.switchCamera('cam-2'); await new Promise((r) => setTimeout(r, 0)); });
      await act(async () => { await hook.result.current.leave(); });
      await act(async () => { finish(); await switching; });
      expect(late.readyState).toBe('ended');
      expect(getUserMedia).toHaveBeenCalledTimes(2);
    });
  });

  it('a swap that fails stops the new track and keeps the old one', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    await act(async () => { await hook.result.current.toggleCamera(); });
    rig.fake.camPub.track.replaceTrack.mockRejectedValueOnce(new Error('x'));
    const next = new FakeTrack('video', 'cam-2');
    getUserMedia.mockResolvedValueOnce(streamOf(next));
    await act(async () => { await hook.result.current.switchCamera('cam-2'); });
    expect(next.readyState).toBe('ended');
    expect(rig.cameras[0]!.readyState).toBe('live');
    expect(hook.result.current.deviceError).toBe('cam');
  });
});

describe('P1857 R4: switching the camera while it rings, on a phone that holds one camera at a time', () => {
  async function ringing() {
    const hook = renderHook(() => useHeldMedia({ current: null }, { current: 1 }));
    const old = new FakeTrack('video', 'cam-old');
    await act(async () => { hook.result.current.heldCam.current = streamOf(old); hook.result.current.wantVideo.current = true; });
    return { hook, old };
  }
  const busy = () => new DOMException('in use', 'NotReadableError');

  it('lets the old one go, then shows the chosen one', async () => {
    const { hook, old } = await ringing();
    const next = streamOf(new FakeTrack('video', 'cam-2'));
    getUserMedia.mockRejectedValueOnce(busy()).mockImplementationOnce(async () => { expect(old.readyState).toBe('ended'); return next; });
    let ok = false;
    await act(async () => { ok = await hook.result.current.switchPreCamera('cam-2'); });
    expect(ok).toBe(true);
    expect(hook.result.current.preview).toBe(next);
    expect(preferredDevice('cam')).toBe('cam-2');
  });

  it('the chosen one still fails: the one before comes back; neither: off, and it says so', async () => {
    const { hook } = await ringing();
    const back = streamOf(new FakeTrack('video', 'cam-old'));
    getUserMedia.mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy()).mockResolvedValueOnce(back);
    let ok = true;
    await act(async () => { ok = await hook.result.current.switchPreCamera('cam-2'); });
    expect(ok).toBe(false);
    expect(hook.result.current.preview).toBe(back);
    expect(getUserMedia.mock.calls[2]![0].video.deviceId).toEqual({ exact: 'cam-old' });
    getUserMedia.mockRejectedValue(busy());
    await act(async () => { await hook.result.current.switchPreCamera('cam-2'); });
    expect(hook.result.current.preview).toBeNull();
    expect(hook.result.current.wantVideo.current).toBe(false);
    expect(hook.result.current.cameraRefused).toBe(true);
    expect(preferredDevice('cam')).toBeNull();
  });

  it('the ring ended while it opened: the new one is stopped', async () => {
    const { hook } = await ringing();
    const late = new FakeTrack('video', 'cam-2');
    getUserMedia.mockRejectedValueOnce(busy()).mockImplementationOnce(async () => { hook.result.current.releaseHeld(); return streamOf(late); });
    await act(async () => { await hook.result.current.switchPreCamera('cam-2'); });
    expect(late.readyState).toBe('ended');
    expect(hook.result.current.preview).toBeNull();
  });
});

describe('P1777 use-call: speaker', () => {
  function audioElement() {
    const el = document.createElement('audio') as HTMLAudioElement & { setSinkId: ReturnType<typeof vi.fn> };
    el.setSinkId = vi.fn(async () => undefined);
    return el;
  }

  it('setSpeaker sends every attached remote voice to that speaker and remembers it', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const a = audioElement();
    const b = audioElement();
    await act(async () => {
      rig.fake.emit(RoomEvent.TrackSubscribed, { kind: 'audio', attach: () => a, detach: vi.fn() });
      rig.fake.emit(RoomEvent.TrackSubscribed, { kind: 'audio', attach: () => b, detach: vi.fn() });
    });
    a.setSinkId.mockClear();
    b.setSinkId.mockClear();
    let ok = false;
    await act(async () => { ok = await hook.result.current.setSpeaker('spk-2'); });
    expect(ok).toBe(true);
    expect(a.setSinkId).toHaveBeenCalledWith('spk-2');
    expect(b.setSinkId).toHaveBeenCalledWith('spk-2');
    expect(preferredDevice('speaker')).toBe('spk-2');
    expect(hook.result.current.deviceError).toBeNull();
  });

  it('a speaker that refuses reports speaker and is not remembered', async () => {
    const rig = makeRig();
    const hook = await joined(rig);
    const a = audioElement();
    await act(async () => { rig.fake.emit(RoomEvent.TrackSubscribed, { kind: 'audio', attach: () => a, detach: vi.fn() }); });
    a.setSinkId.mockRejectedValue(new Error('gone'));
    let ok = true;
    await act(async () => { ok = await hook.result.current.setSpeaker('spk-2'); });
    expect(ok).toBe(false);
    expect(hook.result.current.deviceError).toBe('speaker');
    expect(preferredDevice('speaker')).toBeNull();
  });

  it('a remembered speaker is applied to a voice that arrives later', async () => {
    rememberDevice('speaker', 'spk-9');
    const rig = makeRig();
    await joined(rig);
    const a = audioElement();
    await act(async () => { rig.fake.emit(RoomEvent.TrackSubscribed, { kind: 'audio', attach: () => a, detach: vi.fn() }); });
    expect(a.setSinkId).toHaveBeenCalledWith('spk-9');
  });
});

describe('P1777 room capture follows a microphone switch (useFollowMicSwitch)', () => {
  function rig(over: { stream?: MediaStream | null; roomId?: string | null; reconnecting?: boolean; paused?: boolean } = {}) {
    const old = new FakeTrack('audio', 'old');
    const slicesStop = vi.fn();
    const media = { current: { stream: over.stream === undefined ? streamOf(old) : over.stream, slices: { stop: slicesStop }, lastSignalAt: 0 } };
    const startSlices = vi.fn(async () => undefined);
    const setMicLost = vi.fn();
    const setTapDown = vi.fn();
    const trackEnded = vi.fn();
    const refs = {
      stored: { current: over.roomId === null ? null : { roomId: over.roomId ?? 'room-1' } },
      reconnecting: { current: over.reconnecting ?? false },
      gen: { current: 1 },
      paused: { current: over.paused ?? false },
      trackEnded: { current: trackEnded },
    };
    renderHook(() => useFollowMicSwitch(
      media as never, refs.stored as never, refs.reconnecting, refs.gen, refs.paused, refs.trackEnded, startSlices, setMicLost, setTapDown,
    ));
    return { old, media, slicesStop, startSlices, setMicLost, setTapDown, trackEnded };
  }

  it('capturing: the tap stops (keeping the archive), the old copy is let go, and the tap restarts on the new device', async () => {
    const r = rig();
    getUserMedia.mockResolvedValueOnce(streamOf(new FakeTrack('audio', 'new')));
    let ok = false;
    await act(async () => { ok = await switchMic('new'); });
    expect(ok).toBe(true);
    expect(r.slicesStop).toHaveBeenCalledTimes(1);
    expect(r.old.readyState).toBe('ended');
    expect(tracksOf(r.media.current.stream!)[0]!.deviceId).toBe('new');
    expect(r.startSlices).toHaveBeenCalledWith('room-1');
    expect(r.setMicLost).toHaveBeenCalledWith(false);
    tracksOf(r.media.current.stream!)[0]!.onended?.();
    expect(r.trackEnded).toHaveBeenCalledWith('room-1');
  });

  it('the call refusing the switch leaves the transcript on the old device', async () => {
    const r = rig();
    onMicSwitch(() => false);
    await act(async () => { await switchMic('new'); });
    expect(r.slicesStop).not.toHaveBeenCalled();
    expect(r.old.readyState).toBe('live');
  });

  it('paused: moves to the new device but does not restart the tap', async () => {
    const r = rig({ paused: true });
    await act(async () => { await switchMic('new'); });
    expect(r.startSlices).not.toHaveBeenCalled();
    expect(tracksOf(r.media.current.stream!)[0]!.deviceId).not.toBe('old');
  });

  it('not capturing, or mid-recovery: nothing moves', async () => {
    for (const over of [{ stream: null }, { roomId: null }, { reconnecting: true }]) {
      const r = rig(over);
      await act(async () => { await switchMic('new'); });
      expect(r.slicesStop).not.toHaveBeenCalled();
      expect(r.startSlices).not.toHaveBeenCalled();
    }
  });
});
