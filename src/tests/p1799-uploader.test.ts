/**
 * @file p1799-uploader.test.ts
 * @description P1799: the browser upload queue (uploader.ts) against a real memory-only SegmentStore with faked network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FinishLedger, LEDGER_STALE_MS, type LedgerSpan } from '../lib/recording/finish-ledger';
import { RecordingUploader, SignRefusedError, committedOffset, type UploaderDeps } from '../lib/recording/uploader';
import { MemorySegmentBackend, SegmentStore, type SegmentMeta } from '../lib/recording/segment-store';
import type { PacingInput } from '../lib/recording/upload-pacing';

const USER = 'user-1234';
const REC_A = '11111111-1111-4111-8111-111111111111';
const REC_B = '22222222-2222-4222-8222-222222222222';
const DEV = 'device-abc1';
const KIB = 1024;

type PutResult = { status: number; range: string | null };

function fakeStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
async function flush(n = 10) {
  for (let i = 0; i < n; i++) await tick();
}
async function waitFor(cond: () => boolean | Promise<boolean>, what: string) {
  for (let i = 0; i < 200; i++) {
    if (await cond()) return;
    await tick();
  }
  throw new Error(`condition never held: ${what}`);
}

describe('P1799 uploader', () => {
  let store: SegmentStore;
  let storedAt: number;
  let pacingInput: PacingInput;
  let putQueue: PutResult[];
  let sleeps: number[];
  let clock: number;
  let storage: ReturnType<typeof fakeStorage>;
  let ledger: FinishLedger;
  let sign: ReturnType<typeof vi.fn>;
  let put: ReturnType<typeof vi.fn>;
  let reportFinish: ReturnType<typeof vi.fn>;
  let uploader: RecordingUploader;
  let signCount: number;

  const save = (o: { recordingId?: string; deviceId?: string; span?: number; seq: number; bytes: number; track?: 'av' | 'audio' }) =>
    store.save(
      {
        userId: USER,
        recordingId: o.recordingId ?? REC_A,
        deviceId: o.deviceId ?? DEV,
        track: o.track ?? 'av',
        span: o.span ?? 0,
        seq: o.seq,
        mime: 'video/webm',
        arrivedServerMs: null,
        storedAt: ++storedAt,
      },
      new Blob([new Uint8Array(o.bytes)]),
    );
  const pending = () => store.pending(USER);
  const putCalls = () => put.mock.calls.map((c) => ({ url: c[0] as string, size: (c[1] as Blob | null)?.size ?? null, range: c[2] as string }));

  beforeEach(() => {
    store = new SegmentStore(null);
    storedAt = 0;
    pacingInput = { phase: 'after-call' };
    putQueue = [];
    sleeps = [];
    clock = 1_000_000;
    signCount = 0;
    storage = fakeStorage();
    ledger = new FinishLedger(USER, storage, () => clock);
    sign = vi.fn(async (_m: SegmentMeta) => ({ uploadUrl: `https://upload.test/session-${++signCount}` }));
    put = vi.fn(async (_u: string, _b: Blob | null, _r: string): Promise<PutResult> => putQueue.shift() ?? { status: 200, range: null });
    reportFinish = vi.fn(async (_r: string, _d: string, _s: LedgerSpan[]) => 'ok' as const);
    uploader = makeUploader();
  });

  afterEach(async () => {
    uploader.stop();
    await flush(3);
  });

  function makeUploader(over: Partial<UploaderDeps> = {}, l: FinishLedger = ledger) {
    return new RecordingUploader({
      store,
      userId: USER,
      sign: sign as unknown as UploaderDeps['sign'],
      put: put as unknown as UploaderDeps['put'],
      pacing: () => pacingInput,
      reportFinish: reportFinish as unknown as UploaderDeps['reportFinish'],
      ledger: l,
      now: () => clock,
      // A real macrotask, so a loop that only ever sleeps cannot starve the test's own polling.
      sleep: async (ms: number) => {
        sleeps.push(ms);
        await tick();
      },
      ...over,
    });
  }

  it('(finish r6) browser storage that cannot be read for a moment is not "nothing left": no finish until it is read', async () => {
    const backend = new MemorySegmentBackend();
    store = new SegmentStore(backend, undefined, undefined, () => clock);
    const list = vi.spyOn(backend, 'list');
    await save({ seq: 0, bytes: 10 });
    store = new SegmentStore(backend, undefined, undefined, () => clock); // the page was reloaded since
    ledger.openSpan(REC_A, DEV, 'av', 0, 123);
    ledger.counted(REC_A, DEV, 'av', 0, 1);
    ledger.closeSpan(REC_A, DEV, 'av', 0);
    list.mockRejectedValue(new Error('busy'));
    uploader = makeUploader();
    uploader.start();
    await flush(20);
    expect(reportFinish).not.toHaveBeenCalled();
    clock += 60 * 60_000; // however long it lasts
    await flush(20);
    expect(reportFinish).not.toHaveBeenCalled();
    list.mockRestore();
    await waitFor(() => reportFinish.mock.calls.length === 1, 'read again: the piece goes, then the finish');
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('(finish r7) a passing storage error on the offset question keeps the started upload', async () => {
    putQueue = [{ status: 503, range: null }, { status: 503, range: null }, { status: 308, range: 'bytes=0-9' }, { status: 200, range: null }];
    await save({ seq: 0, bytes: 20 });
    uploader.start();
    await waitFor(async () => (await pending()).length === 0, 'sent');
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it('(finish r6) a question to the storage that gets no answer keeps the started upload', async () => {
    let n = 0;
    put.mockImplementation(async () => {
      n += 1;
      if (n <= 2) throw new Error('network down');
      return n === 3 ? { status: 308, range: 'bytes=0-9' } : { status: 200, range: null };
    });
    await save({ seq: 0, bytes: 20 });
    uploader.start();
    await waitFor(async () => (await pending()).length === 0, 'sent');
    expect(sign).toHaveBeenCalledTimes(1);
    expect(putCalls().at(-1)?.range).toBe('bytes 10-19/20');
  });

  it('1. committedOffset parses the Range header', () => {
    expect(committedOffset('bytes=0-262143')).toBe(262144);
    expect(committedOffset(null)).toBe(0);
    expect(committedOffset('garbage')).toBe(0);
  });

  it('2. after-call happy path: one sign, one PUT with the full range, then removed', async () => {
    await save({ seq: 0, bytes: 20 });
    uploader.start();
    await waitFor(async () => (await pending()).length === 0, 'segment removed');
    expect(sign).toHaveBeenCalledTimes(1);
    expect(sign.mock.calls[0][0]).toMatchObject({ userId: USER, recordingId: REC_A, deviceId: DEV, track: 'av', span: 0, seq: 0, bytes: 20 });
    expect(putCalls()).toEqual([{ url: 'https://upload.test/session-1', size: 20, range: 'bytes 0-19/20' }]);
  });

  it('3. the header segment (seq 0) of a span is signed before a segment stored earlier', async () => {
    await save({ seq: 1, bytes: 5 });
    await save({ seq: 0, bytes: 5 });
    uploader.start();
    await waitFor(async () => (await pending()).length === 0, 'both uploaded');
    expect(sign.mock.calls.map((c) => (c[0] as SegmentMeta).seq)).toEqual([0, 1]);
  });

  it('4. in-call pacing with a poor connection sends nothing and does not escalate backoff; after-call uploads', async () => {
    pacingInput = { phase: 'in-call', quality: 'poor' };
    await save({ seq: 0, bytes: 30 });
    uploader.start();
    await flush(30);
    expect(sign).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect((await pending()).length).toBe(1);
    expect(sleeps.length).toBeGreaterThan(0);
    expect(sleeps.every((ms) => ms < 4000)).toBe(true);

    pacingInput = { phase: 'after-call' };
    uploader.poke();
    await waitFor(async () => (await pending()).length === 0, 'uploaded after switching');
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it('5. multi-piece: 256 KiB + 10 bytes in-call is two PUTs with open then closed total', async () => {
    pacingInput = { phase: 'in-call', quality: 'good' };
    putQueue = [{ status: 308, range: 'bytes=0-262143' }, { status: 200, range: null }];
    await save({ seq: 0, bytes: 256 * KIB + 10, track: 'audio' });
    uploader.start();
    await waitFor(async () => (await pending()).length === 0, 'removed');
    expect(putCalls().map((c) => c.range)).toEqual(['bytes 0-262143/*', 'bytes 262144-262153/262154']);
    expect(putCalls().map((c) => c.size)).toEqual([256 * KIB, 10]);
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it('progress counts the confirmed part of a segment that is still being sent', async () => {
    const left: number[] = [];
    uploader = makeUploader({ onProgress: (p) => left.push(p.pendingBytes) });
    await save({ seq: 0, bytes: 1000 });
    putQueue = [{ status: 308, range: 'bytes=0-399' }, { status: 200, range: null }];
    uploader.start();
    await waitFor(async () => (await pending()).length === 0 && left.at(-1) === 0, 'sent');
    expect(left).toContain(600);
  });

  it('progress counts what storage confirms when a broken-off upload is resumed', async () => {
    const left: number[] = [];
    uploader = makeUploader({ onProgress: (p) => left.push(p.pendingBytes) });
    await save({ seq: 0, bytes: 1000 });
    putQueue = [{ status: 503, range: null }, { status: 308, range: 'bytes=0-799' }, { status: 200, range: null }];
    uploader.start();
    await waitFor(async () => (await pending()).length === 0 && left.at(-1) === 0, 'sent');
    expect(left).toContain(200);
  });

  it('6. a 308 with a shorter committed range resends from the committed offset', async () => {
    pacingInput = { phase: 'in-call', quality: 'excellent' };
    putQueue = [{ status: 308, range: 'bytes=0-131071' }, { status: 200, range: null }];
    await save({ seq: 0, bytes: 512 * KIB, track: 'audio' });
    uploader.start();
    await waitFor(async () => (await pending()).length === 0, 'removed');
    const ranges = putCalls().map((c) => c.range);
    expect(ranges[0]).toBe('bytes 0-262143/*');
    expect(ranges[1]).toBe('bytes 131072-393215/*');
  });

  describe('during a call with a good connection (founder test: nothing left before the call ended)', () => {
    /** Each piece takes its share of the uplink, plus what the storage service adds to every piece. */
    const uplink = (bps: number, overheadMs = 0) => put.mockImplementation(async (_u: string, b: Blob | null, range: string) => {
      const bytes = b?.size ?? 0;
      clock += overheadMs + (bytes * 8 * 1000) / bps;
      const [, end, total] = /-(\d+)\/(\S+)/.exec(range)!;
      return total === '*' ? { status: 308, range: `bytes=0-${end}` } : { status: 200, range: null };
    });
    const tracks = () => sign.mock.calls.map((c) => (c[0] as SegmentMeta).track);

    it('the sound goes first, then the picture in growing pieces, before the call ends', async () => {
      pacingInput = { phase: 'in-call', quality: 'good' };
      uplink(15e6, 1000);
      await save({ seq: 0, bytes: 4096 * KIB });
      await save({ seq: 0, bytes: 160 * KIB, track: 'audio' });
      uploader.start();
      await waitFor(async () => (await pending()).length === 0, 'both sent in the call');
      expect(tracks()).toEqual(['audio', 'av']);
      expect(putCalls().map((c) => (c.size ?? 0) / KIB)).toEqual([160, 256, 512, 1024, 2048, 256]);
    });

    it('a muted person, whose sound is next to nothing, sends the picture too', async () => {
      pacingInput = { phase: 'in-call', quality: 'good' };
      uplink(15e6, 1000);
      await save({ seq: 0, bytes: 3 * KIB, track: 'audio' });
      await save({ seq: 0, bytes: 600 * KIB });
      uploader.start();
      await waitFor(async () => (await pending()).length === 0, 'both sent in the call');
    });

    it('on a 2 Mbit/s uplink the sound goes and the picture stops after one short trial, until two minutes later', async () => {
      pacingInput = { phase: 'in-call', quality: 'good' };
      uplink(2e6);
      await save({ seq: 0, bytes: 4096 * KIB });
      await save({ seq: 0, bytes: 160 * KIB, track: 'audio' });
      uploader.start();
      await flush(60);
      expect(putCalls().map((c) => (c.size ?? 0) / KIB)).toEqual([160, 256, 512]);
      await save({ seq: 1, bytes: 160 * KIB, track: 'audio' });
      await waitFor(async () => (await pending()).every((m) => m.track === 'av'), 'the sound still goes');
      // Three times the 655 ms the sound took.
      expect(sleeps.filter((ms) => ms > 1900 && ms < 2000).length).toBeGreaterThan(0);
      clock += 120_000;
      const before = putCalls().length;
      await waitFor(() => putCalls().length > before, 'tried again');
    });

    it('(finish r1) a new call starts its own trial: it may be on another network', async () => {
      pacingInput = { phase: 'in-call', quality: 'good' };
      uplink(1e6);
      await save({ seq: 0, bytes: 4096 * KIB });
      uploader.start();
      await flush(30);
      const held = putCalls().length;
      await flush(30);
      expect(putCalls().length).toBe(held);
      pacingInput = { phase: 'after-call' };
      uplink(15e6);
      await waitFor(async () => (await pending()).length === 0, 'sent after the call');
      pacingInput = { phase: 'in-call', quality: 'good' };
      await save({ seq: 1, bytes: 600 * KIB });
      await waitFor(async () => (await pending()).length === 0, 'the next call sends at once');
    });

    it('(finish r4) sound recorded while a long picture segment is being sent goes between two of its pieces', async () => {
      pacingInput = { phase: 'in-call', quality: 'good' };
      uplink(15e6, 1000);
      const plain = put.getMockImplementation()!;
      let added = false;
      put.mockImplementation(async (...a: Parameters<typeof plain>) => {
        if (!added) { added = true; await save({ seq: 0, bytes: 160 * KIB, track: 'audio' }); }
        return plain(...a);
      });
      await save({ seq: 0, bytes: 4096 * KIB });
      uploader.start();
      await waitFor(async () => (await pending()).length === 0, 'both sent');
      const ranges = putCalls().map((c) => c.range);
      expect(ranges[1]).toBe(`bytes 0-${160 * KIB - 1}/${160 * KIB}`);
      expect(ranges[2]).toBe(`bytes ${256 * KIB}-${768 * KIB - 1}/*`); // goes on where it was, without asking the storage
      expect(sign).toHaveBeenCalledTimes(2);
    });

    it('(finish r4) a picture piece the uplink suddenly cannot carry is cut short, and the picture held', async () => {
      uploader.stop();
      uploader = makeUploader({ pieceLimitMs: 20 });
      pacingInput = { phase: 'in-call', quality: 'good' };
      const signals: (AbortSignal | undefined)[] = [];
      put.mockImplementation((_u: string, _b: Blob | null, _r: string, signal?: AbortSignal) => new Promise((_res, rej) => {
        signals.push(signal);
        signal?.addEventListener('abort', () => rej(new Error('aborted')));
      }));
      await save({ seq: 0, bytes: 4096 * KIB });
      uploader.start();
      await waitFor(() => signals[0]?.aborted === true, 'cut short');
      put.mockClear();
      await flush(30);
      expect(put).not.toHaveBeenCalled(); // held, not retried
      uplink(15e6);
      await save({ seq: 0, bytes: 160 * KIB, track: 'audio' });
      await waitFor(async () => (await pending()).every((m) => m.track === 'av'), 'the sound goes');
    });

    it('(finish r1) the call ends during a long wait after a slow piece: the queue goes on at once', async () => {
      pacingInput = { phase: 'in-call', quality: 'good' };
      uplink(20e3); // a 60 s piece
      uploader.stop();
      uploader = makeUploader({ sleep: (ms) => new Promise((r) => { sleeps.push(ms); if (ms < 4000) setTimeout(r, 0); }) });
      await save({ seq: 0, bytes: 150 * KIB, track: 'audio' });
      await save({ seq: 1, bytes: 150 * KIB, track: 'audio' });
      uploader.start();
      await waitFor(() => sleeps.some((ms) => ms > 4000), 'the wait began');
      expect(Math.max(...sleeps)).toBeLessThanOrEqual(30_000);
      pacingInput = { phase: 'after-call' };
      uploader.poke();
      await waitFor(async () => (await pending()).length === 0, 'sent after the call');
    });

    it('an uplink that slows down while the picture is being sent stops it; the sound still goes', async () => {
      pacingInput = { phase: 'in-call', quality: 'good' };
      uplink(20e6);
      await save({ seq: 0, bytes: 160 * KIB, track: 'audio' });
      await save({ seq: 0, bytes: 4096 * KIB });
      uploader.start();
      await waitFor(() => putCalls().length >= 3, 'the picture is being sent');
      uplink(1e6);
      await flush(40);
      const sent = putCalls().length;
      await flush(40);
      expect(putCalls().length).toBe(sent);
      await save({ seq: 1, bytes: 160 * KIB, track: 'audio' });
      await waitFor(async () => (await pending()).every((m) => m.track === 'av'), 'the sound sent');
    });
  });

  it("7. signer refusal 'gone' removes every segment of that recording and forgets its ledger entry", async () => {
    sign.mockImplementation(async (m: SegmentMeta) => {
      if (m.recordingId === REC_A) throw new SignRefusedError('gone');
      throw new Error('network down');
    });
    await save({ recordingId: REC_A, seq: 0, bytes: 5 });
    await save({ recordingId: REC_B, seq: 0, bytes: 5 });
    await save({ recordingId: REC_A, seq: 1, bytes: 5 });
    ledger.openSpan(REC_A, DEV, 'av', 0, 1);
    ledger.counted(REC_A, DEV, 'av', 0, 1);
    ledger.closeSpan(REC_A, DEV, 'av', 0);
    expect(ledger.owed().some((d) => d.recordingId === REC_A)).toBe(true);
    uploader.start();
    await waitFor(async () => (await pending()).every((m) => m.recordingId === REC_B), 'rec A removed');
    const left = await pending();
    expect(left.map((m) => `${m.recordingId}/${m.seq}`)).toEqual([`${REC_B}/0`]);
    expect(ledger.owed().some((d) => d.recordingId === REC_A)).toBe(false);
    expect(reportFinish).not.toHaveBeenCalled();
  });

  it("8. refusal 'not_yours' drops only that segment", async () => {
    sign.mockImplementation(async (m: SegmentMeta) => {
      if (m.seq === 0) throw new SignRefusedError('not_yours');
      throw new Error('network down');
    });
    await save({ seq: 0, bytes: 5 });
    await save({ seq: 1, bytes: 5 });
    uploader.start();
    await waitFor(async () => (await pending()).length === 1, 'seq 0 dropped');
    await flush(5);
    expect((await pending()).map((m) => m.seq)).toEqual([1]);
  });

  it('9. a transient sign failure keeps the segment and retries', async () => {
    sign.mockRejectedValueOnce(new Error('boom'));
    await save({ seq: 0, bytes: 5 });
    uploader.start();
    await waitFor(() => sign.mock.calls.length >= 2, 'sign retried');
    await waitFor(async () => (await pending()).length === 0, 'uploaded on retry');
    expect(sign.mock.calls.length).toBe(2);
  });

  it('10. a 412 from storage counts as done', async () => {
    putQueue = [{ status: 412, range: null }];
    await save({ seq: 0, bytes: 5 });
    uploader.start();
    await waitFor(async () => (await pending()).length === 0, 'removed');
    expect(put).toHaveBeenCalledTimes(1);
  });

  it("10b. (review r2, GLM 2) a sign refused as 'exists' counts as sent: removed once, never retried or uploaded", async () => {
    sign.mockImplementation(async () => { throw new SignRefusedError('exists'); });
    await save({ seq: 0, bytes: 5 });
    uploader.start();
    await waitFor(async () => (await pending()).length === 0, 'removed');
    await flush(5);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(put).not.toHaveBeenCalled();
  });

  it('11. a zero-byte segment is removed without sign or put', async () => {
    await save({ seq: 0, bytes: 0 });
    uploader.start();
    await waitFor(async () => (await pending()).length === 0, 'removed');
    expect(sign).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  describe('finish report', () => {
    it('12. sent once when spans are closed and nothing is pending; retried on retry; not while a segment is pending', async () => {
      ledger.openSpan(REC_A, DEV, 'av', 0, 123);
      ledger.counted(REC_A, DEV, 'av', 0, 0);
      ledger.counted(REC_A, DEV, 'av', 0, 1);
      uploader.start();
      await flush(15);
      expect(reportFinish).not.toHaveBeenCalled(); // span still open

      reportFinish.mockResolvedValueOnce('retry');
      ledger.closeSpan(REC_A, DEV, 'av', 0);
      await waitFor(() => reportFinish.mock.calls.length >= 1, 'sent once closed');
      // Review r1: a failed report waits (5 s first), never every idle tick.
      await flush(15);
      expect(reportFinish).toHaveBeenCalledTimes(1);
      clock += 5000;
      await waitFor(() => reportFinish.mock.calls.length >= 2, 'retried after its wait');
      expect(reportFinish.mock.calls[0]).toEqual([REC_A, DEV, [{ track: 'av', span: 0, segments: 2, started_server_ms: 123 }]]);
      await waitFor(() => ledger.owed().length === 0, 'ledger forgot it on ok');
      await flush(10);
      expect(reportFinish).toHaveBeenCalledTimes(2);
    });

    it('12c (review r1). failed reports back off 5 s doubling, per device', async () => {
      reportFinish.mockResolvedValue('retry');
      ledger.openSpan(REC_A, DEV, 'av', 0, 1);
      ledger.counted(REC_A, DEV, 'av', 0, 0);
      ledger.closeSpan(REC_A, DEV, 'av', 0);
      uploader.start();
      await waitFor(() => reportFinish.mock.calls.length >= 1, 'first try');
      clock += 5000;
      await waitFor(() => reportFinish.mock.calls.length >= 2, 'second try after 5 s');
      clock += 9999; // the next wait is 10 s
      await flush(15);
      expect(reportFinish).toHaveBeenCalledTimes(2);
      clock += 1;
      await waitFor(() => reportFinish.mock.calls.length >= 3, 'third try after 10 s');
    });

    it("12d (review r1). a report the server calls 'invalid' is logged and forgotten, never retried", async () => {
      const log = vi.fn();
      uploader = makeUploader({ log });
      reportFinish.mockResolvedValue('invalid');
      ledger.openSpan(REC_A, DEV, 'av', 0, 1);
      ledger.counted(REC_A, DEV, 'av', 0, 0);
      ledger.closeSpan(REC_A, DEV, 'av', 0);
      uploader.start();
      await waitFor(() => ledger.owed().length === 0, 'forgotten');
      clock += 10 * 60_000;
      await flush(15);
      expect(reportFinish).toHaveBeenCalledTimes(1);
      expect(log.mock.calls.flat().join(' ')).toMatch(/invalid/);
    });

    it('12b. not sent while a segment of that device is still pending', async () => {
      sign.mockRejectedValue(new Error('network down'));
      await save({ seq: 0, bytes: 5 });
      ledger.openSpan(REC_A, DEV, 'av', 0, 123);
      ledger.counted(REC_A, DEV, 'av', 0, 0);
      ledger.closeSpan(REC_A, DEV, 'av', 0);
      uploader.start();
      await waitFor(() => sign.mock.calls.length >= 2, 'looped at least twice');
      expect(reportFinish).not.toHaveBeenCalled();
      expect(ledger.owed().length).toBe(1);
    });

    it("13. another tab's open span is owed only once its beat is stale", async () => {
      const other = new FinishLedger(USER, storage, () => clock);
      other.openSpan(REC_A, DEV, 'av', 0, 7);
      other.counted(REC_A, DEV, 'av', 0, 0);
      const beat = clock;
      uploader.start();

      clock = beat + LEDGER_STALE_MS - 1;
      await flush(15);
      expect(ledger.owed()).toEqual([]);
      expect(reportFinish).not.toHaveBeenCalled();

      clock = beat + LEDGER_STALE_MS;
      await waitFor(() => reportFinish.mock.calls.length === 1, 'reported once stale');
      expect(reportFinish.mock.calls[0]).toEqual([REC_A, DEV, [{ track: 'av', span: 0, segments: 1, started_server_ms: 7 }]]);
    });

    it('14. a device whose spans all have 0 segments is forgotten without a report', async () => {
      ledger.openSpan(REC_A, DEV, 'av', 0, 1);
      ledger.closeSpan(REC_A, DEV, 'av', 0);
      expect(ledger.owed().length).toBe(1);
      uploader.start();
      await waitFor(() => ledger.owed().length === 0, 'forgotten');
      expect(reportFinish).not.toHaveBeenCalled();
    });
  });

  it('14 (review r1, spec §7). at start, segments stored more than 14 days ago are deleted; newer ones stay', async () => {
    pacingInput = { phase: 'in-call', quality: 'poor' }; // nothing is sent meanwhile
    await save({ seq: 0, bytes: 5 }); // storedAt 1
    await save({ seq: 1, bytes: 5 }); // storedAt 2
    clock = 2 + 14 * 24 * 3600_000; // the first is older than 14 days, the second exactly 14 days
    uploader.start();
    await waitFor(async () => (await pending()).length === 1, 'the old one purged');
    expect((await pending())[0].seq).toBe(1);
  });
});
