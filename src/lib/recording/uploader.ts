/**
 * @file uploader.ts
 * @description P1799 Solution §5, §6, §7, §8: the video upload queue. One per tab, for the signed-in person only.
 *
 * It drains the segment store (segment-store.ts) one segment at a time, in upload order (each span's header segment
 * first). For each segment the signer (call-recording edge function) starts a resumable upload of that one object; the
 * queue then sends it in pieces paced by upload-pacing.ts: during a call small pieces (the picture's grow while they prove fast) while the call's connection is good,
 * the sound first and the picture only where uploads show room for it; after the call 8 MiB pieces back to back. It never touches the in-memory audio
 * queue of transcription, so audio never waits on video (first invariant).
 *
 * A segment is deleted locally once storage confirms it (§7). When the signer answers `gone` (the recording was deleted,
 * expired or discarded) every local segment of that recording is deleted. A segment the signer will never accept for this
 * person (not their device, a malformed request) is dropped rather than retried for ever.
 *
 * Finishing (§8): once a recording device of this tab has stopped recording (the ledger marks its spans closed) and none of
 * its segments are left locally, the queue sends one finish report with its segment counts per span (finish-ledger.ts).
 */
import { PICTURE_PIECE_LIMIT_MS, PictureTrial, nextPieceLength, pacingDecision, waitAfterPiece, type PacingInput } from './upload-pacing';
import { segmentKey, type SegmentId, type SegmentMeta, type SegmentStore } from './segment-store';
import type { FinishLedger, LedgerSpan } from './finish-ledger';

/** A segment the signer refused for good: dropped, never retried ('exists': it is already in the bucket, so it counts as sent). */
export type SignRefusal = 'gone' | 'exists' | 'not_yours' | 'bad_request';

export interface SignedUpload {
  uploadUrl: string;
}

export interface UploaderDeps {
  store: SegmentStore;
  userId: string;
  /** Starts the resumable upload of one segment. Throws `{ refusal }` for a final refusal, anything else to retry later. */
  sign(meta: SegmentMeta): Promise<SignedUpload>;
  /** One PUT of the resumable protocol; the queue reads only status and the Range header. */
  put(url: string, body: Blob | null, contentRange: string, signal?: AbortSignal): Promise<{ status: number; range: string | null }>;
  /** Tests only: how long one picture piece may take during a call. */
  pieceLimitMs?: number;
  /** Where the call is: pacing input (in a call: its quality; otherwise after-call). */
  pacing(): PacingInput;
  /** 'invalid': the server will never accept this report (it is logged and forgotten); 'retry' waits, backing off. */
  reportFinish(recordingId: string, deviceId: string, spans: LedgerSpan[]): Promise<'ok' | 'gone' | 'invalid' | 'retry'>;
  ledger: FinishLedger;
  sleep(ms: number): Promise<void>;
  now?(): number;
  /** Progress for the exit screen. */
  onProgress?(p: { pendingBytes: number; pendingSegments: number }): void;
  log?(msg: string): void;
}

export class SignRefusedError extends Error {
  constructor(readonly refusal: SignRefusal) {
    super(`upload refused: ${refusal}`);
  }
}

/** Backoff after a failure that may pass: 2 s doubling to 60 s. */
const BACKOFF_MIN_MS = 2000;
const BACKOFF_MAX_MS = 60_000;
/** While nothing may be sent (a poor call, or nothing pending), the queue looks again this often. */
const IDLE_MS = 2000;
/** A finish report that failed waits 5 s doubling to 5 minutes, per device (review r1: never every idle tick). */
const FINISH_BACKOFF_MIN_MS = 5000;
const FINISH_BACKOFF_MAX_MS = 5 * 60_000;

// ── The finish ledger ────────────────────────────────────────────────────────

// ── The queue ────────────────────────────────────────────────────────────────

/** Parses a resumable upload's `Range: bytes=0-N` into the next offset (N + 1), or 0 when nothing was stored. */
export function committedOffset(range: string | null): number {
  const m = range ? /bytes=0-(\d+)/.exec(range) : null;
  return m ? Number(m[1]) + 1 : 0;
}

const idOf = (m: SegmentMeta): SegmentId => ({
  userId: m.userId, recordingId: m.recordingId, deviceId: m.deviceId, track: m.track, span: m.span, seq: m.seq,
});

/** A started upload. `at`: how far the storage said it got, or null when the last request left that open. */
interface UploadSession {
  url: string;
  at: number | null;
  /** The last offset the server confirmed, for the progress shown. */
  done: number;
}

export class RecordingUploader {
  /** The queue as last listed. */
  private pending: SegmentMeta[] = [];
  private running = false;
  private stopped = false;
  private wake: (() => void) | null = null;
  private backoff = BACKOFF_MIN_MS;
  /** Session URIs already started, by segment key: a retry resumes the same session instead of signing again. */
  private readonly sessions = new Map<string, UploadSession>();
  /** Finish reports that failed: when each device may try again, and its next wait. */
  private readonly finishWait = new Map<string, { at: number; ms: number }>();
  private purged = false;
  private picture = new PictureTrial();
  private lastPhase: PacingInput['phase'] = 'after-call';

  constructor(private readonly d: UploaderDeps) {}

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  /** Starts the loop (idempotent). It runs until `stop()`; with nothing to do it looks again every couple of seconds. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.stopped = false;
    void this.loop().finally(() => { this.running = false; });
  }

  stop(): void {
    this.stopped = true;
    this.wake?.();
  }

  /** A new segment was stored, or the call ended: look now rather than at the next idle tick. */
  poke(): void {
    this.wake?.();
  }

  /** Waits `ms`; true when it was woken before that. */
  private async pause(ms: number): Promise<boolean> {
    const woken = await Promise.race([
      this.d.sleep(ms).then(() => false),
      new Promise<boolean>((r) => { this.wake = () => r(true); }),
    ]);
    this.wake = null;
    return woken;
  }

  /** What is left, without the part of a half-sent segment that is already there. */
  private progress(): void {
    const left = this.pending.reduce((n, m) => n + m.bytes - (this.sessions.get(segmentKey(m))?.done ?? 0), 0);
    this.d.onProgress?.({ pendingBytes: left, pendingSegments: this.pending.length });
  }

  private async loop(): Promise<void> {
    if (!this.purged) {
      this.purged = true;
      // §7: anything still local after 14 days goes (review r1: nothing called this).
      await this.d.store.purgeOld(this.now()).catch(() => 0);
    }
    while (!this.stopped) {
      const pending = await this.d.store.pending(this.d.userId);
      this.pending = pending;
      this.progress();
      // Finish r6: nothing is reported finished while segments may be there unseen.
      if (!this.d.store.mayHoldMore) await this.finishOwed(pending);
      const next = this.nextOf(pending);
      if (!next) {
        await this.pause(IDLE_MS);
        continue;
      }
      try {
        await this.uploadOne(next);
        this.backoff = BACKOFF_MIN_MS;
      } catch (e) {
        if (e instanceof SignRefusedError) {
          await this.refused(next, e.refusal);
          continue;
        }
        if (e instanceof HoldError) {
          if (!e.next) await this.pause(IDLE_MS);
          continue;
        }
        this.d.log?.(`upload retry: ${e instanceof Error ? e.message : 'failed'}`);
        await this.pause(this.backoff);
        this.backoff = Math.min(this.backoff * 2, BACKOFF_MAX_MS);
      }
    }
  }

  /** The next segment to send. During a call the sound goes before the picture; with nothing allowed, the queue waits. */
  private nextOf(pending: SegmentMeta[]): SegmentMeta | undefined {
    const { phase } = this.d.pacing();
    // Finish r1 (Gemini 3): a call may run on another network than the uploads before it, so it tries its own.
    if (phase === 'in-call' && this.lastPhase !== 'in-call') this.picture = new PictureTrial();
    this.lastPhase = phase;
    if (phase === 'after-call') return pending[0];
    return [...pending.filter((m) => m.track === 'audio'), ...pending].find((m) => this.decide(m).send);
  }

  private decide(m: SegmentMeta) {
    return pacingDecision(this.d.pacing(), m.track, this.picture.pieceBytes(this.now()));
  }

  /** A stored picture piece tells how fast the uplink is; a refused one does not. */
  private notePicture(m: SegmentMeta, status: number, bytes: number, tookMs: number): void {
    if (m.track === 'av' && [200, 201, 308].includes(status)) this.picture.sent(bytes, tookMs, this.now());
  }

  private async refused(m: SegmentMeta, why: SignRefusal): Promise<void> {
    if (why === 'gone') {
      // §7: deleted, expired or discarded: everything of that recording on this device goes, and nothing is owed.
      await this.d.store.removeRecording(this.d.userId, m.recordingId).catch(() => 0);
      this.d.ledger.forget(m.recordingId);
      return;
    }
    if (why !== 'exists') this.d.log?.(`segment dropped: ${why}`);
    await this.d.store.remove(idOf(m)).catch(() => undefined);
  }

  private async uploadOne(m: SegmentMeta): Promise<void> {
    const rec = await this.d.store.get(idOf(m));
    if (!rec) return; // removed meanwhile
    const total = rec.blob.size;
    if (total === 0) {
      // Never an object of nothing (INBOX-481 5): the recorder does not count empty hand-overs, so none is expected.
      await this.d.store.remove(idOf(m));
      return;
    }
    // Nothing goes on the network while the call may not be disturbed: not even the signing or a session query.
    if (!this.decide(m).send) throw new HoldError();
    const key = rec.key;
    const session = await this.sessionFor(m, key, total);
    let offset = session.at ?? 0;
    let lastTook: number | null = null;
    while (offset < total) {
      const decision = this.decide(m);
      if (!decision.send) throw new HoldError();
      const { length, last } = nextPieceLength(offset, total, decision.pieceBytes);
      const piece = rec.blob.slice(offset, offset + length);
      const sentAt = this.now();
      session.at = null;
      const res = await this.putPiece(m, session.url, piece, `bytes ${offset}-${offset + length - 1}/${last ? total : '*'}`);
      const took = this.now() - sentAt;
      this.notePicture(m, res.status, length, took);
      if (res.status === 200 || res.status === 201) {
        offset = total;
        lastTook = took;
        break;
      }
      if (res.status === 308) {
        offset = committedOffset(res.range);
        session.at = offset;
        session.done = offset;
        this.progress();
      } else if (res.status === 404 || res.status === 410) {
        this.sessions.delete(key);
        throw new Error(`upload session ended (${res.status})`);
      } else if (res.status === 412) {
        // ifGenerationMatch=0 refused: the object already exists, so an earlier session finished it.
        offset = total;
        break;
      } else {
        throw new Error(`storage returned ${res.status}`);
      }
      await this.rest(took);
      if (this.stopped) throw new HoldError();
      if (await this.soundWaits(m)) throw new HoldError(true);
    }
    this.sessions.delete(key);
    await this.d.store.remove(idOf(m));
    if (lastTook !== null) await this.rest(lastTook);
  }

  /** The upload of this segment: the one already started, from where it got to, or a new one. */
  private async sessionFor(m: SegmentMeta, key: string, total: number): Promise<UploadSession> {
    const known = this.sessions.get(key);
    if (known) {
      known.at ??= await this.query(known.url, total);
      if (known.at >= 0) {
        known.done = known.at;
        this.progress();
        return known;
      }
      this.sessions.delete(key); // expired, or already finished: start again
    }
    const started: UploadSession = { url: (await this.d.sign(m)).uploadUrl, at: 0, done: 0 };
    this.sessions.set(key, started);
    return started;
  }

  /** Sends one piece. During a call a picture piece is cut short when the uplink cannot carry it in time. */
  private async putPiece(m: SegmentMeta, url: string, piece: Blob, range: string): Promise<{ status: number; range: string | null }> {
    if (m.track === 'audio' || this.d.pacing().phase === 'after-call') return this.d.put(url, piece, range);
    const cut = new AbortController();
    const timer = setTimeout(() => {
      if (this.d.pacing().phase === 'in-call') cut.abort();
    }, this.d.pieceLimitMs ?? PICTURE_PIECE_LIMIT_MS);
    try {
      return await this.d.put(url, piece, range, cut.signal);
    } catch (e) {
      if (!cut.signal.aborted) throw e;
      this.picture.hold(this.now());
      throw new HoldError();
    } finally {
      clearTimeout(timer);
    }
  }

  /** Sound recorded while a long picture segment is being sent goes before the rest of it. */
  private async soundWaits(m: SegmentMeta): Promise<boolean> {
    if (m.track === 'audio' || this.d.pacing().phase === 'after-call') return false;
    const pending = await this.d.store.pending(this.d.userId);
    return pending.some((p) => p.track === 'audio');
  }

  /** The wait after a piece, the last one of a segment included, so segments do not run into each other during a call. */
  private async rest(tookMs: number): Promise<void> {
    const until = this.now() + waitAfterPiece(this.d.pacing(), tookMs);
    // A new segment wakes the queue too, and waits its turn; the end of the call or a stop ends the wait.
    for (let left = until - this.now(); left > 0; left = until - this.now()) {
      const woken = await this.pause(left);
      if (!woken || this.stopped || this.d.pacing().phase === 'after-call') return;
    }
  }

  /** The stored offset of a session, or -1 when the session no longer exists or is already complete. */
  private async query(url: string, total: number): Promise<number> {
    // i18n-ignore: a request header
    const res = await this.d.put(url, null, `bytes */${total}`); // no answer: thrown, and asked again later
    if (res.status === 308) return committedOffset(res.range);
    if (res.status === 200 || res.status === 201) return total;
    if (res.status === 429 || res.status >= 500) throw new Error(`storage returned ${res.status}`); // passing: ask again
    return -1;
  }

  private async finishOwed(pending: SegmentMeta[]): Promise<void> {
    for (const dev of this.d.ledger.owed()) {
      if (pending.some((m) => m.recordingId === dev.recordingId && m.deviceId === dev.deviceId)) continue;
      const spans = dev.spans.filter((s) => s.segments > 0);
      if (spans.length === 0) {
        this.d.ledger.forget(dev.recordingId, dev.deviceId);
        continue;
      }
      const key = `${dev.recordingId}/${dev.deviceId}`;
      const wait = this.finishWait.get(key);
      if (wait && this.now() < wait.at) continue;
      let r: 'ok' | 'gone' | 'invalid' | 'retry';
      try {
        r = await this.d.reportFinish(dev.recordingId, dev.deviceId, spans);
      } catch {
        r = 'retry';
      }
      if (r === 'retry') {
        const ms = wait ? Math.min(wait.ms * 2, FINISH_BACKOFF_MAX_MS) : FINISH_BACKOFF_MIN_MS;
        this.finishWait.set(key, { at: this.now() + ms, ms });
        continue;
      }
      if (r === 'invalid') this.d.log?.('finish report refused as invalid: forgotten');
      this.finishWait.delete(key);
      this.d.ledger.forget(dev.recordingId, dev.deviceId);
    }
  }
}

/** Nothing may be sent right now (a poor call): not a failure, no backoff. */
class HoldError extends Error {
  /** `next`: another segment may go at once. */
  constructor(readonly next = false) {
    super('held');
  }
}
