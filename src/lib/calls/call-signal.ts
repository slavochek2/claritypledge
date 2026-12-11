/**
 * @file call-signal.ts
 * @description P1799 Solution §1: a nudge over the call's own data channel. The device that starts or stops a recording
 * sends it; every other device re-reads the recording from the server. A nudge carries no trusted content: it is only
 * "look now", so a participant who sends many costs at most one read per `NUDGE_MIN_GAP_MS` on each receiver.
 * No engine value is imported (the event is named by its string value): this module is in the app shell (P1749).
 */
import type { CallRoom } from './call-config';

export const RECORDING_TOPIC = 'cp.recording';
/** A receiver acts on at most one nudge in this time. */
export const NUDGE_MIN_GAP_MS = 2000;

interface DataRoom {
  localParticipant: { publishData(data: Uint8Array, options: { reliable: boolean; topic: string }): Promise<void> };
  on(event: 'dataReceived', cb: (payload: Uint8Array, participant: unknown, kind: unknown, topic?: string) => void): unknown;
  off(event: 'dataReceived', cb: (payload: Uint8Array, participant: unknown, kind: unknown, topic?: string) => void): unknown;
}

/** Tells everyone else in the call to look now. Never throws; the 15 s read is the fallback. */
export async function sendRecordingNudge(room: CallRoom | null): Promise<void> {
  if (!room) return;
  try {
    await (room as unknown as DataRoom).localParticipant.publishData(new Uint8Array([1]), { reliable: true, topic: RECORDING_TOPIC });
  } catch {
    // the others see it at their next read
  }
}

/** Calls `look` when another device nudges, at most once per gap. Returns the unsubscribe. */
export function onRecordingNudge(room: CallRoom | null, look: () => void, now: () => number = Date.now): () => void {
  if (!room) return () => undefined;
  const r = room as unknown as DataRoom;
  let last = -Infinity;
  let pending: ReturnType<typeof setTimeout> | null = null;
  const fire = () => {
    pending = null;
    last = now();
    look();
  };
  const cb = (_p: Uint8Array, _who: unknown, _kind: unknown, topic?: string) => {
    if (topic !== RECORDING_TOPIC || pending) return;
    const wait = last + NUDGE_MIN_GAP_MS - now();
    // A nudge inside the gap is not dropped (a stop right after a start must still be seen): it is looked at once the gap ends.
    if (wait > 0) pending = setTimeout(fire, wait);
    else fire();
  };
  r.on('dataReceived', cb);
  return () => {
    r.off('dataReceived', cb);
    if (pending) clearTimeout(pending);
  };
}
