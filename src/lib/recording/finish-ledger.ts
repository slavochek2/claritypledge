/**
 * @file finish-ledger.ts
 * @description P1799 §8: what each recording device of this browser has recorded, so the upload queue (uploader.ts) can
 * report it finished once nothing of it is left here. Kept in localStorage by person: a finish owed by a device that
 * reloaded or crashed is still sent at the next visit.
 */
import type { SegmentTrack } from './segment-store';

export interface LedgerSpan {
  track: SegmentTrack;
  span: number;
  segments: number;
  started_server_ms: number | null;
}

interface LedgerDevice {
  recordingId: string;
  deviceId: string;
  /** Spans still being recorded (by this tab or another of this person's tabs). */
  open: string[];
  spans: LedgerSpan[];
  /** Local time of the last write by a recorder: another tab's open span counts as abandoned only once this is stale. */
  beat?: number;
}

/** A recorder writes at least every segment (10 s); an open span not written for this long belongs to a page that is gone. */
export const LEDGER_STALE_MS = 60_000;

/** Per person: what each recording device of this browser recorded, until its finish report is accepted. */
export class FinishLedger {
  private readonly key: string;
  /** Spans this tab opened in this page load; any other open span is left over from a page that is gone. */
  private readonly live = new Set<string>();

  constructor(
    userId: string,
    private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeLocalStorage(),
    private readonly now: () => number = Date.now,
  ) {
    this.key = `cp-recording-ledger:${userId}`;
  }

  private read(): LedgerDevice[] {
    try {
      const raw = this.storage?.getItem(this.key);
      const v = raw ? JSON.parse(raw) : [];
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }

  private write(all: LedgerDevice[]): void {
    try {
      this.storage?.setItem(this.key, JSON.stringify(all));
    } catch {
      // Storage full or blocked: the in-memory recorder still finishes this visit; only a crash loses the report.
    }
  }

  private device(all: LedgerDevice[], recordingId: string, deviceId: string): LedgerDevice {
    let d = all.find((x) => x.recordingId === recordingId && x.deviceId === deviceId);
    if (!d) {
      d = { recordingId, deviceId, open: [], spans: [] };
      all.push(d);
    }
    return d;
  }

  openSpan(recordingId: string, deviceId: string, track: SegmentTrack, span: number, startedServerMs: number | null): void {
    const all = this.read();
    const d = this.device(all, recordingId, deviceId);
    const id = `${track}/${span}`;
    if (!d.spans.some((s) => s.track === track && s.span === span)) d.spans.push({ track, span, segments: 0, started_server_ms: startedServerMs });
    if (!d.open.includes(id)) d.open.push(id);
    d.beat = this.now();
    this.live.add(`${recordingId}/${deviceId}/${id}`);
    this.write(all);
  }

  /** A segment was stored: the span now has at least `seq + 1` segments. */
  counted(recordingId: string, deviceId: string, track: SegmentTrack, span: number, seq: number): void {
    const all = this.read();
    const d = this.device(all, recordingId, deviceId);
    const s = d.spans.find((x) => x.track === track && x.span === span);
    if (s && seq + 1 > s.segments) s.segments = seq + 1;
    d.beat = this.now();
    this.write(all);
  }

  closeSpan(recordingId: string, deviceId: string, track: SegmentTrack, span: number): void {
    const all = this.read();
    const d = this.device(all, recordingId, deviceId);
    d.open = d.open.filter((x) => x !== `${track}/${span}`);
    this.live.delete(`${recordingId}/${deviceId}/${track}/${span}`);
    this.write(all);
  }

  /** Devices whose finish is owed: no span open in this page load, and none written by another tab in the last minute. */
  owed(): LedgerDevice[] {
    const stale = (d: LedgerDevice) => d.open.length === 0 || this.now() - (d.beat ?? 0) >= LEDGER_STALE_MS;
    return this.read().filter((d) => d.open.every((id) => !this.live.has(`${d.recordingId}/${d.deviceId}/${id}`)) && stale(d));
  }

  forget(recordingId: string, deviceId?: string): void {
    this.write(this.read().filter((d) => !(d.recordingId === recordingId && (deviceId === undefined || d.deviceId === deviceId))));
  }
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
