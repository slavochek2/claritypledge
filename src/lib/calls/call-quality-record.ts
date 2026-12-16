/**
 * @file call-quality-record.ts
 * @description P1862: the numbers of one person's side of a call: what their browser sent and received, and how the engine
 * rated their connection. Read from the browser's own statistics, which makes no network request, and added up into one
 * small record with no names, ids or content. No engine value is imported (P1749: app shell).
 */
import type { CallQuality } from '@/lib/recording/upload-pacing';
import type { CallRoom } from './call-config';
import { LOW_SENT_FPS } from './call-uplink';
import { isWeak, ratingOf } from './connection-rating';

/** A gap longer than this between two readings (a laptop that slept) counts as this long. */
export const MAX_STEP_MS = 10_000;
/** A call measured for less than this says nothing. */
export const MIN_MEASURED_MS = 10_000;

export interface QualitySample {
  rating: CallQuality;
  sentFps?: number;
  /** 0 to 1. */
  sentLoss?: number;
  /** What held the sent picture back. Left out when the browser does not say (Firefox). */
  limitedBy?: 'network' | 'computer' | 'nothing';
  receivedFps?: number;
  /** 0 to 1. */
  receivedLoss?: number;
  roundTripMs?: number;
}

type Report = { forEach(cb: (v: unknown) => void): void };
interface Stat {
  type?: string; kind?: string; id?: string; active?: boolean; framesPerSecond?: number; qualityLimitationReason?: string;
  fractionLost?: number; roundTripTime?: number; packetsLost?: number; packetsReceived?: number;
}
interface Pub { source?: string; isMuted?: boolean; track?: { sender?: { getStats(): Promise<unknown> }; receiver?: { getStats(): Promise<unknown> } } }
interface Person { connectionQuality?: string; getTrackPublications?(): Pub[] }

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

async function statsOf(from: { getStats(): Promise<unknown> } | undefined): Promise<Stat[]> {
  if (!from) return [];
  try {
    const out: Stat[] = [];
    ((await from.getStats()) as Report).forEach((v) => out.push(v as Stat));
    return out;
  } catch {
    return []; // these statistics are unavailable; the call goes on and the value is left out
  }
}

function readSentVideo(stats: Stat[], into: QualitySample): void {
  // Paused because nobody watches it: not a slow picture, and its loss is an old number. Without `active`, 0 cannot be
  // told from paused.
  const sending = stats.filter((s) => s.type === 'outbound-rtp' && s.kind === 'video' && (s.active ?? !!s.framesPerSecond));
  if (!sending.length) return;
  for (const s of sending) {
    if (num(s.framesPerSecond)) into.sentFps = s.framesPerSecond;
    const why = s.qualityLimitationReason;
    if (why !== undefined) into.limitedBy = why === 'bandwidth' ? 'network' : why === 'cpu' ? 'computer' : 'nothing';
  }
  for (const s of stats) if (s.type === 'remote-inbound-rtp' && s.kind === 'video' && num(s.fractionLost)) into.sentLoss = Math.max(0, s.fractionLost);
}

const roundTripsIn = (stats: Stat[]): number[] =>
  stats.flatMap((s) => (s.type === 'remote-inbound-rtp' && num(s.roundTripTime) ? [s.roundTripTime * 1000] : []));

const mean = (xs: number[]): number | undefined => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);

/** Reads a joined call. Keeps the received packet counts between readings: the browser only gives totals. */
export class QualityReader {
  private seen = new Map<string, { lost?: number; got: number }>();

  async read(room: CallRoom): Promise<QualitySample> {
    const me = room.localParticipant as unknown as Person;
    const others = [...room.remoteParticipants.values()] as unknown as Person[];
    const sample: QualitySample = { rating: ratingOf(me.connectionQuality) };
    const trips: number[] = [];
    for (const pub of me.getTrackPublications?.() ?? []) {
      const stats = await statsOf(pub.track?.sender);
      // A camera that is off keeps its last, old number. A muted microphone still sends.
      if (!pub.isMuted || pub.source === 'microphone') trips.push(...roundTripsIn(stats));
      // Alone in the call the engine holds the picture back, which is not a weak connection.
      if (pub.source === 'camera' && !pub.isMuted && others.length > 0) readSentVideo(stats, sample);
    }
    const trip = mean(trips);
    if (trip !== undefined) sample.roundTripMs = trip;
    // A hidden page receives no pictures on purpose, or only the floating window's small one: neither says how well pictures
    // arrive. The counts are dropped, so the hidden time is not added to the first reading after it.
    if (document.visibilityState === 'visible') await this.readReceived(others, sample);
    else this.seen.clear();
    return sample;
  }

  private async readReceived(others: Person[], into: QualitySample): Promise<void> {
    const fps: number[] = [];
    let lost = 0;
    let got = 0;
    const cams = others.flatMap((p) => (p.getTrackPublications?.() ?? []).filter((x) => x.source === 'camera' && !x.isMuted));
    const all = (await Promise.all(cams.map((c) => statsOf(c.track?.receiver)))).flat();
    for (const s of all) {
      if (s.type !== 'inbound-rtp' || s.kind !== 'video' || !s.id || !num(s.packetsReceived)) continue;
      const now = { lost: s.packetsLost, got: s.packetsReceived };
      const was = this.seen.get(s.id);
      this.seen.set(s.id, now);
      // No packets since the last reading: this person is on another page of tiles, or stalled. It cannot be told which.
      if (!was || now.got <= was.got) continue;
      if (num(now.lost) && num(was.lost)) {
        got += now.got - was.got;
        lost += Math.max(0, now.lost - was.lost);
      }
      if (num(s.framesPerSecond)) fps.push(s.framesPerSecond);
    }
    into.receivedFps = mean(fps);
    if (got > 0) into.receivedLoss = lost / (lost + got);
  }
}

/** A time-weighted average that knows when it was never measured. */
class Average {
  private sum = 0;
  private ms = 0;
  add(v: number | undefined, ms: number): void {
    if (v === undefined) return;
    this.sum += v * ms;
    this.ms += ms;
  }
  value(digits: number, scale = 1): number | undefined {
    return this.ms ? Number(((this.sum / this.ms) * scale).toFixed(digits)) : undefined;
  }
}

const seconds = (ms: number) => Math.round(ms / 1000);

/** Adds readings up into the record of one person's time in a call. */
export class QualityRecord {
  private last: number;
  private measured = 0;
  private rated = 0;
  private weak = 0;
  private sent = 0;
  private low = 0;
  private reasoned = 0;
  private byNetwork = 0;
  private byComputer = 0;
  private worstLoss: number | undefined;
  private readonly sentFps = new Average();
  private readonly sentLoss = new Average();
  private readonly gotFps = new Average();
  private readonly gotLoss = new Average();
  private readonly trip = new Average();

  constructor(private readonly startedAt: number) {
    this.last = startedAt;
  }

  /** A reading that failed: its time is not measured, and is not given to the next reading. */
  skip(now: number): void {
    this.last = now;
  }

  add(s: QualitySample, now: number): void {
    const ms = Math.min(MAX_STEP_MS, Math.max(0, now - this.last));
    this.last = now;
    this.measured += ms;
    if (s.rating !== 'unknown') this.rated += ms;
    if (isWeak(s.rating)) this.weak += ms;
    if (s.sentFps !== undefined) {
      this.sent += ms;
      if (s.sentFps < LOW_SENT_FPS) this.low += ms;
    }
    if (s.limitedBy) this.reasoned += ms;
    if (s.limitedBy === 'network') this.byNetwork += ms;
    if (s.limitedBy === 'computer') this.byComputer += ms;
    if (s.sentLoss !== undefined) this.worstLoss = Math.max(this.worstLoss ?? 0, s.sentLoss);
    this.sentFps.add(s.sentFps, ms);
    this.sentLoss.add(s.sentLoss, ms);
    this.gotFps.add(s.receivedFps, ms);
    this.gotLoss.add(s.receivedLoss, ms);
    this.trip.add(s.roundTripMs, ms);
  }

  /** The event's properties, or null when too little was measured. What was never measured is left out, never 0. */
  result(now: number): Record<string, number> | null {
    if (this.measured < MIN_MEASURED_MS) return null;
    const all: Record<string, number | undefined> = {
      call_s: seconds(now - this.startedAt),
      measured_s: seconds(this.measured),
      weak_s: this.rated ? seconds(this.weak) : undefined,
      sent_fps_avg: this.sentFps.value(1),
      sent_low_fps_s: this.sent ? seconds(this.low) : undefined,
      sent_loss_avg_pct: this.sentLoss.value(1, 100),
      sent_loss_max_pct: this.worstLoss === undefined ? undefined : Number((this.worstLoss * 100).toFixed(1)),
      limited_by_network_s: this.reasoned ? seconds(this.byNetwork) : undefined,
      limited_by_computer_s: this.reasoned ? seconds(this.byComputer) : undefined,
      received_fps_avg: this.gotFps.value(1),
      received_loss_avg_pct: this.gotLoss.value(1, 100),
      round_trip_avg_ms: this.trip.value(0),
    };
    return Object.fromEntries(Object.entries(all).filter((e): e is [string, number] => e[1] !== undefined));
  }
}
