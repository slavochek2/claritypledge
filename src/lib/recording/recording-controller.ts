/**
 * @file recording-controller.ts
 * @description P1799 Solution §1, §2, §9 and the invariant "Nobody is recorded without being told": this device's part
 * in the recording of the call it is in.
 *
 * The server holds the truth (get_call_recording_live). The controller reads it when told to (the call provider's poll,
 * a press, a data-channel nudge from the starter) and follows it:
 *   - a recording is running and this device does not record yet: it shows the notice and counts down 3 s from the moment
 *     it shows it, then joins and records (never before its own countdown ends);
 *   - the recording stopped: it stops at once;
 *   - Stop pressed during the countdown cancels at once and stops the recording for everyone.
 * A phone or tablet, a browser that cannot record, a 4th device of one person and a device whose audio graph cannot run
 * record nothing and say so (`cannot`), and the call goes on. Every read while a recording runs marks this person present
 * (phones included), so the combine job knows who was in the call.
 *
 * Camera (§2): while this device records, the call's camera is raised to up to 1920x1080 (the same opening, through the
 * call's own resize); the call keeps publishing a copy at 640x360, so the call's data does not change. The recording takes
 * its own copy after the raise, and stops it before every further resize. When recording ends the camera returns to the
 * call's size.
 */
import { sharedRead } from './shared-read';
import { CALL_CAMERA_CONSTRAINTS } from '@/lib/calls/call-config';
import { DeviceRecorder, type DeviceRecorderDeps, type RecorderFailure, type RecorderLike } from './device-recorder';
import { copyOf, type RecorderFormat } from './recorder-format';
import type { CameraResize, RecordingTap } from './recording-tap';
import { CLOCK_WINDOW_MS, ServerClock, localNow, sampleBurst } from './server-clock';
import type { SegmentStore, SegmentTrack } from './segment-store';
import type { FinishLedger } from './finish-ledger';

/** §1: each device counts down this long from showing the notice before it records. */
export const COUNTDOWN_MS = 3000;
/** §2: the source while recording, and while not. */
export const RECORDING_CAMERA_CONSTRAINTS: MediaTrackConstraints = {
  width: { ideal: 1920, max: 1920 },
  height: { ideal: 1080, max: 1080 },
};
/** §2: the size when the laptop cannot keep up with the call and a 1080p recording at once. */
export const RECORDING_CAMERA_CONSTRAINTS_720: MediaTrackConstraints = {
  width: { ideal: 1280, max: 1280 },
  height: { ideal: 720, max: 720 },
};

export type CannotReason = 'phone' | 'unsupported' | 'too_many_devices' | RecorderFailure;

export type MyRecordingState =
  | { kind: 'off' }
  | { kind: 'countdown'; recordingId: string; endsAt: number }
  | { kind: 'recording'; recordingId: string }
  | { kind: 'cannot'; recordingId: string; reason: CannotReason };

export interface LiveView {
  recordingId: string;
  startedBy: string;
  starterName: string;
  startedAt: string;
}

export interface RecordingSnapshot {
  live: LiveView | null;
  mine: MyRecordingState;
}

export interface RecordingApi {
  getLive(conversationId: string): Promise<(LiveView & { iRecord: boolean }) | null>;
  start(conversationId: string): Promise<{ ok: true; recordingId: string } | { ok: false; reason: string }>;
  join(recordingId: string, deviceId: string, label: string, container: 'webm' | 'mp4'):
    Promise<{ ok: true; nextAvSpan: number; nextAudioSpan: number } | { ok: false; reason: string }>;
  stop(recordingId: string): Promise<unknown>;
  present(recordingId: string, onPhone: boolean): Promise<boolean>;
  startSpan(recordingId: string, deviceId: string, track: SegmentTrack, span: number, startedServerMs: number | null): Promise<boolean>;
  serverNowMs(): Promise<number>;
}

export interface ControllerDeps {
  userId: string;
  conversationId: string;
  deviceId: string;
  /** "laptop" or similar, shown when one person has two devices in a recording. */
  label: string;
  onPhone: boolean;
  /** null when this browser cannot record a picture-and-sound and a sound file. */
  format: RecorderFormat | null;
  api: RecordingApi;
  store: SegmentStore;
  ledger: FinishLedger;
  /** A segment was stored: the upload queue looks now. */
  stored(): void;
  createRecorder: DeviceRecorderDeps['createRecorder'];
  createAudioContext: DeviceRecorderDeps['createAudioContext'];
  onChange(s: RecordingSnapshot): void;
  /** §1: the notice must be seen before the countdown, so a hidden tab waits until it is shown (review r1). */
  visible?(): boolean;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(t: unknown): void;
  now?(): number;
}

export class RecordingController implements RecordingTap {
  private live: LiveView | null = null;
  private mine: MyRecordingState = { kind: 'off' };
  private recorder: DeviceRecorder | null = null;
  private micSource: MediaStreamTrack | null = null;
  private micCopy: MediaStreamTrack | null = null;
  private cameraSource: MediaStreamTrack | null = null;
  private resize: CameraResize | null = null;
  /** The newest camera start: one overtaken while the camera was being resized starts nothing. */
  private cameraStart = 0;
  /** The camera was raised for this recording, so it goes back when this device stops. */
  private raised = false;
  private isMuted = false;
  private countdown: unknown = null;
  private clockTimer: unknown = null;
  private readonly clock = new ServerClock();
  /** Recordings this device is finished with (stopped, failed, cancelled): never joined again. */
  private readonly done = new Set<string>();
  private disposed = false;
  /** §2: once the call's video was held back by the CPU, this recording stays at 720p (no back and forth). */
  private reduced = false;

  constructor(private readonly d: ControllerDeps) {}

  snapshot(): RecordingSnapshot {
    return { live: this.live, mine: this.mine };
  }

  private set(next: Partial<RecordingSnapshot>): void {
    if ('live' in next) this.live = next.live ?? null;
    if (next.mine) this.mine = next.mine;
    // The call has closed it: a stop still on its way must not bring the label back on screen.
    if (!this.disposed) this.d.onChange(this.snapshot());
  }

  private timer(fn: () => void, ms: number): unknown {
    return (this.d.setTimer ?? ((f, m) => setTimeout(f, m)))(fn, ms);
  }

  private clear(t: unknown): void {
    if (t !== null) (this.d.clearTimer ?? ((x) => clearTimeout(x as ReturnType<typeof setTimeout>)))(t);
  }

  // ── Following the server ──────────────────────────────────────────────────

  /** Reads the call's recording and follows it; a press or a nudge during a read gets a newer one (shared-read.ts). */
  readonly refresh = sharedRead(() => this.read());

  private async read(): Promise<void> {
    if (this.disposed) return;
    let live: (LiveView & { iRecord: boolean }) | null;
    try {
      live = await this.d.api.getLive(this.d.conversationId);
    } catch {
      return; // a failed read changes nothing; the next one decides
    }
    if (this.disposed) return;
    const view = live ? { recordingId: live.recordingId, startedBy: live.startedBy, starterName: live.starterName, startedAt: live.startedAt } : null;
    const mineRec = this.mine.kind === 'off' ? null : this.mine.recordingId;
    if (mineRec && view?.recordingId !== mineRec) {
      // The recording this device was part of stopped (or was deleted): stop now.
      await this.endMine();
    }
    this.set({ live: view });
    if (!view) return;
    void this.d.api.present(view.recordingId, this.d.onPhone).catch(() => false);
    if (this.mine.kind === 'off' && !this.done.has(view.recordingId) && (this.d.visible?.() ?? true)) this.notice(view.recordingId);
  }

  /** The notice is on screen from now: count down, then record. A device that cannot record says so instead. */
  private notice(recordingId: string): void {
    const cannot: CannotReason | null = this.d.onPhone ? 'phone' : !this.d.format ? 'unsupported' : null;
    if (cannot) {
      this.done.add(recordingId);
      this.set({ mine: { kind: 'cannot', recordingId, reason: cannot } });
      return;
    }
    const endsAt = (this.d.now ?? Date.now)() + COUNTDOWN_MS;
    this.set({ mine: { kind: 'countdown', recordingId, endsAt } });
    this.countdown = this.timer(() => { void this.begin(recordingId); }, COUNTDOWN_MS);
  }

  private async begin(recordingId: string): Promise<void> {
    this.countdown = null;
    if (this.disposed || this.mine.kind !== 'countdown' || this.mine.recordingId !== recordingId) return;
    const format = this.d.format as RecorderFormat;
    let joined: Awaited<ReturnType<RecordingApi['join']>>;
    try {
      joined = await this.d.api.join(recordingId, this.d.deviceId, this.d.label, format.container);
    } catch {
      joined = { ok: false, reason: 'failed' };
    }
    // Re-check after every await: Stop, the end of the call or the recording's stop may have come meanwhile.
    if (this.disposed || this.mine.kind !== 'countdown' || this.mine.recordingId !== recordingId) return;
    if (!joined.ok) {
      this.done.add(recordingId);
      if (joined.reason === 'too_many_devices') this.set({ mine: { kind: 'cannot', recordingId, reason: 'too_many_devices' } });
      else this.set({ mine: { kind: 'off' } });
      return;
    }
    await sampleBurst(this.clock, () => this.d.api.serverNowMs()).catch(() => undefined);
    if (this.disposed || this.mine.kind !== 'countdown' || this.mine.recordingId !== recordingId) return;
    const rec = new DeviceRecorder({
      userId: this.d.userId, recordingId, deviceId: this.d.deviceId, format, store: this.d.store, ledger: this.d.ledger,
      serverNow: () => this.clock.toServer(localNow()),
      startSpan: (track, span, at) => this.d.api.startSpan(recordingId, this.d.deviceId, track, span, at),
      stored: () => this.d.stored(),
      onFailure: (reason) => this.failed(recordingId, reason),
      createRecorder: this.d.createRecorder, createAudioContext: this.d.createAudioContext,
    }, joined.nextAvSpan, joined.nextAudioSpan);
    this.recorder = rec;
    this.set({ mine: { kind: 'recording', recordingId } });
    this.micCopy = copyOf(this.micSource);
    if (!this.micCopy || !(await rec.start(this.micCopy, this.isMuted))) {
      if (!this.micCopy) this.failed(recordingId, 'audio_unavailable');
      return;
    }
    if (this.recorder !== rec) return;
    this.clockTimer = this.timer(() => this.tickClock(rec), CLOCK_WINDOW_MS);
    if (this.cameraSource) await this.startCamera(rec, this.cameraSource);
  }

  private tickClock(rec: DeviceRecorder): void {
    if (this.recorder !== rec || this.disposed) return;
    void sampleBurst(this.clock, () => this.d.api.serverNowMs()).catch(() => undefined);
    this.clockTimer = this.timer(() => this.tickClock(rec), CLOCK_WINDOW_MS);
  }

  private failed(recordingId: string, reason: RecorderFailure): void {
    this.done.add(recordingId);
    void this.stopLocal();
    this.set({ mine: reason === 'stopped_by_server' ? { kind: 'off' } : { kind: 'cannot', recordingId, reason } });
  }

  /** Stops this device's part (not the recording): recorder, copies, raised camera, clock. */
  private async stopLocal(): Promise<void> {
    this.clear(this.countdown);
    this.countdown = null;
    this.clear(this.clockTimer);
    this.clockTimer = null;
    const rec = this.recorder;
    this.recorder = null;
    this.reduced = false;
    this.micCopy?.stop();
    this.micCopy = null;
    const stopping = rec?.stop(); // stops the recording's copy now: the camera cannot be resized while it is live
    this.lowerCamera();
    await stopping;
  }

  private async endMine(): Promise<void> {
    if (this.mine.kind !== 'off') this.done.add(this.mine.recordingId);
    await this.stopLocal();
    this.set({ mine: { kind: 'off' } });
  }

  // ── Presses ──────────────────────────────────────────────────────────────

  /** Record: starts (or joins) the call's recording; this device then counts down like everyone else. */
  async pressStart(): Promise<{ ok: true } | { ok: false; reason: string }> {
    const r = await this.d.api.start(this.d.conversationId);
    if (!r.ok) return r;
    this.done.delete(r.recordingId);
    await this.refresh();
    return { ok: true };
  }

  /** Stop, for everyone. During the countdown it cancels at once (the UI asks no question then). */
  async pressStop(): Promise<boolean> {
    const rec = this.mine.kind !== 'off' ? this.mine.recordingId : this.live?.recordingId;
    await this.endMine();
    const told = rec ? await this.d.api.stop(rec).then(() => true, () => false) : true; // review r3: said, not swallowed
    await this.refresh();
    return told;
  }

  dispose(): Promise<void> {
    this.disposed = true;
    return this.stopLocal();
  }

  // ── The call's tap (RecordingTap) ────────────────────────────────────────

  mic(track: MediaStreamTrack | null): void {
    this.micSource = track;
    if (!this.recorder) return;
    const old = this.micCopy;
    this.micCopy = copyOf(track);
    if (this.micCopy) this.recorder.replaceMic(this.micCopy);
    old?.stop();
  }

  /** §2: the call reports whether its own sent video is held back by this laptop's CPU. */
  cpuPressure(limited: boolean): void {
    if (!limited || this.reduced || !this.recorder) return;
    this.reduced = true;
    // A recorder writes the camera's own size, so the picture stops, the camera shrinks, and a new span starts.
    void this.recorder.stopCamera();
    if (this.cameraSource) void this.startCamera(this.recorder, this.cameraSource);
  }

  muted(muted: boolean): void {
    this.isMuted = muted;
    this.recorder?.setMuted(muted);
  }

  camera(source: MediaStreamTrack | null, resize: CameraResize | null): void {
    const rec = this.recorder;
    if (this.cameraSource && this.cameraSource !== source) {
      // Off, switched or released: the copy stops now, in the same step as the call's own.
      void rec?.stopCamera();
      this.lowerCamera();
    }
    this.cameraSource = source;
    this.resize = resize;
    if (source && rec && this.mine.kind === 'recording') void this.startCamera(rec, source);
  }

  ended(): void {
    void this.endMine();
  }

  private async startCamera(rec: DeviceRecorder, source: MediaStreamTrack): Promise<void> {
    const start = ++this.cameraStart;
    this.raised = true;
    // No copy may be live while the camera changes size: a camera first seen before its publish finished is told again.
    void rec.stopCamera();
    // A camera that cannot reach 1080 or 720 records at its own maximum.
    await this.resize?.(this.reduced ? RECORDING_CAMERA_CONSTRAINTS_720 : RECORDING_CAMERA_CONSTRAINTS).catch(() => false);
    if (start !== this.cameraStart || this.recorder !== rec || this.cameraSource !== source || source.readyState !== 'live') return;
    rec.startCamera(copyOf(source));
  }

  /** The camera returns to the call's size (nothing to do when this device had not raised it). */
  private lowerCamera(): void {
    if (!this.raised) return;
    this.raised = false;
    void this.resize?.(CALL_CAMERA_CONSTRAINTS).catch(() => false);
  }
}

export type { RecorderLike };
