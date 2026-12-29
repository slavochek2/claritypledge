/**
 * @file recording-row-model.ts
 * @description P1799 (founder 2026-12-14): the words of the Recording row under a call line: its date and length, the size
 * of a video, whose a separate video is, and the name a file is saved under.
 */
import { t } from '@lingui/core/macro';
import type { CallRecordingListing, RecordingOutput } from '@/app/data/call-recordings';
import { RECORDING_COPY } from '@/app/components/calls/recording-copy';
import { viewerShortDate, viewerTime, type ViewerFormat } from '@/lib/viewer-time';

/** "45 sec", "12 min", "1 h 5 min". */
export function lengthText(ms: number): string {
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return t`${sec} sec`;
  const min = Math.round(sec / 60);
  if (min < 60) return t`${min} min`;
  return min % 60 === 0 ? t`${min / 60} h` : t`${Math.floor(min / 60)} h ${min % 60} min`;
}

/** "84 MB", "1.8 GB"; under a megabyte "1 MB". */
export function sizeText(bytes: number): string {
  const mb = bytes / 1_000_000;
  return mb < 999.5 ? t`${Math.max(1, Math.round(mb))} MB` : t`${(mb / 1000).toFixed(1)} GB`;
}

/** "14 Dec, 12:38 · 2 min"; no length while it still records. */
export function recordingMeta(r: Pick<CallRecordingListing, 'startedAt' | 'stoppedAt'>, opts: ViewerFormat = {}): string {
  const when = `${viewerShortDate(r.startedAt, opts)}, ${viewerTime(r.startedAt, opts)}`;
  return r.stoppedAt ? `${when} · ${lengthText(Date.parse(r.stoppedAt) - Date.parse(r.startedAt))}` : when;
}

/**
 * P1853: how long the server takes to join a recording: one video of everyone plus one per recorded device, each encoded over
 * the whole length. Fitted to the finished recordings there are (all under 3 min); every one within 25%.
 */
export function predictedJoinMs(lengthMs: number, devices: number): number {
  return 30_000 + 0.6 * lengthMs * (devices + 1);
}

/** How full the bar is, and the minutes left. Past the prediction the bar slows, never reaching 100, and the minutes go. */
export function joinProgress(passedMs: number, predictedMs: number): { percent: number; minutesLeft: number | null } {
  const passed = Math.max(0, passedMs);
  if (passed >= predictedMs) return { percent: Math.floor(99 - (9 * predictedMs) / passed), minutesLeft: null };
  return { percent: Math.floor((90 * passed) / predictedMs), minutesLeft: Math.ceil((predictedMs - passed) / 60_000) };
}

export interface SeparateVideo {
  output: RecordingOutput;
  who: string;
}

/** The one video of everyone, and each person's own. A person who recorded on two devices is told apart by the job's label. */
export function videosOf(r: CallRecordingListing, nameOf: (id: string) => string | null): { whole: RecordingOutput | null; separate: SeparateVideo[] } {
  const own = r.outputs.filter((o) => o.kind === 'track');
  const separate = own.map((output) => {
    const twice = own.filter((o) => o.user_id && o.user_id === output.user_id).length > 1;
    const name = output.user_id ? nameOf(output.user_id) : null;
    return { output, who: (twice && output.label) || name || output.label || RECORDING_COPY.someone };
  });
  return { whole: r.outputs.find((o) => o.kind === 'combined') ?? null, separate };
}

/** "Ann Lee 2026-12-14", and for a person's own video "Ann Lee 2026-12-14 Bob": the chat, the day (the reader's), the person. */
export function fileNameFor(chatName: string | undefined, startedAt: string, who?: string): string {
  const d = new Date(startedAt);
  const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  return [chatName?.trim() || t`Call recording`, day, who].filter(Boolean).join(' ');
}
