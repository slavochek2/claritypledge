/**
 * P1799: the recording foundation — device kind, recorder format, upload pacing, server clock, segment store, device id.
 * Each test pins a number or rule the spec states (Solution §1-§9).
 */
import { describe, expect, it, vi } from 'vitest';
import { isPhoneOrTabletFrom } from '@/lib/recording/device-kind';
import { pickRecorderFormat, videoBitrateFor, SEGMENT_MS } from '@/lib/recording/recorder-format';
import {
  MIN_IN_CALL_WAIT_MS, PICTURE_HOLD_MS, PIECE_LARGE, PIECE_SMALL, PictureTrial, nextPieceLength, pacingDecision, waitAfterPiece,
} from '@/lib/recording/upload-pacing';
import { ServerClock, estimateOf, sampleBurst, sampleServerClock } from '@/lib/recording/server-clock';
import {
  LOCAL_MAX_AGE_MS, MEMORY_CAP_BYTES, MemorySegmentBackend, SegmentStore, segmentKey, segmentObjectName, uploadOrder,
  type SegmentBackend, type SegmentMeta, type SegmentRecord,
} from '@/lib/recording/segment-store';
import { DEVICE_ID_PATTERN, recordingDeviceId } from '@/lib/recording/device-id';

const DESKTOP_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const ANDROID_DESKTOP_MODE = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

describe('P1799 device kind (Solution, Two parts)', () => {
  it('a desktop browser is not a phone or tablet', () => {
    expect(isPhoneOrTabletFrom({ userAgent: DESKTOP_CHROME, userAgentData: { mobile: false, platform: 'macOS' }, ios: false })).toBe(false);
  });
  it('userAgentData mobile counts', () => {
    expect(isPhoneOrTabletFrom({ userAgent: DESKTOP_CHROME, userAgentData: { mobile: true, platform: 'Android' }, ios: false })).toBe(true);
  });
  it('an Android tablet reporting mobile:false still counts by its platform', () => {
    expect(isPhoneOrTabletFrom({ userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131', userAgentData: { mobile: false, platform: 'Android' }, ios: false })).toBe(true);
  });
  it('Android in "Desktop site" mode still counts (platform stays Android)', () => {
    expect(isPhoneOrTabletFrom({ userAgent: ANDROID_DESKTOP_MODE, userAgentData: { mobile: false, platform: 'Android' }, ios: false })).toBe(true);
  });
  it.each(['Android', 'Mobile', 'iPhone', 'iPad'])('a user agent naming %s counts with no userAgentData', (word) => {
    expect(isPhoneOrTabletFrom({ userAgent: `Mozilla/5.0 (${word}) Something`, userAgentData: null, ios: false })).toBe(true);
  });
  it('an iPad presenting as a Mac counts through the shared iOS check', () => {
    expect(isPhoneOrTabletFrom({ userAgent: DESKTOP_CHROME, userAgentData: null, ios: true })).toBe(true);
  });
});

describe('P1799 recorder format (Solution §3, §4)', () => {
  const only = (...ok: string[]) => (m: string) => ok.includes(m);
  it('prefers WebM VP9 with Opus, and the sound recorder writes WebM Opus', () => {
    const all = (m: string) => !!m;
    expect(pickRecorderFormat(all)).toEqual({ video: 'video/webm;codecs=vp9,opus', audio: 'audio/webm;codecs=opus', container: 'webm' });
  });
  it('falls back to VP8 (Firefox)', () => {
    expect(pickRecorderFormat(only('video/webm;codecs=vp8,opus', 'audio/webm;codecs=opus'))?.video).toBe('video/webm;codecs=vp8,opus');
  });
  it('never offers MP4 where WebM is available', () => {
    expect(pickRecorderFormat(only('video/webm;codecs=vp8,opus', 'video/mp4;codecs=avc1,mp4a', 'audio/webm;codecs=opus', 'audio/mp4'))?.container).toBe('webm');
  });
  it('Safari: MP4 picture with AAC sound', () => {
    expect(pickRecorderFormat(only('video/mp4', 'audio/mp4'))).toEqual({ video: 'video/mp4', audio: 'audio/mp4', container: 'mp4' });
  });
  it('no recorder at all gives null', () => {
    expect(pickRecorderFormat(() => false)).toBeNull();
  });
  it('bitrates: 4 Mbit/s at 1080p, 2.5 Mbit/s below; 10 s segments', () => {
    expect(videoBitrateFor(1080)).toBe(4_000_000);
    expect(videoBitrateFor(720)).toBe(2_500_000);
    expect(SEGMENT_MS).toBe(10_000);
  });
});

describe('P1799 upload pacing (Solution §5, first invariant)', () => {
  const good = { phase: 'in-call', quality: 'good' } as const;
  it('during the call nothing is sent on a poor or unknown connection, however fast the picture may go', () => {
    expect(pacingDecision({ phase: 'in-call', quality: 'poor' }, 'audio', PIECE_SMALL)).toEqual({ send: false, reason: 'quality' });
    expect(pacingDecision({ phase: 'in-call', quality: 'unknown' }, 'av', PIECE_SMALL)).toEqual({ send: false, reason: 'quality' });
  });
  it('on a good connection the small sound segments go, in 256 KiB pieces', () => {
    expect(pacingDecision(good, 'audio', null)).toEqual({ send: true, pieceBytes: PIECE_SMALL });
    expect(pacingDecision(good, 'audio', PIECE_LARGE)).toEqual({ send: true, pieceBytes: PIECE_SMALL });
  });
  it('the picture goes in the size its trial allows, and not while it is held back', () => {
    expect(pacingDecision(good, 'av', null)).toEqual({ send: false, reason: 'uplink' });
    expect(pacingDecision(good, 'av', 1024 * 1024)).toEqual({ send: true, pieceBytes: 1024 * 1024 });
  });

  /** Sends pieces one after another on an uplink where every piece also costs `overheadMs`; returns the sizes sent. */
  const trial = (bps: number, overheadMs: number, pieces: number) => {
    const t = new PictureTrial();
    const sizes: number[] = [];
    for (let i = 0; i < pieces; i++) {
      const size = t.pieceBytes(0);
      if (size === null) break;
      sizes.push(size / 1024);
      t.sent(size, overheadMs + (size * 8 * 1000) / bps, 0);
    }
    return { t, sizes };
  };
  it('a 15 Mbit/s uplink with the storage service\'s one second on every piece reaches 4 MB pieces', () => {
    expect(trial(15e6, 1000, 6).sizes).toEqual([256, 512, 1024, 2048, 4096, 4096]);
  });
  it('a 2 Mbit/s uplink carries a trial of at most 768 KB, then nothing for two minutes, whatever the overhead', () => {
    expect(trial(2e6, 1000, 9).sizes).toEqual([256]);
    const { t, sizes } = trial(2e6, 0, 9);
    expect(sizes).toEqual([256, 512]);
    expect(t.pieceBytes(PICTURE_HOLD_MS - 1)).toBeNull();
    expect(t.pieceBytes(PICTURE_HOLD_MS)).toBe(PIECE_SMALL);
  });
  it('a 5 Mbit/s uplink keeps to pieces of about three seconds', () => {
    expect(trial(5e6, 300, 8).sizes).toEqual([256, 512, 1024, 2048, 2048, 2048, 2048, 2048]);
  });
  it('a segment\'s short last piece says nothing', () => {
    const t = new PictureTrial();
    t.sent(1000, 900, 0);
    expect(t.pieceBytes(0)).toBe(PIECE_SMALL);
  });
  it('in the call the wait after a piece is three times what it took, at least 1 s: a quarter of the uplink at most', () => {
    expect(waitAfterPiece(good, 200)).toBe(MIN_IN_CALL_WAIT_MS);
    expect(waitAfterPiece(good, 800)).toBe(2400);
    expect(waitAfterPiece({ phase: 'after-call' }, 800)).toBe(0);
  });
  it('after the call: 8 MiB pieces', () => {
    expect(pacingDecision({ phase: 'after-call' }, 'av', null)).toEqual({ send: true, pieceBytes: PIECE_LARGE });
  });
  it('pieces are whole 256 KiB multiples except the last', () => {
    expect(PIECE_LARGE % PIECE_SMALL).toBe(0);
    expect(nextPieceLength(0, 600_000, PIECE_SMALL)).toEqual({ length: PIECE_SMALL, last: false });
    expect(nextPieceLength(PIECE_SMALL * 2, 600_000, PIECE_SMALL)).toEqual({ length: 600_000 - PIECE_SMALL * 2, last: true });
    expect(nextPieceLength(0, PIECE_SMALL, PIECE_SMALL)).toEqual({ length: PIECE_SMALL, last: true });
  });
});

describe('P1799 server clock (Solution §9)', () => {
  it('offset is server time minus the round trip midpoint', () => {
    expect(estimateOf({ sentAt: 1000, receivedAt: 1100, serverMs: 5050 })).toEqual({ offsetMs: 4000, rttMs: 100 });
  });
  it('keeps the shortest round trip within a window, and starts fresh in the next', () => {
    const c = new ServerClock(60_000);
    c.add({ sentAt: 0, receivedAt: 400, serverMs: 2200 });        // rtt 400, offset 2000
    c.add({ sentAt: 1000, receivedAt: 1050, serverMs: 3525 });    // rtt 50, offset 2500 (better)
    c.add({ sentAt: 2000, receivedAt: 2300, serverMs: 9999 });    // rtt 300, ignored
    expect(c.estimate()).toEqual({ offsetMs: 2500, rttMs: 50 });
    c.add({ sentAt: 70_000, receivedAt: 70_200, serverMs: 73_100 }); // next window: rtt 200, offset 3000
    expect(c.estimate()).toEqual({ offsetMs: 3000, rttMs: 200 });
    expect(c.toServer(100_000)).toBe(103_000);
  });
  it('a stalled first sample of a new window does not replace the offset in use (INBOX-481 3)', () => {
    const c = new ServerClock(60_000);
    c.add({ sentAt: 0, receivedAt: 40, serverMs: 2020 });            // rtt 40, offset 2000
    c.add({ sentAt: 70_000, receivedAt: 72_000, serverMs: 76_000 }); // next window, stalled: rtt 2000, offset 5000
    expect(c.estimate()).toEqual({ offsetMs: 2000, rttMs: 40 });
    c.add({ sentAt: 80_000, receivedAt: 80_060, serverMs: 82_530 }); // a normal one in that window: rtt 60, offset 2500
    expect(c.estimate()).toEqual({ offsetMs: 2500, rttMs: 60 });
  });
  it('an offset is replaced after three windows even when every newer sample is slower', () => {
    const c = new ServerClock(60_000);
    c.add({ sentAt: 0, receivedAt: 10, serverMs: 1005 });            // rtt 10, offset 1000
    for (const t of [60_000, 120_000]) {
      c.add({ sentAt: t, receivedAt: t + 1000, serverMs: t + 1500 }); // rtt 1000: a stall next to 10
      expect(c.estimate()?.rttMs).toBe(10);
    }
    c.add({ sentAt: 180_000, receivedAt: 181_000, serverMs: 181_500 });
    expect(c.estimate()).toEqual({ offsetMs: 1000, rttMs: 1000 });
  });
  it('a burst keeps its shortest round trip, and a failed request in it does not stop the rest', async () => {
    const c = new ServerClock(60_000);
    let local = 0;
    const rtts = [300, -1, 20];
    let i = 0;
    await sampleBurst(c, async () => {
      const r = rtts[i++];
      if (r < 0) throw new Error('network');
      local += r;
      return 10_000 + local - r / 2;
    }, () => local);
    expect(c.estimate()?.rttMs).toBe(20);
  });
  it('a client clock set 2 s off is corrected by the offset', async () => {
    const real = 1_700_000_000_000;
    let local = real + 2000;   // this laptop's clock runs 2 s ahead
    const s = await sampleServerClock(async () => { local += 20; return real + 10; }, () => local);
    const c = new ServerClock();
    c.add(s);
    expect(c.toServer(real + 2000 + 500)).toBe(real + 500);
  });
});

function meta(over: Partial<SegmentMeta> = {}): Omit<SegmentMeta, 'bytes'> {
  return {
    userId: 'user-id-1234', recordingId: 'rec-1', deviceId: 'dev-1', track: 'av', span: 0, seq: 0,
    mime: 'video/webm', arrivedServerMs: 1, storedAt: 1000, ...over,
  };
}
const blobOf = (n: number) => new Blob([new Uint8Array(n)]);

class FailingBackend implements SegmentBackend {
  async put(_r: SegmentRecord): Promise<void> { throw new DOMException('quota', 'QuotaExceededError'); }
  async get(): Promise<SegmentRecord | null> { return null; }
  async delete(): Promise<void> {}
  async list(): Promise<SegmentMeta[]> { return []; }
}

describe('P1799 segment store (Solution §4, §6, §7)', () => {
  it('keys and object names carry user, recording, device, track, span and segment', () => {
    const id = { userId: 'u', recordingId: 'r', deviceId: 'd', track: 'av' as const, span: 2, seq: 7 };
    expect(segmentKey(id)).toBe('u/r/d/av/0002/000007');
    expect(segmentObjectName(id, 'webm')).toBe('r/u/d/av/0002/000007.webm');
    // Two people sharing one device id never name the same object.
    expect(segmentObjectName({ ...id, userId: 'v' }, 'webm')).not.toBe(segmentObjectName(id, 'webm'));
  });
  it('persists first, and lists only this user\'s segments', async () => {
    const store = new SegmentStore(new MemorySegmentBackend());
    expect(await store.save(meta(), blobOf(10))).toBe('persisted');
    await store.save(meta({ userId: 'other-user-5678' }), blobOf(10));
    expect((await store.pending('user-id-1234')).map((m) => m.userId)).toEqual(['user-id-1234']);
    expect(await store.pending('nobody')).toEqual([]);
  });
  it('header segments go first, then oldest', async () => {
    const store = new SegmentStore(new MemorySegmentBackend());
    await store.save(meta({ span: 0, seq: 1, storedAt: 100 }), blobOf(1));
    await store.save(meta({ span: 1, seq: 0, storedAt: 200 }), blobOf(1));
    await store.save(meta({ span: 0, seq: 2, storedAt: 150 }), blobOf(1));
    await store.save(meta({ span: 0, seq: 0, storedAt: 50 }), blobOf(1));
    const order = (await store.pending('user-id-1234')).map((m) => `${m.span}.${m.seq}`);
    expect(order).toEqual(['0.0', '1.0', '0.1', '0.2']);
  });
  it('IndexedDB full or missing: memory, then refusal past the cap', async () => {
    const store = new SegmentStore(new FailingBackend(), 25);
    expect(await store.save(meta({ seq: 0 }), blobOf(10))).toBe('memory');
    expect(store.degraded).toBe(true);
    expect(await store.save(meta({ seq: 1 }), blobOf(10))).toBe('memory');
    expect(await store.save(meta({ seq: 2 }), blobOf(10))).toBe('full');
    expect(store.memoryBytes).toBe(20);
    const noIdb = new SegmentStore(null, 25);
    expect(await noIdb.save(meta(), blobOf(1))).toBe('memory');
  });
  it('a confirmed segment is deleted; a deleted or expired recording deletes all of this user\'s segments of it', async () => {
    const store = new SegmentStore(new MemorySegmentBackend());
    await store.save(meta({ seq: 0 }), blobOf(1));
    await store.save(meta({ seq: 1 }), blobOf(1));
    await store.save(meta({ recordingId: 'rec-2' }), blobOf(1));
    await store.save(meta({ userId: 'other-user-5678' }), blobOf(1));
    await store.remove(meta({ seq: 0 }));
    expect((await store.pending('user-id-1234')).length).toBe(2);
    expect(await store.removeRecording('user-id-1234', 'rec-1')).toBe(1);
    expect((await store.pending('user-id-1234')).map((m) => m.recordingId)).toEqual(['rec-2']);
    expect((await store.pending('other-user-5678')).length).toBe(1);
  });
  it('a deleted account: everything of that person goes, nobody else\'s', async () => {
    const store = new SegmentStore(new MemorySegmentBackend());
    await store.save(meta({ seq: 0 }), blobOf(1));
    await store.save(meta({ recordingId: 'rec-2' }), blobOf(1));
    await store.save(meta({ userId: 'other-user-5678' }), blobOf(1));
    expect(await store.removeUser('user-id-1234')).toBe(2);
    expect(await store.pending('user-id-1234')).toEqual([]);
    expect((await store.pending('other-user-5678')).length).toBe(1);
    // A recorder still winding down hands over its last segment after that: not stored.
    expect(await store.save(meta({ seq: 9 }), blobOf(1))).toBe('full');
    expect(await store.pending('user-id-1234')).toEqual([]);
  });
  it('a segment being written while the account is deleted does not stay', async () => {
    const backend = new MemorySegmentBackend();
    const put = backend.put.bind(backend);
    let write: () => void = () => {};
    vi.spyOn(backend, 'put').mockImplementationOnce(async (rec) => { await new Promise<void>((r) => { write = r; }); await put(rec); });
    const store = new SegmentStore(backend);
    const saving = store.save(meta({ seq: 0 }), blobOf(1));
    await store.removeUser('user-id-1234'); // lists nothing yet
    write();
    expect(await saving).toBe('full');
    expect(await backend.list()).toEqual([]);
  });
  it('anything still local after 14 days is deleted', async () => {
    const store = new SegmentStore(new MemorySegmentBackend());
    await store.save(meta({ seq: 0, storedAt: 0 }), blobOf(1));
    await store.save(meta({ seq: 1, storedAt: LOCAL_MAX_AGE_MS }), blobOf(1));
    expect(await store.purgeOld(LOCAL_MAX_AGE_MS + 1)).toBe(1);
    expect((await store.pending('user-id-1234')).map((m) => m.seq)).toEqual([1]);
  });
  it('get returns the blob from either storage', async () => {
    const store = new SegmentStore(new FailingBackend());
    await store.save(meta(), blobOf(3));
    expect((await store.get(meta()))?.blob.size).toBe(3);
  });
  it('a passing IndexedDB failure is retried after 30 s instead of sending the rest of the call to memory', async () => {
    let clock = 0;
    let failNext = true;
    const inner = new MemorySegmentBackend();
    const flaky: SegmentBackend = {
      put: async (r) => {
        if (failNext) { failNext = false; throw new DOMException('quota', 'QuotaExceededError'); }
        return inner.put(r);
      },
      get: (k) => inner.get(k), delete: (k) => inner.delete(k), list: () => inner.list(),
    };
    const store = new SegmentStore(flaky, MEMORY_CAP_BYTES, 30_000, () => clock);
    expect(await store.save(meta({ seq: 0 }), blobOf(1))).toBe('memory');
    expect(store.degraded).toBe(true);
    clock = 29_999;
    expect(await store.save(meta({ seq: 1 }), blobOf(1))).toBe('memory');
    clock = 30_000;
    expect(await store.save(meta({ seq: 2 }), blobOf(1))).toBe('persisted');
    expect(store.degraded).toBe(false);
  });
  it('a segment held in both storages is listed once', async () => {
    const both = new MemorySegmentBackend();
    await both.put({ ...meta({ seq: 3 }), bytes: 1, key: segmentKey(meta({ seq: 3 })), blob: blobOf(1) });
    const store = new SegmentStore(both);
    await (store as unknown as { memory: MemorySegmentBackend }).memory.put(
      { ...meta({ seq: 3 }), bytes: 1, key: segmentKey(meta({ seq: 3 })), blob: blobOf(1) });
    expect((await store.pending('user-id-1234')).length).toBe(1);
  });
  it('an IndexedDB call that never settles counts as a failure: the segment goes to memory and the list still answers', async () => {
    const hang = () => new Promise<never>(() => undefined);
    const stuck: SegmentBackend = { put: hang, get: hang, delete: hang, list: hang };
    const store = new SegmentStore(stuck, MEMORY_CAP_BYTES, 30_000, Date.now, 20);
    expect(await store.save(meta({ seq: 0 }), blobOf(1))).toBe('memory');
    expect(store.degraded).toBe(true);
    expect((await store.pending('user-id-1234')).map((m) => m.seq)).toEqual([0]);
    expect((await store.get(meta({ seq: 0 })))?.blob.size).toBe(1);
  });
  it('a removed segment stays removed when the IndexedDB delete fails, and the delete is tried again', async () => {
    const inner = new MemorySegmentBackend();
    let deleteFails = true;
    const sticky: SegmentBackend = {
      put: (r) => inner.put(r), get: (k) => inner.get(k), list: () => inner.list(),
      delete: async (k) => { if (deleteFails) throw new DOMException('gone away', 'InvalidStateError'); return inner.delete(k); },
    };
    const store = new SegmentStore(sticky, MEMORY_CAP_BYTES, 30_000, Date.now, 20);
    expect(await store.save(meta({ seq: 0 }), blobOf(1))).toBe('persisted');
    await store.remove(meta({ seq: 0 }));
    expect(await store.pending('user-id-1234')).toEqual([]);
    expect(await store.get(meta({ seq: 0 }))).toBeNull();
    deleteFails = false;
    await store.pending('user-id-1234');
    await new Promise((r) => setTimeout(r, 0));
    expect(await inner.list()).toEqual([]);
  });
  it('a write that times out and lands after the segment was removed does not bring it back', async () => {
    const inner = new MemorySegmentBackend();
    let land: () => void = () => undefined;
    const slow: SegmentBackend = {
      put: (r) => new Promise<void>((res) => { land = () => { void inner.put(r).then(res); }; }),
      get: (k) => inner.get(k), delete: (k) => inner.delete(k), list: () => inner.list(),
    };
    const store = new SegmentStore(slow, MEMORY_CAP_BYTES, 30_000, Date.now, 20);
    expect(await store.save(meta({ seq: 0 }), blobOf(1))).toBe('memory');
    await store.remove(meta({ seq: 0 }));
    land();
    await new Promise((r) => setTimeout(r, 0));
    expect(await store.pending('user-id-1234')).toEqual([]);
    expect(await store.get(meta({ seq: 0 }))).toBeNull();
  });
  it('saving a removed segment again makes it pending again', async () => {
    const store = new SegmentStore(new MemorySegmentBackend());
    await store.save(meta({ seq: 0 }), blobOf(1));
    await store.remove(meta({ seq: 0 }));
    await store.save(meta({ seq: 0 }), blobOf(1));
    expect((await store.pending('user-id-1234')).map((m) => m.seq)).toEqual([0]);
  });
  it('the upload order compares a segment with itself as equal', () => {
    const m = { ...meta({ seq: 4 }), bytes: 1 };
    expect(uploadOrder(m, m)).toBe(0);
  });
});

describe('P1799 device id (Solution §1)', () => {
  const U = 'user-id-1234';
  const memStorage = (seed: [string, string][] = []) => {
    const map = new Map<string, string>(seed);
    return { map, storage: { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) } };
  };
  it('is made once per browser profile and account, and kept', () => {
    const { storage } = memStorage();
    const a = recordingDeviceId(U, storage);
    expect(a).toMatch(DEVICE_ID_PATTERN);
    expect(recordingDeviceId(U, storage)).toBe(a);
  });
  it('two accounts on one browser get different ids, so the id never links them', () => {
    const { storage } = memStorage();
    expect(recordingDeviceId(U, storage)).not.toBe(recordingDeviceId('other-user-5678', storage));
  });
  it('a stored id that is not a plain token (slashes, dots, too short) is replaced, since it names bucket objects', () => {
    for (const bad of ['../../other', 'dev/av/0000', 'short', 'x'.repeat(65)]) {
      const { map, storage } = memStorage([[`cp-recording-device-id:${U}`, bad]]);
      const id = recordingDeviceId(U, storage);
      expect(id).not.toBe(bad);
      expect(id).toMatch(DEVICE_ID_PATTERN);
      expect(map.get(`cp-recording-device-id:${U}`)).toBe(id);
    }
  });
  it('storage that throws, or no storage at all, still gives a stable id for the tab', () => {
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(recordingDeviceId(U, broken)).toBe(recordingDeviceId(U, broken));
    expect(recordingDeviceId(U, null)).toBe(recordingDeviceId(U, null));
    expect(recordingDeviceId(U, null)).toMatch(DEVICE_ID_PATTERN);
  });
  it('storage that silently drops writes still gives a stable id for the tab', () => {
    const forgetful = { getItem: () => null, setItem: () => undefined };
    expect(recordingDeviceId(U, forgetful)).toBe(recordingDeviceId(U, forgetful));
  });
});
