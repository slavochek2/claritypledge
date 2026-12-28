/**
 * @file breakout.ts
 * @description P1908: a call's breakout rooms as the browser reads them: the copy the server keeps on the call's row
 * (`chat_calls.breakout`), when the rooms close by the server's clock, and which of two copies is newer. Pure: no engine, no
 * request.
 */

export interface BreakoutRoom {
  id: string;
  name: string;
  /** The first message of the room's thread. */
  rootId: string | null;
}

export interface BreakoutPerson {
  /** Where the host (or their own press) put them; null: the main room. */
  assigned: string | null;
  /** Where the server last let them in; null: the main room. */
  current: string | null;
  /** The invitation to `assigned` still waits for an answer. */
  prompt: boolean;
  present: boolean;
  /** The number of their latest pass in this opening (CallPlace.seat). */
  seat: number;
}

export interface Breakout {
  session: string;
  rev: number;
  open: boolean;
  /** When this copy was written, by the server's clock. */
  at: number;
  openedAt: number;
  timerEndsAt: number | null;
  closeAt: number | null;
  hostGoneAt: number | null;
  host: string | null;
  /** People may join any room themselves; off, only the host and whom they place there. */
  choose: boolean;
  rooms: BreakoutRoom[];
  people: Record<string, BreakoutPerson>;
}

/** The rooms' last seconds: the top bar of someone in a room counts them in red. */
export const LAST_SECONDS = 30;
export const ROOMS_MIN = 2;
export const ROOMS_MAX = 15;
export const ROOM_NAME_MAX = 60;
export const TIMER_MIN_S = 60;
export const TIMER_MAX_S = 180 * 60;
export const TIMER_DEFAULT_S = 30 * 60;

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const ms = (v: unknown): number | null => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

// The server's clock against this browser's. An answer takes time to arrive, so each reading is at or below the true
// difference and the highest one is the nearest. Only the last few count, so a browser clock that is set right is followed.
const CLOCK_READINGS = 5;
let clockReadings: number[] = [];

/** `at` must have been written just now: a copy that arrived as it changed, never one read from the table. */
export function noteServerTime(at: number, receivedAt: number = Date.now()): void {
  if (!at) return;
  clockReadings = [...clockReadings, at - receivedAt].slice(-CLOCK_READINGS);
}
/** The server's time now, as well as this browser knows it. */
export const serverNow = (now: number = Date.now()): number => now + (clockReadings.length ? Math.max(...clockReadings) : 0);
export function resetServerClockForTests(): void {
  clockReadings = [];
}

function readRoom(raw: unknown): BreakoutRoom | null {
  const r = obj(raw);
  const id = str(r?.id);
  const name = str(r?.name);
  return r && id && name ? { id, name, rootId: str(r.root) } : null;
}

export function readBreakout(raw: unknown): Breakout | null {
  const b = obj(raw);
  const session = str(b?.session);
  if (!b || !session || typeof b.rev !== 'number' || !Array.isArray(b.rooms)) return null;
  const people: Record<string, BreakoutPerson> = {};
  for (const [id, v] of Object.entries(obj(b.people) ?? {})) {
    const p = obj(v);
    if (p) people[id] = { assigned: str(p.assigned), current: str(p.current), prompt: p.prompt === true, present: p.present === true, seat: typeof p.seat === 'number' ? p.seat : 0 };
  }
  return {
    session, rev: b.rev, open: b.open === true, at: ms(b.at) ?? 0, openedAt: ms(b.opened_at) ?? 0,
    timerEndsAt: ms(b.timer_ends_at), closeAt: ms(b.close_at), hostGoneAt: ms(b.host_gone_at), host: str(b.host), choose: b.choose === true,
    rooms: b.rooms.map(readRoom).filter((r): r is BreakoutRoom => r !== null), people,
  };
}

/** `next` is worth keeping over `had`: another opening that began later, or a later copy of the same one. */
export function isNewerBreakout(next: Breakout | null | undefined, had: Breakout | null | undefined): boolean {
  if (!next) return false;
  if (!had) return true;
  return next.session === had.session ? next.rev > had.rev : next.openedAt > had.openedAt;
}

/** When the rooms close (the earliest of the timer, a pressed close and the host's leaving); null: no end is set. */
export function deadlineOf(b: Breakout): number | null {
  const set = [b.timerEndsAt, b.closeAt, b.hostGoneAt].filter((t): t is number => t !== null);
  return set.length ? Math.min(...set) : null;
}

/** Open at `now` (the server's time): nothing on the server runs at the deadline, so every reader works it out. */
export function breakoutOpen(b: Breakout | null | undefined, now: number): b is Breakout {
  if (!b?.open) return false;
  const end = deadlineOf(b);
  return end === null || now < end;
}

export const secondsLeft = (b: Breakout, now: number): number | null => {
  const end = deadlineOf(b);
  return end === null ? null : Math.max(0, Math.ceil((end - now) / 1000));
};

export const roomOf = (b: Breakout | null | undefined, id: string | null | undefined): BreakoutRoom | null =>
  (id && b?.rooms.find((r) => r.id === id)) || null;

/** The room to come back to after a refresh or a lost connection: the one the server last let them into. */
export function roomToRejoin(b: Breakout | null | undefined, userId: string | null, now: number): string | null {
  if (!userId || !breakoutOpen(b, now)) return null;
  return roomOf(b, b.people[userId]?.current)?.id ?? null;
}
