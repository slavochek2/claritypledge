import { named, type IssuedPass, type PassBreakout } from './handler.ts';

const unixSeconds = (v: unknown): number | undefined => {
  const ms = Date.parse(String(v ?? ''));
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
};
const wholeFrom = (v: unknown, least: number): number | undefined =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= least ? v : undefined;

/** P1908: where the pass goes while breakout rooms are open; undefined when none are. */
function breakoutFrom(v: unknown): PassBreakout | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const b = v as Record<string, unknown>;
  return {
    room: typeof b.room === 'string' ? b.room : null, muted: b.muted === true, until: unixSeconds(b.until) ?? null,
    session: String(b.session ?? ''), seat: wholeFrom(b.seat, 1) ?? 0,
  };
}

/** What chat_call_issue_pass answered, as a pass. Without a call, a pass id or an end it throws: the pass was counted. */
export function passFrom(data: unknown): IssuedPass {
  const row = (data ?? {}) as Record<string, unknown>;
  const passId = Number(row.pass_id);
  const endsAt = unixSeconds(row.ends_at);
  if (typeof row.call_id !== 'string' || endsAt === undefined || !Number.isSafeInteger(passId)) throw named('PassShapeError');
  return {
    kind: 'ok', passId, callId: row.call_id, endsAt,
    roomCap: wholeFrom(row.room_cap, 1),
    // P1787: an event meeting's latest possible end; null for every other call.
    meetingLatestEnd: unixSeconds(row.meeting_latest_end),
    // P1822: the end of this person's grace in a Free host's call; null for everyone else.
    graceUntil: unixSeconds(row.grace_until),
    // P1892: the host's own minutes left this month, only when the call can outlast them; null otherwise.
    hostMinutesLeft: wholeFrom(row.host_minutes_left, 0),
    breakout: breakoutFrom(row.breakout),
  };
}
