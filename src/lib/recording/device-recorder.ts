/**
 * @file device-recorder.ts
 * @description P1799 Solution §3, §4, §9 and the invariants "Muted means not recorded" and "One microphone and one camera
 * opening per tab": what one device records for one recording.
 *
 * - A sound recorder runs for the whole recording from the device's own copy of the microphone, through an audio graph:
 *   source, then a gain set to zero while the call is muted, then a destination track the recorders read. A microphone
 *   switch reconnects the graph's source, so the recorders never see a track change. If the graph cannot run (suspended
 *   and not resumable), this device does not record and says so.
 * - A picture-and-sound recorder runs while the camera is on, from the recording's own copy of the camera plus the same
 *   gated sound, so lip sync is inside one file. Each camera-on period is a new span. Stopping the camera stops the copy in
 *   the same step (the caller stops the call's own in that step too).
 * - Every hand-over (one per 10 s) is written to the segment store BEFORE it is queued; an empty hand-over is not a segment
 *   (INBOX-481 5). Each segment carries its arrival in server time (§9).
 *
 * Nothing here opens a device: the caller hands over copies of the call's tracks (the microphone through P1688's owner).
 */
import { AUDIO_BITRATE, SEGMENT_MS, videoBitrateFor, type RecorderFormat } from './recorder-format';
import type { SegmentStore, SegmentTrack } from './segment-store';
import type { FinishLedger } from './finish-ledger';

/** The slice of MediaRecorder this module uses; tests stand in for it. */
export interface RecorderLike {
  state: 'inactive' | 'recording' | 'paused';
  ondataavailable: ((e: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror: ((e: unknown) => void) | null;
  start(timeslice: number): void;
  stop(): void;
}

export type RecorderFailure = 'audio_unavailable' | 'storage_full' | 'recorder_failed' | 'stopped_by_server';

export interface DeviceRecorderDeps {
  userId: string;
  recordingId: string;
  deviceId: string;
  format: RecorderFormat;
  store: SegmentStore;
  ledger: FinishLedger;
  /** Now, on the server's clock (epoch ms), or null before the first clock sample. */
  serverNow(): number | null;
  /** Records the span on the server; false when the recording no longer runs for this person. */
  startSpan(track: SegmentTrack, span: number, startedServerMs: number | null): Promise<boolean>;
  /** A segment was stored: the upload queue looks now. */
  stored(): void;
  /** This device stopped recording for a reason of its own; the recording goes on for everyone else. */
  onFailure(reason: RecorderFailure): void;
  createRecorder(stream: MediaStream, options: MediaRecorderOptions): RecorderLike;
  createAudioContext(): AudioContext;
  now?(): number;
}

/** How long a suspended audio graph may take to resume before this device gives up. */
const AUDIO_RESUME_MS = 3000;
/** Review r4: retries of a span's server record that failed, doubling from the first delay up to the last. */
export const SPAN_START_RETRY_MS = 1000;
export const SPAN_START_RETRY_MAX_MS = 30_000;

interface RunningSpan {
  track: SegmentTrack;
  span: number;
  seq: number;
  recorder: RecorderLike;
  /** Saves run one after another, so segment numbers follow hand-over order. */
  chain: Promise<void>;
  done: Promise<void>;
  copy?: MediaStreamTrack;
  /** A save failed: nothing later in this span is stored, so the span's count never promises a missing segment. */
  broken?: boolean;
}

export class DeviceRecorder {
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private gain: GainNode | null = null;
  private dest: MediaStreamAudioDestinationNode | null = null;
  private audio: RunningSpan | null = null;
  private av: RunningSpan | null = null;
  private nextAv: number;
  private nextAudio: number;
  private ended = false;
  /** The newest microphone and mute, kept from the start: both can change while the audio context resumes. */
  private mic: MediaStreamTrack | null = null;
  private muted = false;

  constructor(private readonly d: DeviceRecorderDeps, nextAvSpan: number, nextAudioSpan: number) {
    this.nextAv = nextAvSpan;
    this.nextAudio = nextAudioSpan;
  }

  get active(): boolean {
    return !this.ended && this.audio !== null;
  }

  /** Starts the sound recorder. False when the audio graph cannot run: this device records nothing and says so. */
  async start(mic: MediaStreamTrack, muted: boolean): Promise<boolean> {
    if (this.ended || this.audio) return false;
    this.mic = mic;
    this.muted = muted;
    let ctx: AudioContext;
    try {
      ctx = this.d.createAudioContext();
    } catch {
      this.fail('audio_unavailable');
      return false;
    }
    this.ctx = ctx;
    if (ctx.state !== 'running') {
      await Promise.race([ctx.resume().catch(() => undefined), new Promise((r) => setTimeout(r, AUDIO_RESUME_MS))]);
    }
    if (this.ended) return false; // stopped while resuming: re-check after every await
    if (ctx.state !== 'running') {
      this.fail('audio_unavailable');
      return false;
    }
    this.gain = ctx.createGain();
    this.gain.gain.value = this.muted ? 0 : 1;
    this.dest = ctx.createMediaStreamDestination();
    this.gain.connect(this.dest);
    this.connect(this.mic);
    this.audio = this.begin('audio', this.nextAudio++, new MediaStream(this.dest.stream.getAudioTracks()), {
      mimeType: this.d.format.audio, audioBitsPerSecond: AUDIO_BITRATE,
    });
    return this.audio !== null;
  }

  /** Muted means not recorded: the gain closes in the same step as the call's mute. */
  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gain) this.gain.gain.value = muted ? 0 : 1;
  }

  /** A microphone switch: the graph's source changes, the recorders never see it. */
  replaceMic(mic: MediaStreamTrack): void {
    this.mic = mic;
    if (!this.ctx || this.ended) return;
    this.connect(mic);
  }

  private connect(mic: MediaStreamTrack): void {
    if (!this.ctx || !this.gain) return;
    try {
      this.source?.disconnect();
    } catch {
      // already disconnected
    }
    this.source = this.ctx.createMediaStreamSource(new MediaStream([mic]));
    this.source.connect(this.gain);
  }

  /** The camera came on: a new picture-and-sound span from the recording's own copy. The copy is this recorder's to stop. */
  /** `null`: the browser would not make a copy (recorder-format.ts copyOf), so no picture span starts. */
  startCamera(copy: MediaStreamTrack | null): void {
    if (!copy) return;
    if (this.ended || !this.dest || this.av) {
      copy.stop();
      return;
    }
    const height = copy.getSettings?.().height ?? 720;
    const stream = new MediaStream([copy, ...this.dest.stream.getAudioTracks()]);
    this.av = this.begin('av', this.nextAv++, stream, {
      mimeType: this.d.format.video, videoBitsPerSecond: videoBitrateFor(height), audioBitsPerSecond: AUDIO_BITRATE,
    });
    if (!this.av) {
      copy.stop();
      return;
    }
    this.av.copy = copy;
    copy.addEventListener('ended', () => { void this.stopCamera(); }, { once: true });
  }

  /** The camera went off, was switched or released: the span ends and the copy stops now (the light goes off). */
  stopCamera(): Promise<void> {
    const span = this.av;
    if (!span) return Promise.resolve();
    this.av = null;
    span.copy?.stop();
    return this.finish(span);
  }

  /** Ends everything this device records for this recording; resolves once every segment handed over is stored. */
  async stop(): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    const spans = [this.av, this.audio].filter((s): s is RunningSpan => !!s);
    this.av = null;
    this.audio = null;
    for (const s of spans) s.copy?.stop();
    await Promise.all(spans.map((s) => this.finish(s)));
    try {
      this.source?.disconnect();
      await this.ctx?.close();
    } catch {
      // closing is best effort; nothing records from it any more
    }
  }

  private fail(reason: RecorderFailure): void {
    if (this.ended) return;
    this.d.onFailure(reason);
    void this.stop();
  }

  private begin(track: SegmentTrack, span: number, stream: MediaStream, options: MediaRecorderOptions): RunningSpan | null {
    let recorder: RecorderLike;
    try {
      recorder = this.d.createRecorder(stream, options);
    } catch {
      this.fail('recorder_failed');
      return null;
    }
    let stopped!: () => void;
    const done = new Promise<void>((r) => { stopped = r; });
    const s: RunningSpan = { track, span, seq: 0, recorder, chain: Promise.resolve(), done };
    const started = this.d.serverNow();
    const { recordingId, deviceId } = this.d;
    this.d.ledger.openSpan(recordingId, deviceId, track, span, started);
    recorder.ondataavailable = (e) => {
      if (!e.data || e.data.size === 0) return; // not a segment: never numbered, never expected
      const seq = s.seq++;
      const arrived = this.d.serverNow();
      s.chain = s.chain.then(async () => {
        if (s.broken) return;
        if (!(await this.save(track, span, seq, e.data, arrived))) s.broken = true;
      });
    };
    recorder.onstop = () => {
      // The last hand-over precedes the stop event; the span closes once it is stored.
      s.chain = s.chain.then(() => this.d.ledger.closeSpan(recordingId, deviceId, track, span));
      void s.chain.then(stopped);
    };
    recorder.onerror = () => {
      this.fail('recorder_failed');
    };
    try {
      recorder.start(SEGMENT_MS);
    } catch {
      this.d.ledger.closeSpan(recordingId, deviceId, track, span);
      this.fail('recorder_failed');
      return null;
    }
    this.announce(track, span, started, SPAN_START_RETRY_MS);
    return s;
  }

  /** Records the span on the server. A failed call is not a stop, but it is retried while this device records (review
   *  r4): with no span recorded at all, a Stop discards the recording, and every device then deletes its segments. */
  private announce(track: SegmentTrack, span: number, started: number | null, wait: number): void {
    void this.d.startSpan(track, span, started).then((running) => {
      if (!running) this.fail('stopped_by_server');
    }, () => {
      if (this.ended) return;
      setTimeout(() => { if (!this.ended) this.announce(track, span, started, Math.min(wait * 2, SPAN_START_RETRY_MAX_MS)); }, wait);
    });
  }

  private async save(track: SegmentTrack, span: number, seq: number, blob: Blob, arrivedServerMs: number | null): Promise<boolean> {
    const { userId, recordingId, deviceId } = this.d;
    const mime = track === 'av' ? this.d.format.video : this.d.format.audio;
    const result = await this.d.store.save(
      { userId, recordingId, deviceId, track, span, seq, mime, arrivedServerMs, storedAt: (this.d.now ?? Date.now)() },
      blob,
    ).catch(() => 'full' as const);
    if (result === 'full') {
      // Memory and IndexedDB are both full: this device stops so the call never runs out of memory (§4).
      this.fail('storage_full');
      return false;
    }
    this.d.ledger.counted(recordingId, deviceId, track, span, seq);
    this.d.stored();
    return true;
  }

  private finish(s: RunningSpan): Promise<void> {
    if (s.recorder.state !== 'inactive') {
      try {
        s.recorder.stop();
      } catch {
        s.recorder.onstop?.();
      }
    } else {
      s.recorder.onstop?.();
    }
    return s.done;
  }
}
