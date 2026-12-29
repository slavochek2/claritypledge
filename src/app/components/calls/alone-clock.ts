/**
 * @file alone-clock.ts
 * @description P1965: since when a person has been alone in a meeting, as plain steps without React or timers
 * (alone-check-model.ts drives it). One start time decides everything: the question is asked ALONE_ASK_MS after it and the
 * person is out ALONE_END_MS after it, however late the page gets to run.
 *
 * The server keeps its own clock (chat_call_sweep_call: 22 minutes after the later of `alone_since` and the last Stay) and
 * looks once a minute. As far as this page can know, the start time here is not later than the server's, so it does not show
 * more time than the server gives (it cannot know the time before a reload or rejoin that the server was not told of):
 * - a reconnect says nothing about who is there: whoever was alone before it and is alone after it was alone all along, and
 *   whoever turns out to be alone after it counts from when it began;
 * - a visit shorter than SHORT_VISIT_MS may have come and gone between two looks of the server. The 20 minutes start again
 *   only if the server is told so, which only a visible page does (metered-services rule 3). Untold, the older start decides
 *   when to ask, but at its end only the server may end the meeting: if it saw the visitor, the page counts on from the visit.
 */

/** After this long with nobody else in the meeting, the question is asked. */
export const ALONE_ASK_MS = 20 * 60 * 1000;
/** How long the person has to press Stay. The server's limit is the two together (p1965-alone-clock.test.tsx). */
export const ALONE_ANSWER_MS = 2 * 60 * 1000;
export const ALONE_END_MS = ALONE_ASK_MS + ALONE_ANSWER_MS;
/** The server looks once a minute; two looks apart, it has certainly seen a visitor. */
export const SHORT_VISIT_MS = 2 * 60 * 1000;

/** What the page sees of the meeting. `unknown`: reconnecting. `out`: no such meeting, or not in it. */
export type Company = 'alone' | 'company' | 'unknown' | 'out';

export interface AloneClock {
  seen: Company;
  /** Alone since then; null while not alone. Kept through a reconnect. */
  since: number | null;
  /** When the reconnect now under way began. */
  unknownFrom: number | null;
  /** The stretch before the visit now under way, and when that visit began. */
  before: { since: number; visitFrom: number } | null;
  /** Set while `since` was put back to before a short visit: when this stretch really began. */
  really: number | null;
}

export const CLOCK_OUT: AloneClock = { seen: 'out', since: null, unknownFrom: null, before: null, really: null };

export interface Step {
  clock: AloneClock;
  /** A stretch alone starts now: tell the server, from a visible page only. `orElse`: the start to go back to when the
   *  server was not told (a short visit it may never have seen). */
  starts: { orElse: number | null } | null;
}

/** The page sees `seen` at `now`. The same object comes back when nothing changed. */
export function look(clock: AloneClock, seen: Company, now: number, visible: boolean): Step {
  if (seen === clock.seen) return { clock, starts: null };
  if (seen === 'out') return { clock: CLOCK_OUT, starts: null };
  if (seen === 'unknown') return { clock: { ...clock, seen, unknownFrom: now }, starts: null };
  if (seen === 'company') {
    // Company found after a reconnect may have come during it. The visit counts from when it is seen: too short is the safe side.
    const before = clock.since !== null ? { since: clock.since, visitFrom: now } : clock.before;
    return { clock: { seen, since: null, unknownFrom: null, before, really: null }, starts: null };
  }
  if (clock.since !== null) return { clock: { ...clock, seen, unknownFrom: null }, starts: null };
  const from = clock.unknownFrom ?? now;
  const short = clock.before !== null && from - clock.before.visitFrom < SHORT_VISIT_MS ? clock.before.since : null;
  const since = short !== null && !visible ? short : from;
  return { clock: { seen, since, unknownFrom: null, before: null, really: since === from ? null : from }, starts: { orElse: short } };
}

/** A Stay the server has recorded, pressed at `pressedAt`. It also counts for the stretch before a visit under way. */
export function stayed(clock: AloneClock, pressedAt: number): AloneClock {
  const { since, before, really } = clock;
  return {
    ...clock,
    since: since === null ? null : Math.max(since, pressedAt),
    before: before && { ...before, since: Math.max(before.since, pressedAt) },
    really: really === null ? null : Math.max(really, pressedAt),
  };
}

/** The server was not told that this stretch began: count from the one before the short visit. */
export const untold = (clock: AloneClock, started: number, orElse: number): AloneClock => (clock.since === started ? { ...clock, since: orElse, really: started } : clock);

/** The older start's time is over: the clock from the end of the short visit, or null when there was none and the person is out. */
export const afterVisit = (clock: AloneClock): AloneClock | null => (clock.really === null ? null : { ...clock, since: clock.really, really: null });

/** What the time says: how long until the question, the time left to answer it, or that it is over. */
export function reading(clock: AloneClock, now: number): { askIn: number } | { leftMs: number } | 'over' | null {
  if (clock.since === null) return null;
  const alone = now - clock.since;
  if (alone < ALONE_ASK_MS) return { askIn: ALONE_ASK_MS - alone };
  if (alone < ALONE_END_MS) return { leftMs: ALONE_END_MS - alone };
  return 'over';
}
