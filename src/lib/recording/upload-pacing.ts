/**
 * @file upload-pacing.ts
 * @description P1799 Solution §5 and the first invariant: the video upload queue never delays audio or the live call.
 *
 * During the call, a piece is sent only while the call's connection quality is good AND the call connection's estimate of
 * available outgoing bitrate is at least 8 Mbit/s, so one 256 KiB piece occupies the uplink for at most about a quarter of
 * a second. After each piece the queue waits so its average stays at a quarter of that estimate, and every wait is at
 * least 1 s (a hidden tab's slowed timers then do not change the rate). A missing estimate counts as too low.
 *
 * After the call there is no call to protect: 8 MiB pieces back to back, no wait.
 *
 * Pieces are multiples of 256 KiB, the storage service's smallest resumable piece (only the last piece of an object may
 * be shorter).
 */

export const PIECE_SMALL = 256 * 1024;
export const PIECE_LARGE = 8 * 1024 * 1024;
export const MIN_IN_CALL_ESTIMATE_BPS = 8_000_000;
export const MIN_IN_CALL_WAIT_MS = 1000;
/** The share of the estimated uplink the queue may average during a call. */
export const IN_CALL_SHARE = 0.25;

/** The call engine's connection-quality values (livekit-client `ConnectionQuality`). */
export type CallQuality = 'excellent' | 'good' | 'poor' | 'lost' | 'unknown';

export type PacingInput =
  | { phase: 'in-call'; quality: CallQuality; estimateBps: number | null | undefined }
  | { phase: 'after-call' };

export type PacingDecision =
  | { send: false; reason: 'quality' | 'estimate' }
  | { send: true; pieceBytes: number; waitAfterMs: number };

export function isGoodQuality(q: CallQuality): boolean {
  return q === 'excellent' || q === 'good';
}

/** What the queue does next: hold, or send one piece of this size and then wait this long. */
export function pacingDecision(input: PacingInput): PacingDecision {
  if (input.phase === 'after-call') return { send: true, pieceBytes: PIECE_LARGE, waitAfterMs: 0 };
  if (!isGoodQuality(input.quality)) return { send: false, reason: 'quality' };
  const est = input.estimateBps;
  if (typeof est !== 'number' || !Number.isFinite(est) || est < MIN_IN_CALL_ESTIMATE_BPS) return { send: false, reason: 'estimate' };
  const allowedBps = est * IN_CALL_SHARE;
  const spacingMs = ((PIECE_SMALL * 8) / allowedBps) * 1000;
  return { send: true, pieceBytes: PIECE_SMALL, waitAfterMs: Math.max(MIN_IN_CALL_WAIT_MS, Math.ceil(spacingMs)) };
}

/** The bytes of the next piece of an object: whole pieces, except the object's last. */
export function nextPieceLength(offset: number, total: number, pieceBytes: number): { length: number; last: boolean } {
  const left = Math.max(0, total - offset);
  if (left <= pieceBytes) return { length: left, last: true };
  return { length: pieceBytes, last: false };
}
