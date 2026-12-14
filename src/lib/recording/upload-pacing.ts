/**
 * @file upload-pacing.ts
 * @description P1799 Solution §5 and the first invariant: the video upload queue never delays audio or the live call.
 *
 * During the call nothing goes unless the call's connection quality is good. Then:
 *   - sound segments (160 KB every 10 s) go: the sound is what matters most, and it is as little as transcription sends;
 *   - picture pieces go only once an upload has shown the uplink has room (MIN_PICTURE_BPS), so a 2 Mbit/s uplink never
 *     carries any. Every upload measures again, so an uplink that slows down stops the picture within one piece;
 *   - after each piece the queue waits three times as long as the piece took, at least 1 s, so it fills at most a quarter
 *     of the uplink (a hidden tab's slowed timers only make it slower).
 * The browser's own estimate (`availableOutgoingBitrate`) cannot be used: it never exceeds about twice what the call is
 * allowed to send (measured: 996 kbit/s for the call's 500 kbit/s, on an unlimited link), so it says nothing about room.
 *
 * After the call there is no call to protect: 8 MiB pieces back to back, no wait.
 *
 * Pieces are multiples of 256 KiB, the storage service's smallest resumable piece (only the last piece of an object may
 * be shorter).
 */

import type { SegmentTrack } from './segment-store';

export const PIECE_SMALL = 256 * 1024;
export const PIECE_LARGE = 8 * 1024 * 1024;
export const MIN_IN_CALL_WAIT_MS = 1000;
/** What an upload must have reached before picture pieces may go during a call: one piece then takes under a second. */
export const MIN_PICTURE_BPS = 2_500_000;
/** A shorter piece is mostly round trip, so it does not count as a measurement. */
export const MIN_MEASURED_BYTES = 64 * 1024;
/** Waiting this many times a piece's own duration leaves the queue a quarter of the uplink. */
const WAIT_PER_PIECE = 3;

/** The call engine's connection-quality values (livekit-client `ConnectionQuality`). */
export type CallQuality = 'excellent' | 'good' | 'poor' | 'lost' | 'unknown';

export type PacingInput =
  | { phase: 'in-call'; quality: CallQuality }
  | { phase: 'after-call' };

export type PacingDecision =
  | { send: false; reason: 'quality' | 'uplink' }
  | { send: true; pieceBytes: number };

export function isGoodQuality(q: CallQuality): boolean {
  return q === 'excellent' || q === 'good';
}

/** What the queue does with a segment of this track: hold, or send one piece. `measuredBps`: what the last upload reached. */
export function pacingDecision(input: PacingInput, track: SegmentTrack, measuredBps: number | null): PacingDecision {
  if (input.phase === 'after-call') return { send: true, pieceBytes: PIECE_LARGE };
  if (!isGoodQuality(input.quality)) return { send: false, reason: 'quality' };
  if (track === 'av' && (measuredBps ?? 0) < MIN_PICTURE_BPS) return { send: false, reason: 'uplink' };
  return { send: true, pieceBytes: PIECE_SMALL };
}

/** A stalled piece, or a laptop that slept during one, must not hold the queue for minutes. */
export const MAX_IN_CALL_WAIT_MS = 30_000;

/** How long to wait after a piece that took `tookMs`. */
export function waitAfterPiece(input: PacingInput, tookMs: number): number {
  return input.phase === 'after-call' ? 0 : Math.min(MAX_IN_CALL_WAIT_MS, Math.max(MIN_IN_CALL_WAIT_MS, Math.ceil(tookMs * WAIT_PER_PIECE)));
}

/** The bytes of the next piece of an object: whole pieces, except the object's last. */
export function nextPieceLength(offset: number, total: number, pieceBytes: number): { length: number; last: boolean } {
  const left = Math.max(0, total - offset);
  if (left <= pieceBytes) return { length: left, last: true };
  return { length: pieceBytes, last: false };
}
