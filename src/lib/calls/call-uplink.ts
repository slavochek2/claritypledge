/**
 * @file call-uplink.ts
 * @description P1799 Solution §5: what the video upload queue reads during a call. The call's connection quality (the
 * engine's own signal, a string) and the call connection's `availableOutgoingBitrate` from the selected candidate pair
 * of any published track's sender. No engine value is imported: this module is in the app shell (P1749).
 */
import type { CallQuality } from '@/lib/recording/upload-pacing';
import type { CallRoom, CallUplink } from './call-config';

const QUALITIES: ReadonlySet<string> = new Set(['excellent', 'good', 'poor', 'lost', 'unknown']);

interface SenderLike {
  getStats(): Promise<RTCStatsReport>;
}

/** The estimate in a stats report: the nominated, succeeded candidate pair's `availableOutgoingBitrate`, or null. */
export function outgoingEstimate(report: Iterable<[string, unknown]> | { forEach(cb: (v: unknown) => void): void }): number | null {
  let best: number | null = null;
  const visit = (v: unknown) => {
    const s = v as { type?: string; state?: string; nominated?: boolean; selected?: boolean; availableOutgoingBitrate?: number };
    if (s?.type !== 'candidate-pair' || typeof s.availableOutgoingBitrate !== 'number') return;
    if (s.state !== 'succeeded' || (s.nominated === false && s.selected !== true)) return;
    best = Math.max(best ?? 0, s.availableOutgoingBitrate);
  };
  if ('forEach' in report && typeof report.forEach === 'function') report.forEach(visit);
  else for (const [, v] of report as Iterable<[string, unknown]>) visit(v);
  return best;
}

/** Below this sent frame rate (and not for want of bandwidth) the laptop is not keeping up (spec §2). */
export const LOW_SENT_FPS = 15;

/**
 * True when the laptop is not keeping up with the call's video: an outbound video stream says its quality is limited by
 * the CPU, or its sent frame rate fell below LOW_SENT_FPS for a reason other than bandwidth (spec §2 names both;
 * review r1, Gemini 2). A bandwidth limit is the uplink's, which a smaller recording does not help.
 */
export function cpuLimitedIn(report: { forEach(cb: (v: unknown) => void): void }): boolean {
  let limited = false;
  report.forEach((v) => {
    const s = v as { type?: string; kind?: string; qualityLimitationReason?: string; framesPerSecond?: number };
    if (s?.type !== 'outbound-rtp' || s.kind !== 'video') return;
    // A paused stream (nobody watching, LiveKit's dynacast) sends 0 frames: that is not a slow laptop.
    const fps = s.framesPerSecond;
    const slow = typeof fps === 'number' && fps > 0 && fps < LOW_SENT_FPS && s.qualityLimitationReason !== 'bandwidth';
    if (s.qualityLimitationReason === 'cpu' || slow) limited = true;
  });
  return limited;
}

/** Reads the uplink of a joined call. A missing estimate counts as none (the queue then holds). */
export async function readUplink(room: CallRoom | null): Promise<CallUplink | null> {
  if (!room) return null;
  const lp = room.localParticipant as unknown as {
    connectionQuality?: string;
    getTrackPublications(): { track?: { sender?: SenderLike } }[];
  };
  const raw = String(lp.connectionQuality ?? 'unknown');
  const quality = (QUALITIES.has(raw) ? raw : 'unknown') as CallQuality;
  let estimateBps: number | null = null;
  let cpuLimited = false;
  for (const pub of lp.getTrackPublications()) {
    const sender = pub.track?.sender;
    if (!sender) continue;
    try {
      const report = await sender.getStats() as unknown as { forEach(cb: (v: unknown) => void): void };
      estimateBps ??= outgoingEstimate(report);
      cpuLimited ||= cpuLimitedIn(report);
    } catch {
      // this sender's statistics are unavailable; the others may answer
    }
  }
  return { quality, estimateBps, cpuLimited };
}
