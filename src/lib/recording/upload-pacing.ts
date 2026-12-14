/**
 * @file upload-pacing.ts
 * @description P1799 Solution §5 and the first invariant: the video upload queue never delays audio or the live call.
 *
 * During the call nothing goes unless the call's connection quality is good. Then:
 *   - sound segments (160 KB every 10 s) go: the sound is what matters most, and it is as little as transcription sends;
 *   - the picture tries one small piece, then twice as much each time while every piece proves fast enough (PictureTrial).
 *     One slow piece stops it for two minutes, and one that takes over six seconds is cut short: a 2 Mbit/s uplink
 *     carries at most a short trial. Sound recorded meanwhile goes between two pieces;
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
/** The largest picture piece during a call. */
export const PIECE_PICTURE_MAX = 4 * 1024 * 1024;
/** How long a slow piece keeps the picture back. */
export const PICTURE_HOLD_MS = 120_000;
/** A piece that took longer than this is not followed by a larger one. */
const PIECE_AIM_MS = 2500;
/** A picture piece still on its way after this is cut short: the uplink slowed down under it. */
export const PICTURE_PIECE_LIMIT_MS = 6000;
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

/**
 * What a piece of this size must reach. The storage service adds up to about a second to every piece whatever its size
 * (measured on a 7 to 15 Mbit/s uplink: 160 KB at 0.4 to 1.4 Mbit/s, 1 MB at 4, 4 MB at 7 to 14), so a small piece
 * looks slow on any uplink and is asked for less.
 */
function minBpsFor(bytes: number): number {
  if (bytes < 512 * 1024) return 1_300_000;
  return bytes < 1024 * 1024 ? 2_200_000 : 2_500_000;
}

/** Whether the picture may go during this call, and in pieces of what size. One per call: the next may be on another network. */
export class PictureTrial {
  private size = PIECE_SMALL;
  private heldUntil = 0;

  /** The next piece's size, or null while the picture is held back. */
  pieceBytes(now: number): number | null {
    return now < this.heldUntil ? null : this.size;
  }

  /** The uplink has no room now: nothing for two minutes, then a small piece again. */
  hold(now: number): void {
    this.size = PIECE_SMALL;
    this.heldUntil = now + PICTURE_HOLD_MS;
  }

  /** A picture piece of `bytes` was stored after `tookMs`. An object's short last piece says nothing. */
  sent(bytes: number, tookMs: number, now: number): void {
    if (bytes < PIECE_SMALL) return;
    if ((bytes * 8 * 1000) / Math.max(1, tookMs) < minBpsFor(bytes)) {
      this.hold(now);
    } else if (tookMs <= PIECE_AIM_MS && bytes >= this.size) {
      this.size = Math.min(PIECE_PICTURE_MAX, this.size * 2);
    }
  }
}

/** What the queue does with a segment of this track: hold, or send one piece. `pictureBytes`: PictureTrial.pieceBytes. */
export function pacingDecision(input: PacingInput, track: SegmentTrack, pictureBytes: number | null): PacingDecision {
  if (input.phase === 'after-call') return { send: true, pieceBytes: PIECE_LARGE };
  if (!isGoodQuality(input.quality)) return { send: false, reason: 'quality' };
  if (track === 'audio') return { send: true, pieceBytes: PIECE_SMALL };
  return pictureBytes === null ? { send: false, reason: 'uplink' } : { send: true, pieceBytes: pictureBytes };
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
