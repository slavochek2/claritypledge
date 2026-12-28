/**
 * @file slice-recorder.ts
 * @description P1236 Decision 1: turns one `MediaStream` into a series of 5-second
 * 16 kHz mono 16-bit WAV slices, emitted every 4 seconds.
 *
 * Each slice carries **1 second of lead-in overlap**: slice N re-sends the last second of
 * audio that slice N-1 already contained. That is not redundancy for its own sake —
 * Finding 8 measured a clean 4-second cut destroying the word straddling the boundary
 * ("doesn't" came back as "that"). The overlap recovers it, at the cost of duplicating
 * ~23 words across the corpus, which the server de-duplicates
 * (`supabase/functions/transcribe-slice/dedup.ts`).
 *
 * WHAT IS TESTABLE HERE, AND WHAT IS NOT. `RingBuffer`, `resampleTo` and `encodeWav` are
 * pure and are unit-tested in `slice-recorder.test.ts`. `createSliceRecorder` touches
 * `AudioContext`, `audioWorklet.addModule` and a real microphone stream — none of which
 * jsdom provides — so it is NOT unit-tested and must not be reported as verified. Its
 * shape is the one measured on the physical Galaxy S22 in Stage A
 * (`scripts/p1236-stagea-probe/`), where the tap held exactly 48000 frames/second with a
 * `MediaRecorder` attached to the same stream.
 */
import { withDeadline } from '@/lib/with-deadline';
import { callPlace, PlaceTrack } from './call-place-signal';
import { watchContext } from './context-gap';

/** Bound on the one-time audio-setup awaits (`resume`, `addModule`). Generous next to the
 *  ~15 s network deadlines because this is a same-origin asset on an already-warm
 *  connection: if it has not loaded in 10 s it is not going to, and waiting longer only
 *  delays telling the participant that live text will not start. */
export const AUDIO_SETUP_TIMEOUT_MS = 10_000;

/** The format `audio.py` already decodes to before Whisper, and what `validate.ts` on the
 *  ingest side accepts — exact match, not a minimum. */
export const TARGET_SAMPLE_RATE = 16_000;

/** P1307 D5: a slice every 13 s, each carrying 1 s of lead-in, so a steady-state slice is
 *  14 s. Measured 2026-09-11 against 4 s on the same real room audio: invented non-Latin
 *  characters 37 → 2, word error against the whole-file transcript 55.2% → 30.0%.
 *  transcribe-slice/validate.ts bounds a slice at 17 s and MUST move with this. The lead-in
 *  is unchanged and stays in sync with `dedup.ts`'s OVERLAP_SECONDS. */
export const SLICE_INTERVAL_MS = 13_000;
export const LEAD_IN_MS = 1_000;

/** P1307 Part 4: on stop, the audio gathered since the last tick is sent as one final slice —
 *  otherwise up to 13 s of the last utterance never reaches live text. Below this length the
 *  flush is skipped. P1861: shorter than any spoken word (a clipped "no" before a mute counts), because the live text may
 *  be the final one. The worker's SHORT_TAIL_MS (services/transcribe-room-batch/live_route.py) must move with this. */
export const FINAL_SLICE_MIN_MS = 150;

/** P1596: the room archive is cut from the same PCM tap, in self-contained WAV chunks of this length,
 *  with no overlap. A tail shorter than ARCHIVE_TAIL_MIN_MS is not worth a chunk. */
export const ARCHIVE_CHUNK_MS = 30_000;
export const ARCHIVE_TAIL_MIN_MS = 250;

/** Headroom over one slice, so a late timer tick does not read past the write pointer and
 *  silently lose the oldest part of the slice it is assembling. */
const BUFFER_SECONDS = (SLICE_INTERVAL_MS + LEAD_IN_MS) / 1000 + 1;

/**
 * A fixed-capacity circular sample buffer.
 *
 * Fixed capacity is the point: a growing array would make memory a function of session
 * length, and this runs for up to three hours on a phone. Nothing older than
 * BUFFER_SECONDS is recoverable, which is exactly the retention this design wants — the
 * slice that was sent is the only copy that leaves.
 */
export class RingBuffer {
  private readonly data: Float32Array;
  /** Total samples ever written. Beyond `capacity` the oldest are already overwritten. */
  private written = 0;

  constructor(readonly capacity: number) {
    this.data = new Float32Array(capacity);
  }

  get length(): number {
    return Math.min(this.written, this.capacity);
  }

  push(chunk: Float32Array): void {
    if (chunk.length >= this.capacity) {
      // A chunk larger than the whole buffer can only mean the tail of it survives, and
      // it is written at offset 0 — so the write pointer must be REALIGNED to 0 rather
      // than advanced by the chunk length. Advancing it leaves `written % capacity`
      // pointing into the middle of data that was laid down from the start, and readLast
      // then unwraps from the wrong place: the right samples, the right count, and the two
      // halves of the slice swapped. Silent, and unintelligible to a transcriber.
      this.data.set(chunk.subarray(chunk.length - this.capacity));
      this.written = Math.max(this.capacity, Math.ceil((this.written + chunk.length) / this.capacity) * this.capacity);
      return;
    }
    const start = this.written % this.capacity;
    const firstRun = Math.min(chunk.length, this.capacity - start);
    this.data.set(chunk.subarray(0, firstRun), start);
    if (firstRun < chunk.length) this.data.set(chunk.subarray(firstRun), 0);
    this.written += chunk.length;
  }

  /** The most recent `count` samples in order, or everything held if fewer exist. */
  readLast(count: number): Float32Array {
    const available = Math.min(count, this.length);
    const out = new Float32Array(available);
    const end = this.written % this.capacity;
    const start = ((end - available) % this.capacity + this.capacity) % this.capacity;
    if (start + available <= this.capacity) {
      out.set(this.data.subarray(start, start + available));
    } else {
      const firstRun = this.capacity - start;
      out.set(this.data.subarray(start, this.capacity), 0);
      out.set(this.data.subarray(0, available - firstRun), firstRun);
    }
    return out;
  }
}

/**
 * Downsamples by averaging every source sample that falls inside an output sample's window.
 *
 * Box averaging, not decimation. Dropping every third sample of 48 kHz audio folds
 * everything above 8 kHz back down into the speech band as alias noise — audible as a
 * metallic rasp, and fed to a transcriber as if it were speech. The box average is a crude
 * low-pass; it is not a windowed-sinc, and it does not need to be, because the browser
 * resamples for us whenever `AudioContext({ sampleRate })` is honoured and this path only
 * runs when it is not.
 *
 * Upsampling is not attempted: a capture rate below 16 kHz cannot be made into 16 kHz audio,
 * only into 16 kHz-shaped audio, and the honest response is to send what we have.
 */
export function resampleTo(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || fromRate <= 0 || toRate <= 0) return samples;
  if (fromRate < toRate) return samples;
  const ratio = fromRate / toRate;
  const outLength = Math.floor(samples.length / ratio);
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += samples[j];
    out[i] = end > start ? sum / (end - start) : 0;
  }
  return out;
}

/**
 * Canonical 44-byte-header PCM WAV, mono 16-bit.
 *
 * `validate.ts` on the ingest side derives the slice's DURATION from this header and
 * refuses anything over 8 seconds, because P1237 RQ5 measured Gemini accepting over-long
 * audio, billing it in full and silently returning only the opening five minutes. So the
 * header is not decoration: it is the declaration the server checks. Keep the data-chunk
 * size honest.
 */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const put = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
  };

  put(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  put(8, 'WAVE');
  put(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate: 1 channel * 16 bit
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  put(36, 'data');
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < samples.length; i++) {
    // Clamp before scaling: a float outside [-1, 1] (possible after gain or resampling
    // overshoot) would wrap around the int16 range and become a loud click.
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return bytes;
}

/**
 * Serializes slice uploads, so slice N+1 is never in flight while slice N still is.
 *
 * **Why this is not over-engineering.** The server assigns `spoken_at` at INSERT time and
 * de-duplicates against "this member's most recent row", read BEFORE a ~2 s Gemini call and
 * written after it — a read-modify-write window with no lock across it. Two overlapping
 * requests from the same member therefore (a) land in processing-completion order rather
 * than speech order, so the transcript renders out of order, and (b) both dedupe against
 * the same stale "previous", so the overlap survives.
 *
 * And overlap is not hypothetical. This spec's own measurement is p95 2.20-2.75 s, worst
 * 3.70 s per slice against a 4 s cadence — and it says in the same table that the figure
 * **excludes upload, queueing and render**. Add ~213 KB of base64 over a phone radio and
 * the worst case crosses the cadence.
 *
 * Serializing on the client is the fix that needs no new server state and no lock: if only
 * one request is ever in flight per member, "previous" is always genuinely previous and
 * completion order is capture order. Audio is not delayed by it — the WAV is encoded on the
 * cadence tick, from the ring buffer, and only its SEND waits.
 *
 * `maxPending` bounds the queue so a dead radio drops slices instead of growing without
 * limit on a phone. Dropping is a real loss of live text, and it is the right trade: the
 * archival upload path still carries every second of the audio, so the record is intact
 * and only the live view degrades.
 */
export function createSerialSender<T = void>(
  send: (wav: Uint8Array, sequence: number) => Promise<T>,
  options: {
    maxPending?: number;
    onError?: (err: unknown, sequence: number) => void;
    onDrop?: (sequence: number) => void;
    /** A slice reached the server and was accepted. Used to clear a stall indicator —
     *  without it, "no successes" and "no attempts" are indistinguishable to the caller,
     *  which is precisely how a jammed queue stayed invisible for a day (P1236). */
    onSuccess?: (sequence: number, result: T) => void;
  } = {},
): (wav: Uint8Array, sequence: number) => void {
  const maxPending = options.maxPending ?? 3;
  let tail: Promise<unknown> = Promise.resolve();
  let pending = 0;

  return (wav, sequence) => {
    if (pending >= maxPending) {
      // Drop the NEWEST rather than evicting the oldest: the queue is already ordered, and
      // reordering it here would re-create the exact defect this function exists to remove.
      options.onDrop?.(sequence);
      return;
    }
    pending++;
    tail = tail
      .then(() => send(wav, sequence))
      .then((result) => { options.onSuccess?.(sequence, result); })
      .catch((err) => { options.onError?.(err, sequence); })
      .finally(() => { pending--; });
  };
}

/** RMS of one block of samples, 0..1. Cheap enough to run on every worklet message. */
export function rootMeanSquare(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

/**
 * P1596: accumulates the tap's blocks and emits one WAV per `chunkMs` of audio, counted in SAMPLES (not by
 * timer, which a hidden Safari tab throttles). `flush` emits what is left. Each chunk is resampled and
 * encoded on its own, so every chunk is a complete file. Pure and unit-tested.
 */
export class ArchiveChunker {
  private blocks: Float32Array[] = [];
  private held = 0;
  private readonly chunkSamples: number;

  constructor(private readonly captureRate: number, chunkMs: number, private readonly emit: (wav: Uint8Array) => void) {
    this.chunkSamples = Math.round((chunkMs / 1000) * captureRate);
  }

  push(block: Float32Array): void {
    this.blocks.push(block);
    this.held += block.length;
    while (this.held >= this.chunkSamples) this.cut(this.chunkSamples);
  }

  /** Emit the remainder if it is at least `minMs` long; always empties the buffer. */
  flush(minMs: number): void {
    if (this.held > 0 && this.held >= (minMs / 1000) * this.captureRate) this.cut(this.held);
    this.blocks = [];
    this.held = 0;
  }

  private cut(count: number): void {
    const out = new Float32Array(count);
    let filled = 0;
    while (filled < count) {
      const block = this.blocks[0];
      const take = Math.min(block.length, count - filled);
      out.set(block.subarray(0, take), filled);
      filled += take;
      if (take === block.length) this.blocks.shift();
      else this.blocks[0] = block.subarray(take);
    }
    this.held -= count;
    this.emit(encodeWav(resampleTo(out, this.captureRate, TARGET_SAMPLE_RATE), TARGET_SAMPLE_RATE));
  }
}

/** P1861: where a piece sits in its run. endMs counts samples received by the recorder up to the end of the piece. */
export interface SlicePiece {
  endMs: number;
  last: boolean;
  /** P1908: the call's room all of this audio was recorded in; null when it was more than one, or not known. */
  place: string | null;
}

/**
 * P1861: what stop() does with the audio gathered since the last tick. A tail of at least FINAL_SLICE_MIN_MS is sent as
 * the final slice; a shorter one sends no audio, and the end marker closes the run instead (only when the run heard
 * anything at all). Pure, because createSliceRecorder itself cannot run in jsdom.
 */
export function decideStop(samplesSinceTick: number, samplesTotal: number, captureRate: number): 'final' | 'end' | 'none' {
  if (samplesSinceTick >= (FINAL_SLICE_MIN_MS / 1000) * captureRate) return 'final';
  return samplesTotal > 0 ? 'end' : 'none';
}

/** P1861: samples to milliseconds, for a piece's endMs. */
export function samplesToMs(samples: number, captureRate: number): number {
  return Math.round((samples / captureRate) * 1000);
}

export interface SliceRecorderOptions {
  /** P1596: one self-contained 16 kHz mono WAV per 30 s of audio, and the unfinished tail on stop().
   *  `isTail` is true only for the stop() flush. */
  onArchiveChunk?: (wav: Uint8Array, isTail: boolean) => void;
  archiveChunkMs?: number;
  /** Called with one encoded WAV per cadence tick. Sequence starts at 0 and only grows. */
  onSlice: (wav: Uint8Array, sequence: number, piece: SlicePiece) => void;
  /** P1861: stop() found no tail worth sending as a slice. No audio leaves; `sequence` is the next unused number and
   *  `endMs` the total heard, so the server can still tell that the run ended. Not called for a run that heard nothing. */
  onEnd?: (sequence: number, endMs: number) => void;
  /** Non-fatal problems (a failed worklet load, a dropped context). */
  onError?: (err: unknown) => void;
  /** P1307 D4: the input level of each worklet block, for the transient "…" speaking cue.
   *  Never persisted and never sent to the transcriber. */
  onLevel?: (rms: number) => void;
  /** P1596: the context was not running for this many ms (over 2 s) while capture was on; those samples never arrived. */
  onContextGap?: (ms: number) => void;
  /** Overridable for tests and for a future cadence change. */
  intervalMs?: number;
  leadInMs?: number;
}

export interface SliceRecorder {
  stop: () => void;
}

/**
 * Attaches a PCM tap to `stream` and starts emitting slices.
 *
 * Does NOT own the stream: the caller keeps it. Stopping this recorder must never stop the
 * tracks. P1596: the room archive is cut from this same tap; there is no MediaRecorder.
 */
export async function createSliceRecorder(
  stream: MediaStream,
  options: SliceRecorderOptions,
): Promise<SliceRecorder> {
  const intervalMs = options.intervalMs ?? SLICE_INTERVAL_MS;
  const leadInMs = options.leadInMs ?? LEAD_IN_MS;

  // Ask for 16 kHz directly so the browser's own resampler does the work. When the request
  // is not honoured the context reports its real rate and `resampleTo` covers the gap —
  // both paths produce a 16 kHz WAV, and the one taken is visible in ctx.sampleRate.
  let context: AudioContext;
  try {
    context = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
  } catch {
    context = new AudioContext();
  }
  // Autoplay policy can hand back a suspended context even after a user gesture.
  //
  // Deadlined for the same reason the module load below is: `resume()` settles when the
  // hardware is actually running, takes no signal, and on a device that never grants the
  // context it is one more await with no bottom.
  if (context.state === 'suspended') {
    await withDeadline(context.resume(), AUDIO_SETUP_TIMEOUT_MS, 'resuming the audio context');
  }

  try {
    // DEADLINED, and this is the point of the wrapper. `addModule` is a same-origin fetch
    // with no AbortSignal, awaited by `startCapture`, which the room page invokes as
    // `void startCapture(...)` AFTER it has already switched the view to the room. So a
    // module load that never settles leaves the participant looking at a room that says
    // "Listening" while nothing is captured, nothing is sent and no error is raised.
    //
    // The stall counter cannot cover this: it increments from the serial sender's
    // onError/onDrop, and no slice is ever attempted — so "no attempts" and "no failures"
    // are indistinguishable to it. Third instance of one defect in this feature (see
    // with-deadline.ts), and the only one upstream of every guard the other two added.
    await withDeadline(
      context.audioWorklet.addModule('/audio/pcm-tap-worklet.js'),
      AUDIO_SETUP_TIMEOUT_MS,
      'loading the audio worklet',
    );
  } catch (err) {
    // The worklet is fetched, not bundled, so this fails on a bad deploy or an offline
    // first load. Close the context before rethrowing: the caller's catch only sets a UI
    // message, and an abandoned AudioContext holds an audio hardware handle open for the
    // life of the page.
    await context.close().catch(() => {});
    throw err;
  }

  const captureRate = context.sampleRate;
  const ring = new RingBuffer(Math.ceil(BUFFER_SECONDS * captureRate));

  const source = context.createMediaStreamSource(stream);
  const tap = new AudioWorkletNode(context, 'pcm-tap');
  // Samples received since the last emitted slice — what the final flush on stop() sends.
  let samplesSinceTick = 0;
  // P1861: every sample this recorder received. A piece's endMs is counted from it, never from a clock.
  let samplesTotal = 0;
  let stopping = false;
  const places = new PlaceTrack();
  const archive = options.onArchiveChunk
    ? new ArchiveChunker(captureRate, options.archiveChunkMs ?? ARCHIVE_CHUNK_MS, (wav) => options.onArchiveChunk?.(wav, stopping))
    : null;
  tap.port.onmessage = (event: MessageEvent<Float32Array>) => {
    ring.push(event.data);
    archive?.push(event.data);
    places.note(samplesTotal, callPlace());
    samplesSinceTick += event.data.length;
    samplesTotal += event.data.length;
    options.onLevel?.(rootMeanSquare(event.data));
  };
  const unwatch = watchContext(context, (ms) => options.onContextGap?.(ms));
  source.connect(tap);
  // Deliberately NOT connected to context.destination: routing the microphone to the
  // speakers is feedback, not monitoring. An AudioWorkletNode pulls input without a
  // downstream connection, so the tap runs regardless.

  let sequence = 0;
  const emit = (sampleCount: number, last: boolean) => {
    const raw = ring.readLast(sampleCount);
    if (raw.length === 0) return;
    const at16k = resampleTo(raw, captureRate, TARGET_SAMPLE_RATE);
    options.onSlice(encodeWav(at16k, TARGET_SAMPLE_RATE), sequence++, { endMs: samplesToMs(samplesTotal, captureRate), last, place: places.of(raw.length, samplesTotal) });
  };

  const timer = setInterval(() => {
    try {
      // Slice 0 has no lead-in to take — nothing preceded it — so it is one interval long,
      // and every slice after it is interval + lead-in. The server does not care: it
      // de-duplicates against text, not against a declared overlap.
      samplesSinceTick = 0;
      emit(Math.ceil(((intervalMs + leadInMs) / 1000) * captureRate), false);
    } catch (err) {
      options.onError?.(err);
    }
  }, intervalMs);

  return {
    stop: () => {
      clearInterval(timer);
      unwatch();
      tap.port.onmessage = null;
      // P1307 Part 4: the final partial slice. Synchronous and BEFORE the graph is torn down,
      // so the caller's sender still receives it. Carries the usual lead-in so the server's
      // de-duplicator sees the same overlap shape as every other slice.
      try {
        const decision = decideStop(samplesSinceTick, samplesTotal, captureRate);
        if (decision === 'final') {
          emit(samplesSinceTick + Math.ceil((leadInMs / 1000) * captureRate), true);
        } else if (decision === 'end') {
          options.onEnd?.(sequence, samplesToMs(samplesTotal, captureRate));
        }
      } catch (err) {
        options.onError?.(err);
      }
      samplesSinceTick = 0;
      stopping = true;
      try {
        archive?.flush(ARCHIVE_TAIL_MIN_MS);
      } catch (err) {
        options.onError?.(err);
      }
      try {
        source.disconnect();
        tap.disconnect();
      } catch { /* already torn down */ }
      // The stream's tracks are the caller's; see the note above.
      void context.close();
    },
  };
}
