/**
 * @file call-uplink.ts
 * @description P1799 Solution §2, §5: what a recording reads of a call while it runs: the call's connection quality (the
 * engine's own signal, a string), and whether this laptop keeps up with the call's video. No engine value is imported:
 * this module is in the app shell (P1749).
 */
import type { CallQuality } from '@/lib/recording/upload-pacing';
import type { CallRoom, CallUplink } from './call-config';

const QUALITIES: ReadonlySet<string> = new Set(['excellent', 'good', 'poor', 'lost', 'unknown']);

interface SenderLike {
  getStats(): Promise<RTCStatsReport>;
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

/**
 * Whether the laptop has not kept up for two readings in a row. The fallback to 720p lasts the whole recording, and
 * raising the camera pauses sending for a moment, which can look like a slow laptop in one reading.
 */
export function lastingCpuLimit(): (limited: boolean) => boolean {
  let before = false;
  return (limited) => {
    const lasting = limited && before;
    before = limited;
    return lasting;
  };
}

/** Reads a joined call's quality and whether the laptop keeps up. */
export async function readUplink(room: CallRoom | null): Promise<CallUplink | null> {
  if (!room) return null;
  const lp = room.localParticipant as unknown as {
    connectionQuality?: string;
    getTrackPublications(): { track?: { sender?: SenderLike } }[];
  };
  const raw = String(lp.connectionQuality ?? 'unknown');
  const quality = (QUALITIES.has(raw) ? raw : 'unknown') as CallQuality;
  let cpuLimited = false;
  for (const pub of lp.getTrackPublications()) {
    const sender = pub.track?.sender;
    if (!sender) continue;
    try {
      const report = await sender.getStats() as unknown as { forEach(cb: (v: unknown) => void): void };
      cpuLimited ||= cpuLimitedIn(report);
    } catch {
      // this sender's statistics are unavailable; the others may answer
    }
  }
  return { quality, cpuLimited };
}
