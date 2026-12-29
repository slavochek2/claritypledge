/**
 * @file transcript-watch.ts
 * @description P1604: the rooms this person has stopped recording in whose transcript they have not yet been told about. Kept in the
 * browser (a per-viewer convenience: the server derives the state itself) so the toast survives a reload. Every access is guarded:
 * storage can be absent or full, and the toast then simply does not come.
 */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
const KEY = 'cp_transcript_watch';
/** A watched room is forgotten after this long whatever happened to it. */
const MAX_AGE_MS = 4 * 3600_000;
export const WATCH_POLL_MS = 15_000;
/** A check that has not answered by then is given up, so one stalled request cannot hold every later check (P1711 review round 22, Codex 2). */
export const WATCH_CHECK_DEADLINE_MS = 30_000;
/** A thread lookup that has not answered by then counts as failed: the toast opens session history, and the lookup is not
 *  sent again for that room (P1711 review round 25, Codex 1). Shorter than the check's own deadline, so it lands inside it. */
export const THREAD_LOOKUP_DEADLINE_MS = 10_000;
/** A given-up request may still be open, so after each check given up (or failed) in a row no check starts for 2, then 4,
 *  then at most this many poll intervals (two minutes), plus up to one more at random. A server that stopped answering then
 *  gets a check every two and a half minutes or so, not every 30 s (P1711 review rounds 26 and 27, Codex 2; metered-services
 *  rule 4). */
export const WATCH_BACKOFF_MAX_TICKS = 8;

/** [FOUNDER DECISION: copy, proposed] The toast and its action. */
export let TRANSCRIPT_READY_TOAST = follow(() => t`Transcript ready`, (words) => { TRANSCRIPT_READY_TOAST = words; });
export let TRANSCRIPT_READY_OPEN = follow(() => t`Open`, (words) => { TRANSCRIPT_READY_OPEN = words; });

interface Watched { roomId: string; userId: string; at: number }

function readAll(): Watched[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Watched[];
    const now = Date.now();
    return Array.isArray(parsed) ? parsed.filter((w) => typeof w?.roomId === 'string' && typeof w?.userId === 'string' && now - w.at < MAX_AGE_MS) : [];
  } catch {
    return [];
  }
}

function write(list: Watched[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* the toast then does not come */ }
}

/** The rooms THIS person is waiting on. Another account on the same browser neither sees nor loses them. */
export function readWatched(userId: string): Watched[] {
  return readAll().filter((w) => w.userId === userId);
}

/** No signed-in person, nothing to watch. */
export function watchTranscript(roomId: string, userId: string | undefined): void {
  if (!userId) return;
  write([...readAll().filter((w) => !(w.roomId === roomId && w.userId === userId)), { roomId, userId, at: Date.now() }]);
}

/** True when this call let the watch go, false when it was already gone: two checks that overlap then tell once
 *  (P1711 review round 21, Codex 2). */
export function forgetTranscript(roomId: string, userId: string): boolean {
  const all = readAll();
  const kept = all.filter((w) => !(w.roomId === roomId && w.userId === userId));
  write(kept);
  return kept.length < all.length;
}
