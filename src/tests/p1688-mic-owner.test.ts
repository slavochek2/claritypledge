/**
 * P1688: unit tests for src/lib/audio/mic-owner.ts. Fake tracks carry readyState, stop() and clone();
 * a stop() sets readyState to 'ended' like the browser does. MediaStream and getUserMedia are stubs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { acquireMic, resetMicOwnerForTests } from '@/lib/audio/mic-owner';

interface FakeTrack {
  readyState: 'live' | 'ended';
  stop: () => void;
  clone?: () => FakeTrack;
  isClone: boolean;
  enabled: boolean;
}

function makeTrack(opts: { clonable?: boolean; isClone?: boolean; enabled?: boolean } = {}): FakeTrack {
  const track: FakeTrack = {
    readyState: 'live',
    isClone: opts.isClone ?? false,
    enabled: opts.enabled ?? true,
    stop() {
      track.readyState = 'ended';
    },
  };
  // Like the browser, a copy inherits the on/off state of the track it was made from.
  if (opts.clonable !== false) track.clone = () => makeTrack({ isClone: true, enabled: track.enabled });
  return track;
}

class FakeStream {
  private tracks: FakeTrack[];
  constructor(tracks: FakeTrack[] = []) {
    this.tracks = tracks;
  }
  getTracks() {
    return this.tracks;
  }
}

const asTracks = (s: MediaStream) => (s as unknown as FakeStream).getTracks();

let getUserMedia: ReturnType<typeof vi.fn>;

beforeEach(() => {
  resetMicOwnerForTests();
  vi.stubGlobal('MediaStream', FakeStream);
  getUserMedia = vi.fn(async () => new FakeStream([makeTrack()]));
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetMicOwnerForTests();
});

describe('P1688 mic owner', () => {
  it('first acquire opens the device once with a plain audio request and returns that stream', async () => {
    const opened = new FakeStream([makeTrack()]);
    getUserMedia.mockResolvedValueOnce(opened);
    const stream = await acquireMic();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(stream).toBe(opened);
  });

  it('a second acquire while the first track is live hands out a clone and does not open the device again', async () => {
    const first = await acquireMic();
    const second = await acquireMic();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(second).not.toBe(first);
    const tracks = asTracks(second) as unknown as FakeTrack[];
    expect(tracks).toHaveLength(1);
    expect(tracks[0].isClone).toBe(true);
    expect(tracks[0]).not.toBe((asTracks(first) as unknown as FakeTrack[])[0]);
  });

  it("stopping the first consumer's track leaves the clone live", async () => {
    const first = await acquireMic();
    const second = await acquireMic();
    (asTracks(first) as unknown as FakeTrack[]).forEach((t) => t.stop());
    const copy = (asTracks(second) as unknown as FakeTrack[])[0];
    expect(copy.readyState).toBe('live');
    // and a third caller still shares instead of reopening
    await acquireMic();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('after every track is stopped the next acquire opens the device again', async () => {
    const first = await acquireMic();
    const second = await acquireMic();
    [first, second].forEach((s) => (asTracks(s) as unknown as FakeTrack[]).forEach((t) => t.stop()));
    const third = await acquireMic();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect((asTracks(third) as unknown as FakeTrack[])[0].isClone).toBe(false);
  });

  it('two acquires in the same tick share one opening', async () => {
    let release!: (s: FakeStream) => void;
    getUserMedia.mockImplementationOnce(
      () => new Promise<FakeStream>((resolve) => { release = resolve; }),
    );
    const a = acquireMic();
    const b = acquireMic();
    // let the second caller reach its wait on the opening in flight
    await Promise.resolve();
    release(new FakeStream([makeTrack()]));
    const [sa, sb] = await Promise.all([a, b]);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect((asTracks(sa) as unknown as FakeTrack[])[0].isClone).toBe(false);
    expect((asTracks(sb) as unknown as FakeTrack[])[0].isClone).toBe(true);
  });

  it('a rejected opening rejects that caller and a later acquire tries again', async () => {
    const denied = new Error('NotAllowedError');
    getUserMedia.mockRejectedValueOnce(denied);
    await expect(acquireMic()).rejects.toBe(denied);
    const stream = await acquireMic();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(asTracks(stream)).toHaveLength(1);
  });

  it('a second caller waiting on an opening that fails opens the device itself and does not get the first error', async () => {
    const denied = new Error('NotAllowedError');
    let fail!: (e: Error) => void;
    getUserMedia.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const a = acquireMic();
    const b = acquireMic();
    await Promise.resolve();
    fail(denied);
    await expect(a).rejects.toBe(denied);
    const sb = await b;
    expect(asTracks(sb)[0].isClone).toBe(false);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('a second caller whose opener stops the stream at once still ends up with a live track of its own', async () => {
    let release!: (s: FakeStream) => void;
    getUserMedia.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    // The first caller abandons: it stops what it was given in the same turn it receives it.
    const a = acquireMic().then((s) => { asTracks(s)[0].stop(); return s; });
    const b = acquireMic();
    await Promise.resolve();
    release(new FakeStream([makeTrack()]));
    const sa = await a;
    const sb = await b;
    // Either order is correct: a copy taken before the opener stopped stays live (copies are
    // independent), and a look after the stop finds nothing live and opens the device again.
    expect(asTracks(sa)[0].readyState).toBe('ended');
    expect(asTracks(sb)[0].readyState).toBe('live');
    expect(asTracks(sb)[0]).not.toBe(asTracks(sa)[0]);
  });

  it('a live track without a clone function is not shared', async () => {
    getUserMedia.mockResolvedValueOnce(new FakeStream([makeTrack({ clonable: false })]));
    await acquireMic();
    await acquireMic();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('a copy starts switched on even when the track it was copied from is muted', async () => {
    const first = await acquireMic();
    asTracks(first)[0].enabled = false;
    const second = await acquireMic();
    expect(asTracks(second)[0].enabled).toBe(true);
    expect(asTracks(first)[0].enabled).toBe(false);
  });

  it('stopped copies are forgotten even while an earlier track stays live', async () => {
    const first = await acquireMic();
    for (let i = 0; i < 3; i++) asTracks(await acquireMic())[0].stop();
    // A fourth copy must come from the still-live first track, with no new opening.
    const again = await acquireMic();
    expect(asTracks(again)[0].isClone).toBe(true);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(asTracks(first)[0].readyState).toBe('live');
  });
});
