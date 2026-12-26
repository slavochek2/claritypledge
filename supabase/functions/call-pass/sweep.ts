/**
 * P1711 D4: the sweep. Runs once a minute (pg_cron → call-pass with x-cron-secret) while there is call work.
 *
 *   begin (takes a 55-second lease; a run that finds it held does nothing)
 *   → when the engine is needed: each running call's people are listed by the engine, one room at a time (it has no batch listing), until 30
 *     seconds into the run (round 20, Codex 1); then one database request per 50 calls records and credits them and
 *     decides who goes and which calls end (round 19, Codex 1: metered-services rule 1; round 20, Opus 2); then those
 *     people are removed and ended rooms emptied and deleted. One call's failure never stops the others.
 *   → then list this environment's rooms, ask the database which of those calls still run (asked AFTER the listing, so
 *     a call created meanwhile is never mistaken for an orphan), and empty and delete the rest in a random order,
 *     starting none but the first past 40 seconds into the run and no request at all past 42 (review round 21, Gemini 3:
 *     run first, slow orphan rooms could spend the listing time before any running call was listed; round 23, Opus 1:
 *     at least one each run; round 24, Gemini 1, Opus 1: never past the lease)
 *   → finish (records a success only when every engine and database step succeeded, and the run says ok only when the
 *     database recorded it: round 19, Codex 4)
 */
import type { Engine, EngineParticipant, EngineScreen } from './engine.ts';

export interface SweepBegin {
  lease: string | null;
  engine: boolean;
  /** `rooms` (P1908): the call's open breakout rooms. */
  calls: { id: string; rooms?: string[] }[];
}

export interface SweepCallResult {
  remove: string[];
  end: string | null;
  /** P1780: shares that must end (the picture too big, or a newer share); `revoke` also takes the right to share (the
   *  call has more people than the limit). */
  unshare?: { identity: string; track: string; tracks?: string[]; revoke: boolean }[];
  /** P1780: the share step failed in the database (its own subtransaction); the call's own sweep still committed. */
  share_error?: string;
}

/** The database's answer for one call of the batch: its result, or the SQLSTATE of the error that stopped it. */
export type SweepCallOutcome = SweepCallResult | { error: string };

/** One running call as the batch receives it (snake_case, as the SQL reads it). */
export interface SweepCallInput {
  call_id: string;
  room_exists: boolean;
  participants: SweepParticipant[];
}

export interface SweepDeps {
  roomPrefix: string;
  engine: Engine;
  begin: () => Promise<SweepBegin>;
  running: (lease: string, ids: string[]) => Promise<string[]>;
  /** One request for every call of the run, keyed by call_id exactly as sent. */
  sweepCalls: (lease: string, calls: SweepCallInput[]) => Promise<Record<string, SweepCallOutcome>>;
  /** True when the database recorded the run as a success. */
  finish: (lease: string, ok: boolean) => Promise<boolean>;
  /** The order the running calls are handled in; a fresh random order by default (tests fix it). */
  order?: <T>(items: readonly T[]) => T[];
  /** Milliseconds now; Date.now by default (tests drive it). */
  now?: () => number;
}

/** What the database receives per connection (snake_case, as the SQL reads it). */
export interface SweepParticipant {
  sid: string;
  identity: string;
  joined_at: number | null;
  camera: boolean;
  session: string | null;
  screen: EngineScreen | null;
  /** P1908: the breakout room this connection is in; absent for the main call. */
  room?: string;
}

export interface SweepResult {
  skipped?: true;
  ok?: boolean;
  calls?: number;
  removed?: number;
  ended?: number;
  orphans?: number;
  unshared?: number;
}

/**
 * Review round 20 (Codex 1): the one database request is sent only after every room is listed, so a run whose listings
 * outlast the 55-second lease got nothing decided at all, the calls listed in time included. Listing stops starting new
 * rooms 30 seconds into the run (each engine request gives up after 10), leaving the rest of the lease for the request
 * and its removals; the calls left over are this run's failure, and the random order gives them their turn next minute.
 */
export const LIST_BUDGET_MS = 30_000;

/**
 * Review round 20 (Opus 2, Opus 11): one request is one transaction, so a request that runs into the database's
 * per-request time limit (8 seconds for the API role) undoes every call in it, and each call's subtransaction past 64 in
 * one transaction slows other sessions' reads. At most 50 calls go in one request: a slow one loses only its own 50,
 * and 90 running calls are 2 requests a minute, not 90.
 */
export const BATCH_MAX = 50;

/** No orphan room but the first is started past this far into the run (review round 21, Gemini 3; round 23, Opus 1);
 * the rest go to the next run. */
export const ORPHAN_STOP_MS = 40_000;

/** No request of the orphan pass starts past this far into the run, not even for its first room (review round 24, Gemini
 * 1, Opus 1). Each engine request gives up after 10 seconds, so the last one ends by 52 seconds and the run can still
 * record its success inside its 55-second lease; a run past its lease records nothing, and 3 minutes of that refuse every
 * join. A room cut off here is still an orphan next minute. */
export const ORPHAN_LAST_MS = 42_000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toSweep(p: Present): SweepParticipant {
  return {
    ...(p.breakout ? { room: p.breakout } : {}),
    sid: p.sid, identity: p.identity, joined_at: p.joinedAt, camera: p.camera, session: p.session, screen: p.screen,
  };
}

/** Fisher-Yates over a copy. */
export function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Mutable totals for one run. */
interface Run {
  lease: string;
  ok: boolean;
  removed: number;
  ended: number;
  orphans: number;
  unshared: number;
}

function fail(run: Run, what: string, e: unknown): void {
  run.ok = false;
  console.error(`[call-pass sweep] ${what} failed:`, e instanceof Error ? e.name : typeof e);
}

/**
 * Review round 22 (Opus 7, Opus 6): leftover rooms left for the next run are a backlog, not a failure. A run that is not
 * ok leaves the last success unmoved, and 3 minutes without one refuses every join and rejoin ("sweep down"), so
 * draining a backlog after many calls end at once must not block people joining while the running calls are handled.
 */
function backlog(what: string): void {
  console.warn(`[call-pass sweep] ${what}`); // a warning, not an error: the run still succeeds (round 23, Gemini 4)
}

/**
 * Removes every person listed (but those in `skip`), then deletes the room. Each request starts only while `inTime()`
 * holds (review round 24, Opus 1); false when it stopped early, the room left as it is. Review round 19 (Opus L5): the engine keeps
 * sending each connected person a fresh token, which deleting the room does not stop, so it could recreate the room
 * after the call's end; removing a person first also stops their fresh tokens (LiveKit Cloud: for 10 minutes, longer
 * than one of those tokens lasts). A failed removal still deletes the room. Throws only when the delete fails.
 */
async function emptyAndDelete(
  deps: SweepDeps,
  run: Run,
  room: string,
  people: EngineParticipant[],
  skip: Set<string>,
  inTime: () => boolean = () => true,
): Promise<boolean> {
  for (const p of people) {
    if (skip.has(p.sid)) continue;
    if (!inTime()) return false;
    try {
      await deps.engine.removeParticipant(room, p.identity);
    } catch (e) {
      fail(run, 'end removal', e); // the room is still deleted; the orphan pass deletes any room recreated after it
    }
  }
  if (!inTime()) return false;
  await deps.engine.deleteRoom(room);
  return true;
}

/**
 * 4. Rooms with no running call: a late or reconnecting join auto-creates one; empty it, then delete it. Review round 20
 * (Codex 3): a room is also an orphan when its call ended in a run whose answer never came back, so its people are
 * removed first, for the same reason as at a call's end. Runs after the calls are handled, and starts no room but the
 * first past ORPHAN_STOP_MS (round 21, Gemini 3); the rooms left over are logged and emptied next minute, without
 * making the run not ok (round 22, Opus 7). An engine or database error still does.
 *
 * Review round 23 (Opus 1, 2, 6): round 22 skipped the whole pass once a run was past the stop, so runs that were all
 * slow put leftover rooms off for good while every run said ok, and a person still connected to an ended call's room
 * used engine minutes no meter counts. Now every run lists the rooms and handles at least one leftover, in a random
 * order so one slow room cannot take that turn every run, and the warning is written only when rooms are really left.
 *
 * Review round 24 (Gemini 1, Opus 1): that turn could run past the 55-second lease on a slow engine, and a run past its
 * lease records no success, so 3 such minutes refused every join. Now no request of this pass starts past
 * ORPHAN_LAST_MS; a room cut off is left for the next run. The two lines for a run too slow to start or finish the
 * list (round 25, Gemini 1) are written whether or not leftover rooms exist, since a run that slow is worth a line (an
 * empty list writes none, and a list of rooms with no call id goes on to the room checks: round 26, Opus 4).
 * Known limit (corrected in rounds 25 and 26, Opus 1 and 2): the first room needs its people list, one request per
 * person and its delete all started before 42 seconds, every later room its people list before 40, each removal kept
 * for good; on an engine slow every minute (from about 6 s a request, with calls ending near 30 s), leftover rooms can
 * make no progress and wait, their people lists sent each run for nothing, with a warning each run, until it recovers.
 */
async function sweepOrphans(deps: SweepDeps, run: Run, startedAt: number): Promise<void> {
  const now = deps.now ?? Date.now;
  const inTime = () => now() - startedAt < ORPHAN_LAST_MS;
  if (!inTime()) {
    backlog('orphan pass skipped: the calls took past 42 seconds; any leftover rooms wait for the next run');
    return;
  }
  try {
    const rooms = await deps.engine.listRooms(deps.roomPrefix);
    const ids = rooms.map((r) => r.slice(deps.roomPrefix.length)).filter((id) => UUID_RE.test(id));
    if (ids.length && !inTime()) {
      // Review round 25 (Gemini 1): the rooms are not checked, so they may all be live; the line says so.
      backlog(`orphan pass stopped after the room list: its ${rooms.length} room(s), live or not, are checked next run`);
      return;
    }
    // Review round 24 (Gemini 2): no room with a call id, no database request.
    const live = new Set(ids.length ? (await deps.running(run.lease, ids)).map((x) => x.toLowerCase()) : []);
    const orphans = rooms.filter((room) => !live.has(room.slice(deps.roomPrefix.length).toLowerCase()));
    let left = 0;
    let started = 0;
    for (const room of (deps.order ?? shuffled)(orphans)) {
      if (!inTime() || (started > 0 && now() - startedAt >= ORPHAN_STOP_MS)) {
        left++;
        continue;
      }
      started++;
      try {
        let people: EngineParticipant[] = [];
        try {
          people = (await deps.engine.listParticipants(room)) ?? [];
        } catch (e) {
          fail(run, 'orphan listing', e); // still deleted
        }
        if (await emptyAndDelete(deps, run, room, people, new Set(), inTime)) run.orphans++;
        else left++;
      } catch (e) {
        fail(run, 'orphan delete', e);
      }
    }
    if (left > 0) backlog(`orphan time: ${left} room(s) left to the next run`);
  } catch (e) {
    fail(run, 'room list', e);
  }
}

/** P1908: a connection, with the engine room it is in and, for a breakout room, that room's id. */
type Present = EngineParticipant & { at: string; breakout?: string };

/** One call as listed: `rooms` are the engine rooms that exist (the main call's and its breakout rooms'); `people` is null when none does. */
type Listed = { id: string; rooms: string[]; people: Present[] | null };

/** Every engine room of one call, read together (at most 16). All or nothing: the database takes a person who is not listed
 *  as gone, so one room that cannot be read leaves the whole call to the next run. */
async function listCall(deps: SweepDeps, call: { id: string; rooms?: string[] }): Promise<Listed> {
  const ids: (string | undefined)[] = [undefined, ...(call.rooms ?? [])];
  const read = await Promise.all(ids.map(async (breakout) => {
    const at = `${deps.roomPrefix}${(breakout ?? call.id).toLowerCase()}`;
    return { at, breakout, people: await deps.engine.listParticipants(at) };
  }));
  const there = read.filter((r) => r.people !== null);
  return {
    id: call.id,
    rooms: there.map((r) => r.at),
    people: there.length ? there.flatMap((r) => (r.people ?? []).map((p) => ({ ...p, at: r.at, breakout: r.breakout }))) : null,
  };
}

/**
 * 1. Each running call's people, listed one call at a time (the engine has no batch listing), until LIST_BUDGET_MS into
 * the run. Review round 19 (Opus L4): a random order each run, so a run that overruns cannot skip the same calls (their
 * minutes uncredited, their removals and ends never made) every minute until their hour.
 */
async function listCalls(deps: SweepDeps, run: Run, calls: SweepBegin['calls'], startedAt: number): Promise<Listed[]> {
  const now = deps.now ?? Date.now;
  const listed: Listed[] = [];
  let left = 0;
  for (const call of (deps.order ?? shuffled)(calls)) {
    if (now() - startedAt >= LIST_BUDGET_MS) {
      left++;
      continue;
    }
    try {
      listed.push(await listCall(deps, call));
    } catch (e) {
      fail(run, 'participant list', e);
    }
  }
  if (left > 0) {
    run.ok = false;
    console.error(`[call-pass sweep] listing budget spent; ${left} call(s) left to the next run`);
  }
  return listed;
}

/** P1780: a share the database refused ends; its person stays. Every share track on the connection is muted. */
async function endShares(deps: SweepDeps, run: Run, c: Listed, unshare: SweepCallResult['unshare'], removed: Set<string | undefined>): Promise<void> {
  for (const u of Array.isArray(unshare) ? unshare : []) {
    if (typeof u?.identity !== 'string' || typeof u?.track !== 'string' || !u.track || removed.has(u.identity)) continue;
    // P1908: in the room the share is in, when this person has a connection in two.
    const on = (c.people ?? []).filter((p) => p.identity === u.identity);
    const from = on.find((p) => p.screen?.track === u.track || p.screen?.tracks.includes(u.track)) ?? on[0];
    if (!from) continue;
    try {
      if (u.revoke === true) await deps.engine.stopShare(from.at, u.identity);
      // Every share on the connection is muted, not only the first reported (Gemini r4).
      const extra = Array.isArray(u.tracks) ? u.tracks.filter((t): t is string => typeof t === 'string' && !!t) : [];
      for (const track of new Set([u.track, ...extra])) await deps.engine.endShare(from.at, u.identity, track);
      run.unshared++;
    } catch (e) {
      fail(run, 'share end', e);
    }
  }
}

/** Who has no connection left in the call after these removals (P1908: a second one, in another room, can go alone). */
function stillGone(c: Listed, gone: Set<string>): Set<string | undefined> {
  const out = new Set<string | undefined>();
  for (const p of c.people ?? []) if (gone.has(p.sid)) out.add(p.identity);
  for (const p of c.people ?? []) if (!gone.has(p.sid)) out.delete(p.identity);
  return out;
}

/**
 * 3. Acts on one call's answer: the rule's removals, then, for an ended call, everyone not yet removed and the room.
 * Review round 21 (Opus 1): only removals that worked are skipped at the end, so a failed one is tried once more.
 */
async function actOn(deps: SweepDeps, run: Run, c: Listed, result: SweepCallResult): Promise<void> {
  const bySid = new Map((c.people ?? []).map((p) => [p.sid, p]));
  const gone = new Set<string>();
  for (const sid of result.remove) {
    const p = bySid.get(sid);
    if (p === undefined) continue;
    // Review round 20 (Codex 2): one failed removal used to skip the rest of the call, its room's delete included.
    try {
      await deps.engine.removeParticipant(p.at, p.identity);
      run.removed++;
      gone.add(sid);
    } catch (e) {
      fail(run, 'removal', e);
    }
  }
  if (result.share_error) fail(run, 'share step', result.share_error);
  if (!result.end) {
    // P1780: a person just removed has no share left to end.
    await endShares(deps, run, c, result.unshare, stillGone(c, gone));
    return;
  }
  for (const room of c.rooms) {
    try {
      await emptyAndDelete(deps, run, room, (c.people ?? []).filter((p) => p.at === room), gone);
    } catch (e) {
      fail(run, 'room delete', e); // the call's other rooms still go (P1908)
    }
  }
  run.ended++;
}

export async function runSweep(deps: SweepDeps): Promise<SweepResult> {
  const startedAt = (deps.now ?? Date.now)();
  const b = await deps.begin();
  if (!b.lease) return { skipped: true };
  const run: Run = { lease: b.lease, ok: true, removed: 0, ended: 0, orphans: 0, unshared: 0 };
  let recorded = false;
  try {
    if (b.engine) {
      const listed = await listCalls(deps, run, b.calls, startedAt);
      // 2. The database decides for every listed call in batches (review round 19, Codex 1: metered-services rule 1).
      const results: Record<string, SweepCallOutcome> = {};
      for (let i = 0; i < listed.length; i += BATCH_MAX) {
        try {
          Object.assign(results, await deps.sweepCalls(
            run.lease,
            listed.slice(i, i + BATCH_MAX).map((c) => ({ call_id: c.id, room_exists: c.people !== null, participants: (c.people ?? []).map(toSweep) })),
          ));
        } catch (e) {
          fail(run, 'database step', e);
        }
      }
      // A call with no answer or an error answer counts as a failure; one call's failure never stops the others.
      for (const c of listed) {
        const result = results[c.id];
        if (!result || 'error' in result) {
          run.ok = false;
          if (result) console.error('[call-pass sweep] call failed:', result.error);
          continue;
        }
        try {
          await actOn(deps, run, c, result);
        } catch (e) {
          fail(run, 'call', e);
        }
      }
      await sweepOrphans(deps, run, startedAt);
    }
  } finally {
    // Only a run that reached the engine without an error records a success (P1711 r3, Opus L1).
    recorded = await deps.finish(run.lease, run.ok && b.engine);
  }
  const { ok, removed, ended, orphans, unshared } = run;
  return { ok: ok && b.engine && recorded, calls: b.calls.length, removed, ended, orphans, unshared };
}
