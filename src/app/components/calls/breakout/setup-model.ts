/**
 * @file setup-model.ts
 * @description P1908: the host's plan while it is being made: rooms, who goes where, the timer. Pure. Before the rooms open
 * it is the whole plan; while they are open (Edit rooms) only what the host changed is sent, so a person who moved meanwhile
 * keeps their own choice.
 */
import { ROOMS_MAX, ROOMS_MIN, ROOM_NAME_MAX, TIMER_MAX_S, TIMER_MIN_S, type Breakout } from '@/lib/calls/breakout';
import type { BreakoutPlaces } from '@/app/data/call-breakouts';
import { BREAKOUT_COPY } from './breakout-copy';

export interface PlanRoom { key: string; id: string | null; name: string }
export interface Plan {
  rooms: PlanRoom[];
  /** Where the host put people here: a room's key, or null for the main room. Someone not listed is where the copy has them. */
  places: Record<string, string | null>;
  /** Seconds, or null without a timer. */
  timer: number | null;
  timerChanged: boolean;
  /** People may join any room themselves. Set before the rooms open; while they are open the list has its own switch. */
  choose: boolean;
  /** Counts up, so a room added after one was deleted never takes its key. */
  next: number;
}

const newRoom = (n: number, name: string): PlanRoom => ({ key: `new-${n}`, id: null, name });

/** Default names not taken yet. */
function defaultNames(taken: readonly string[], count: number): string[] {
  const out: string[] = [];
  for (let n = 1; out.length < count; n++) {
    const name = BREAKOUT_COPY.defaultName(n);
    if (!taken.includes(name)) out.push(name);
  }
  return out;
}

function shuffled<T>(list: readonly T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** Everyone but the host, evenly over the rooms; the host stays where they are. */
export function spread(plan: Plan, people: readonly string[], host: string, random: () => number = Math.random): Plan {
  const places = { ...plan.places };
  shuffled(people.filter((id) => id !== host), random).forEach((id, i) => { places[id] = plan.rooms[i % plan.rooms.length]?.key ?? null; });
  return { ...plan, places };
}

/** The first setup in a call spreads people once and lets them choose. A later one keeps the names and that choice, and puts
 *  everyone where they last were, without a timer. */
export function startPlan(copy: Breakout | null, people: readonly string[], host: string, random?: () => number): Plan {
  if (!copy || copy.rooms.length === 0) {
    const rooms = defaultNames([], ROOMS_MIN).map((name, i) => newRoom(i, name));
    return spread({ rooms, places: {}, timer: null, timerChanged: false, choose: true, next: rooms.length }, people, host, random);
  }
  const rooms = copy.rooms.map((r, i) => newRoom(i, r.name));
  const keyOf = new Map(copy.rooms.map((r, i) => [r.id, rooms[i]?.key ?? null]));
  const places = Object.fromEntries(Object.entries(copy.people).map(([id, p]) => [id, (p.assigned && keyOf.get(p.assigned)) || null]));
  return withCount({ rooms, places, timer: null, timerChanged: false, choose: copy.choose, next: rooms.length }, Math.max(ROOMS_MIN, rooms.length));
}

/** Edit rooms: the open rooms as they are; nothing is changed until the host changes it. */
export const editPlan = (copy: Breakout): Plan => ({ rooms: copy.rooms.map((r) => ({ key: r.id, id: r.id, name: r.name })), places: {}, timer: null, timerChanged: false, choose: copy.choose, next: 0 });

/** Where a person is in the plan: a room's key, or null for the main room. `copy`: the open rooms, in Edit rooms. */
export function placeIn(plan: Plan, id: string, copy: Breakout | null): string | null {
  const key = id in plan.places ? plan.places[id] : copy?.people[id]?.assigned;
  return key && plan.rooms.some((r) => r.key === key) ? key : null;
}

export const validCount = (n: number) => Number.isInteger(n) && n >= ROOMS_MIN && n <= ROOMS_MAX;

/** More rooms are added at the end; fewer take away the last ones, whose people go back to the main room. */
export function withCount(plan: Plan, count: number): Plan {
  if (!validCount(count)) return plan;
  if (count <= plan.rooms.length) return { ...plan, rooms: plan.rooms.slice(0, count) };
  const names = defaultNames(plan.rooms.map((r) => r.name), count - plan.rooms.length);
  return { ...plan, rooms: [...plan.rooms, ...names.map((name, i) => newRoom(plan.next + i, name))], next: plan.next + names.length };
}

export const withoutRoom = (plan: Plan, key: string): Plan => (plan.rooms.length > ROOMS_MIN ? { ...plan, rooms: plan.rooms.filter((r) => r.key !== key) } : plan);
export const renamed = (plan: Plan, key: string, name: string): Plan => ({ ...plan, rooms: plan.rooms.map((r) => (r.key === key ? { ...r, name: name.slice(0, ROOM_NAME_MAX) } : r)) });
export const placed = (plan: Plan, id: string, key: string | null): Plan => ({ ...plan, places: { ...plan.places, [id]: key } });
export const cleared = (plan: Plan, people: readonly string[]): Plan => ({ ...plan, places: Object.fromEntries(people.map((id) => [id, null])) });
export const withTimer = (plan: Plan, timer: number | null): Plan => ({ ...plan, timer, timerChanged: true });
export const validTimer = (seconds: number) => Number.isInteger(seconds) && seconds >= TIMER_MIN_S && seconds <= TIMER_MAX_S;

/** What is sent. A room left without a name gets its default one. */
export function toSend(plan: Plan, people: readonly string[], copy: Breakout | null): { rooms: { id: string | null; name: string }[]; people: BreakoutPlaces; timer: number | null | undefined } {
  const named = plan.rooms.map((r, i) => ({ id: r.id, name: r.name.trim() || BREAKOUT_COPY.defaultName(i + 1) }));
  const index = (key: string | null) => { const i = plan.rooms.findIndex((r) => r.key === key); return i < 0 ? null : i; };
  const wanted = copy ? Object.keys(plan.places).filter((id) => placeIn(plan, id, copy) !== (copy.people[id]?.assigned ?? null)) : people;
  return { rooms: named, people: Object.fromEntries(wanted.map((id) => [id, index(placeIn(plan, id, copy))])), timer: plan.timerChanged ? plan.timer : undefined };
}
