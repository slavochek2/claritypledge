/**
 * P1780: screen sharing, the engine-side steps (call-share.ts) and the teardown (call-session.ts).
 * A fake room stands in for the engine's Room; the engine module itself is real (Track sources, the h720fps5 preset).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Track } from 'livekit-client';
import { SHARE_PRESET, shareOf, startShare, stopShare } from '@/lib/calls/call-share';
import { releaseCamera, releaseSession } from '@/lib/calls/call-session';
import { canShareScreen, emptySession, type CallRoom } from '@/lib/calls/call-config';

function rawTrack(size = { width: 1280, height: 720 }): MediaStreamTrack {
  return { stop: vi.fn(), readyState: 'live', applyConstraints: vi.fn(async () => undefined), getSettings: () => size } as unknown as MediaStreamTrack;
}

/** What createScreenTracks gives: one video LocalTrack wrapping a raw track. */
function captured(t: MediaStreamTrack) {
  return [{ kind: Track.Kind.Video, mediaStreamTrack: t }];
}

interface FakePub { source: Track.Source; kind: Track.Kind; isMuted: boolean; trackSid: string; track: { mediaStreamTrack: MediaStreamTrack } | null }

function pub(source: Track.Source, sid: string, track = rawTrack()): FakePub {
  return { source, kind: source === Track.Source.Microphone ? Track.Kind.Audio : Track.Kind.Video, isMuted: false, trackSid: sid, track: { mediaStreamTrack: track } };
}

function person(identity: string, name: string, pubs: FakePub[]) {
  return {
    identity, name, pubs,
    getTrackPublication: (s: Track.Source) => pubs.find((p) => p.source === s),
    getTrackPublications: () => pubs,
  };
}

function room(local: ReturnType<typeof person>, remotes: ReturnType<typeof person>[] = [], over: Record<string, unknown> = {}) {
  const lp = {
    ...local,
    unpublishTrack: vi.fn((t: MediaStreamTrack) => {
      const i = local.pubs.findIndex((p) => p.track?.mediaStreamTrack === t);
      if (i >= 0) local.pubs.splice(i, 1);
      return Promise.resolve();
    }),
    createScreenTracks: vi.fn(),
    publishTrack: vi.fn(),
    ...over,
  };
  return { localParticipant: lp, remoteParticipants: new Map(remotes.map((r) => [r.identity, r])) } as unknown as CallRoom & { localParticipant: typeof lp };
}

afterEach(() => vi.useRealTimers());

describe('P1780 startShare', () => {
  it('asks for one 1280x720 picture at 5 a second, at most 800 kbit/s, one layer, no sound', async () => {
    const s = emptySession();
    const t = rawTrack();
    const r = room(person('me', 'Me', []));
    r.localParticipant.createScreenTracks.mockResolvedValue(captured(t));
    r.localParticipant.publishTrack.mockResolvedValue({ track: { mediaStreamTrack: t } });
    expect(await startShare(s, r, () => true)).toBe('started');
    const [capture] = r.localParticipant.createScreenTracks.mock.calls[0];
    expect(capture).toMatchObject({ audio: false, systemAudio: 'exclude', resolution: { width: 1280, height: 720, frameRate: 5 }, contentHint: 'text' });
    const [, publish] = r.localParticipant.publishTrack.mock.calls[0];
    expect(publish).toMatchObject({ source: Track.Source.ScreenShare, screenShareEncoding: { maxBitrate: 800_000, maxFramerate: 5 }, simulcast: false });
    // Capped to the size before publishing: outside Safari the engine only asks for it as `ideal` (review r7).
    expect(t.applyConstraints).toHaveBeenCalledWith(expect.objectContaining({ width: { max: 1280 }, height: { max: 720 } }));
    expect(SHARE_PRESET.encoding.maxBitrate).toBe(800_000);
    expect(s.shareTracks).toEqual([t]);
  });

  it('a cancelled chooser is not an error and leaves nothing running; another refusal says refused', async () => {
    for (const [name, want] of [['NotAllowedError', 'cancelled'], ['AbortError', 'cancelled'], ['NotReadableError', 'refused']] as const) {
      const s = emptySession();
      const r = room(person('me', 'Me', []));
      r.localParticipant.createScreenTracks.mockRejectedValue(Object.assign(new Error(name), { name }));
      expect(await startShare(s, r, () => true)).toBe(want);
      expect(s.shareTracks).toEqual([]);
    }
  });

  it('a Mac that blocks screen recording is a refusal the person is told about, not a closed chooser (review r7)', async () => {
    const s = emptySession();
    const r = room(person('me', 'Me', []));
    r.localParticipant.createScreenTracks.mockRejectedValue(Object.assign(new Error('Permission denied by system'), { name: 'NotAllowedError' }));
    expect(await startShare(s, r, () => true)).toBe('refused');
  });

  it('a capture still larger than 1280x720 after the cap is refused and stopped, never published (review r7)', async () => {
    for (const size of [{ width: 2560, height: 1440 }, { width: 1080, height: 1920 }]) {
      const s = emptySession();
      const t = rawTrack(size);
      const r = room(person('me', 'Me', []));
      r.localParticipant.createScreenTracks.mockResolvedValue(captured(t));
      expect(await startShare(s, r, () => true)).toBe('refused');
      expect(t.stop).toHaveBeenCalled();
      expect(r.localParticipant.publishTrack).not.toHaveBeenCalled();
      expect(s.shareTracks).toEqual([]);
    }
    // A portrait screen scaled into the limit is fine.
    const s = emptySession();
    const r = room(person('me', 'Me', []));
    const t = rawTrack({ width: 405, height: 720 });
    r.localParticipant.createScreenTracks.mockResolvedValue(captured(t));
    r.localParticipant.publishTrack.mockResolvedValue({ track: { mediaStreamTrack: t } });
    expect(await startShare(s, r, () => true)).toBe('started');
  });

  it('a share the server ended and left published is removed first, so the new start is a new track (review r3)', async () => {
    const s = emptySession();
    const old = rawTrack();
    const me = person('me', 'Me', [{ ...pub(Track.Source.ScreenShare, 'TR_old', old), isMuted: true }]);
    const r = room(me);
    const order: string[] = [];
    r.localParticipant.unpublishTrack.mockImplementation(async (t: MediaStreamTrack) => {
      order.push('unpublish');
      const i = me.pubs.findIndex((p) => p.track?.mediaStreamTrack === t);
      if (i >= 0) me.pubs.splice(i, 1);
    });
    r.localParticipant.createScreenTracks.mockImplementation(async () => {
      order.push(`start with ${me.pubs.length} old`);
      return captured(rawTrack());
    });
    r.localParticipant.publishTrack.mockResolvedValue({ track: { mediaStreamTrack: rawTrack() } });
    expect(await startShare(s, r, () => true)).toBe('started');
    expect(order).toEqual(['unpublish', 'start with 0 old']);
    expect(old.stop).toHaveBeenCalled();
  });

  it('an old share still published after the bounded wait: refused, the chooser never opens (review r5)', async () => {
    vi.useFakeTimers();
    const s = emptySession();
    const me = person('me', 'Me', [{ ...pub(Track.Source.ScreenShare, 'TR_old'), isMuted: true }]);
    const r = room(me);
    r.localParticipant.unpublishTrack.mockImplementation(() => new Promise(() => {})); // stalls
    const started = startShare(s, r, () => true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await started).toBe('refused');
    expect(r.localParticipant.createScreenTracks).not.toHaveBeenCalled();
  });

  it('a call that moved on while the chooser was open stops the share it got', async () => {
    const s = emptySession();
    const t = rawTrack();
    const me = person('me', 'Me', []);
    const r = room(me);
    r.localParticipant.createScreenTracks.mockResolvedValue(captured(t));
    r.localParticipant.publishTrack.mockImplementation(async () => {
      const p = pub(Track.Source.ScreenShare, 'TR_me', t);
      me.pubs.push(p);
      return p;
    });
    expect(await startShare(s, r, () => false)).toBe('cancelled');
    expect(t.stop).toHaveBeenCalled();
    expect(r.localParticipant.unpublishTrack).toHaveBeenCalledWith(t, false);
  });
});

describe('P1780 shareOf (D2: the newer share replaces the older)', () => {
  it('no share: nothing on show, not sharing', () => {
    expect(shareOf(room(person('me', 'Me', [])), emptySession())).toEqual({ share: null, sharing: false, stopLocal: false });
  });

  it('a remote share is shown with its name; an unnamed sharer is Someone; a muted share is ignored', () => {
    const s = emptySession();
    const other = person('u2', 'Ana', [pub(Track.Source.ScreenShare, 'TR_2')]);
    expect(shareOf(room(person('me', 'Me', []), [other]), s).share).toMatchObject({ identity: 'u2', name: 'Ana', isLocal: false });
    const unnamed = person('u3', '  ', [pub(Track.Source.ScreenShare, 'TR_3')]);
    expect(shareOf(room(person('me', 'Me', []), [unnamed]), emptySession()).share?.name).toBe('Someone');
    const muted = person('u4', 'Bo', [{ ...pub(Track.Source.ScreenShare, 'TR_4'), isMuted: true }]);
    expect(shareOf(room(person('me', 'Me', []), [muted]), emptySession()).share).toBeNull();
  });

  it('sharing, then someone else starts: their share is shown and this page is told to stop its own', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const s = emptySession();
    const me = person('me', 'Me', [pub(Track.Source.ScreenShare, 'TR_me')]);
    s.shareStartedAt = 1_000;
    const other = person('u2', 'Ana', []);
    const r = room(me, [other]);
    expect(shareOf(r, s)).toMatchObject({ sharing: true, stopLocal: false, share: { isLocal: true } });
    vi.setSystemTime(5_000);
    other.pubs.push(pub(Track.Source.ScreenShare, 'TR_2'));
    expect(shareOf(r, s)).toMatchObject({ sharing: true, stopLocal: true, share: { identity: 'u2' } });
  });

  it('a muted share that comes back keeps its first-seen time: shown again, never taken for a newer one (review r5)', () => {
    // The engine pauses an honest share by itself (the browser muted the capture) and resumes the same track; a modified
    // page can unmute an ended one. Either way the share started before this page's own, so this page keeps sharing.
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const s = emptySession();
    const theirs = pub(Track.Source.ScreenShare, 'TR_old');
    const other = person('u2', 'Ana', [theirs]);
    const me = person('me', 'Me', []);
    const r = room(me, [other]);
    expect(shareOf(r, s).share).toMatchObject({ identity: 'u2' });
    vi.setSystemTime(3_000);
    theirs.isMuted = true; // paused
    expect(shareOf(r, s).share).toBeNull();
    vi.setSystemTime(5_000);
    s.shareStartedAt = 5_000;
    me.pubs.push(pub(Track.Source.ScreenShare, 'TR_me'));
    expect(shareOf(r, s)).toMatchObject({ sharing: true, stopLocal: false, share: { isLocal: true } });
    vi.setSystemTime(9_000);
    theirs.isMuted = false; // resumed, same track
    expect(shareOf(r, s)).toMatchObject({ sharing: true, stopLocal: false, share: { isLocal: true } });
  });

  it('an older share already running when this page starts its own is not newer: this page keeps sharing', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const s = emptySession();
    const other = person('u2', 'Ana', [pub(Track.Source.ScreenShare, 'TR_2')]);
    const me = person('me', 'Me', []);
    const r = room(me, [other]);
    shareOf(r, s);
    vi.setSystemTime(9_000);
    s.shareStartedAt = 9_000;
    me.pubs.push(pub(Track.Source.ScreenShare, 'TR_me'));
    expect(shareOf(r, s)).toMatchObject({ sharing: true, stopLocal: false, share: { isLocal: true } });
  });
});

describe('P1780 teardown', () => {
  it('turning the camera off leaves the screen share alone', async () => {
    const s = emptySession();
    const cam = rawTrack();
    const scr = rawTrack();
    const me = person('me', 'Me', [pub(Track.Source.Camera, 'TR_c', cam), pub(Track.Source.ScreenShare, 'TR_s', scr)]);
    await releaseCamera(s, room(me));
    expect(cam.stop).toHaveBeenCalled();
    expect(scr.stop).not.toHaveBeenCalled();
  });

  it('leaving the call stops the share capture (the engine disconnect leaves local tracks running)', async () => {
    const s = emptySession();
    const scr = rawTrack();
    s.shareTracks.push(scr);
    const me = person('me', 'Me', [pub(Track.Source.ScreenShare, 'TR_s', scr)]);
    s.room = room(me, [], { disconnect: vi.fn().mockResolvedValue(undefined) });
    await releaseSession(s);
    expect(scr.stop).toHaveBeenCalled();
    expect(s.shareTracks).toEqual([]);
  });

  it('stopShare stops the capture first, then unpublishes', async () => {
    const s = emptySession();
    const scr = rawTrack();
    const me = person('me', 'Me', [pub(Track.Source.ScreenShare, 'TR_s', scr)]);
    const r = room(me);
    await stopShare(s, r);
    expect(scr.stop).toHaveBeenCalled();
    expect(r.localParticipant.unpublishTrack).toHaveBeenCalledWith(scr, false);
  });
});

describe('P1780 canShareScreen', () => {
  const original = { md: navigator.mediaDevices, mm: window.matchMedia };
  afterEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', { value: original.md, configurable: true });
    window.matchMedia = original.mm;
  });
  function env(display: boolean, coarseOnly: boolean) {
    Object.defineProperty(navigator, 'mediaDevices', { value: display ? { getDisplayMedia: () => undefined } : {}, configurable: true });
    window.matchMedia = ((q: string) => ({ matches: q === '(pointer: coarse)' ? coarseOnly : q === '(any-pointer: fine)' ? !coarseOnly : false })) as unknown as typeof window.matchMedia;
  }
  it('a computer with the chooser can share; a phone or a browser without it cannot', () => {
    env(true, false);
    expect(canShareScreen()).toBe(true);
    env(true, true);
    expect(canShareScreen()).toBe(false);
    env(false, false);
    expect(canShareScreen()).toBe(false);
  });
});
