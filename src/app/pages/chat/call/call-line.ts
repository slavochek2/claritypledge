/**
 * @file call-line.ts
 * @description P1711 D26: a call line is a chat message whose body is a small JSON object the server wrote:
 * {"o": outcome, "s": seconds, "v": video, "c": call id}. Pure: parse it and word it for the reader.
 */
import { CALL_LINE_COPY as C } from './call-line-copy';

export type CallOutcome = 'answered' | 'declined' | 'cancelled' | 'missed' | 'busy' | 'started' | 'ended';
const OUTCOMES: readonly string[] = ['answered', 'declined', 'cancelled', 'missed', 'busy', 'started', 'ended'];

export interface CallLine {
  outcome: CallOutcome;
  seconds: number;
  video: boolean;
  callId: string | null;
}

export function parseCallLine(body: string | null | undefined): CallLine | null {
  if (!body) return null;
  try {
    const o = JSON.parse(body) as Record<string, unknown> | null;
    if (!o || typeof o !== 'object' || typeof o.o !== 'string' || !OUTCOMES.includes(o.o)) return null;
    const s = typeof o.s === 'number' && Number.isFinite(o.s) && o.s > 0 ? Math.floor(o.s) : 0;
    return { outcome: o.o as CallOutcome, seconds: s, video: o.v === true, callId: typeof o.c === 'string' ? o.c : null };
  } catch {
    return null;
  }
}

/** Under a minute: seconds; otherwise whole minutes, rounded down. */
export function formatCallDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return s < 60 ? C.seconds(s) : C.minutes(Math.floor(s / 60));
}

export interface CallLineReader {
  viewerIsAuthor: boolean;
  authorName?: string | null;
}

/** True when the line reads "Missed call" for this reader (the person called, for cancelled, missed and busy). */
export function isMissedForReader(line: CallLine, viewerIsAuthor: boolean): boolean {
  return !viewerIsAuthor && (line.outcome === 'cancelled' || line.outcome === 'missed' || line.outcome === 'busy');
}

export function callLineText(line: CallLine | null, { viewerIsAuthor, authorName }: CallLineReader): string {
  if (!line) return C.neutral;
  const duration = formatCallDuration(line.seconds);
  switch (line.outcome) {
    case 'answered':
      return viewerIsAuthor ? C.outgoing(duration) : C.incoming(duration);
    case 'declined':
      return viewerIsAuthor ? C.declinedByCaller : C.declinedForCalled;
    case 'cancelled':
      return viewerIsAuthor ? C.cancelledByCaller : C.missed;
    case 'missed':
      return viewerIsAuthor ? C.noAnswer : C.missed;
    case 'busy':
      return viewerIsAuthor ? C.busy : C.missed;
    case 'started':
      return viewerIsAuthor ? C.youStarted : C.startedBy(authorName || C.someone);
    case 'ended':
      return C.groupEnded(duration);
  }
}

export const isCallSystemKind = (k: string | null | undefined): boolean => k === 'call' || k === 'call_unread';

/** The chat-list preview of a call line, in the reader's wording. */
export function callPreviewText(body: string | null | undefined, r: CallLineReader): string {
  return callLineText(parseCallLine(body), r);
}

/** The calls whose end line is among these messages. A group call has a start line too; its recordings show under the end one. */
export function endedCallIds(messages: ReadonlyArray<{ systemKind?: string | null; body: string | null }>): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const m of messages) {
    const line = isCallSystemKind(m.systemKind) ? parseCallLine(m.body) : null;
    if (line?.outcome === 'ended' && line.callId) ids.add(line.callId);
  }
  return ids;
}
