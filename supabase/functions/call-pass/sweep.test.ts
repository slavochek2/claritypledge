// Deno test: deno test --config supabase/functions/deno.json -A supabase/functions/call-pass/
// P1711 D4: the sweep, with a fake engine and fake database deps.
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { BATCH_MAX, LIST_BUDGET_MS, ORPHAN_LAST_MS, ORPHAN_STOP_MS, runSweep, shuffled, type SweepBegin, type SweepCallOutcome, type SweepCallResult, type SweepDeps, type SweepParticipant } from './sweep.ts';
import { ENGINE_REQUEST_MS, type Engine, type EngineParticipant } from './engine.ts';

const PREFIX = 'test-call-';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const LEASE = 'lease-1';

interface World {
  log: string[];
  finishes: Array<[string, boolean]>;
  runningAsked: string[][];
  sweepCalls: Array<{ callId: string; roomExists: boolean; people: SweepParticipant[] }>;
  batches: number[]; // calls per database request (review round 19, Codex 1: one request per run)
  deps: SweepDeps;
}

function ep(sid: string, identity: string, over: Partial<EngineParticipant> = {}): EngineParticipant {
  return { sid, identity, joinedAt: 1000, camera: false, session: null, screen: null, ...over };
}

function world(opts: {
  begin?: SweepBegin;
  rooms?: string[] | Error;
  running?: string[];
  people?: Record<string, EngineParticipant[] | null | Error>;
  result?: Record<string, SweepCallResult | Error>;
  deleteFails?: string[];
  removeFails?: string[]; // identities whose removal fails
  unshareFails?: string[]; // P1780: identities whose share end fails
  batchError?: Error; // the one database request for the run fails as a whole
  recorded?: boolean; // what the finish reports; false = the database recorded no success (round 19, Codex 4)
  omit?: string[]; // call ids the database's answer leaves out (round 20, Opus 9)
} = {}): World {
  const log: string[] = [];
  const w: World = { log, finishes: [], runningAsked: [], sweepCalls: [], batches: [], deps: undefined as unknown as SweepDeps };
  const engine: Engine = {
    createRoom: () => { log.push('createRoom'); return Promise.resolve(); },
    listRooms: (p) => {
      log.push(`listRooms ${p}`);
      if (opts.rooms instanceof Error) return Promise.reject(opts.rooms);
      return Promise.resolve(opts.rooms ?? []);
    },
    deleteRoom: (r) => {
      log.push(`deleteRoom ${r}`);
      if (opts.deleteFails?.includes(r)) return Promise.reject(new Error('delete failed'));
      return Promise.resolve();
    },
    listParticipants: (r) => {
      log.push(`listParticipants ${r}`);
      const v = opts.people?.[r];
      if (v instanceof Error) return Promise.reject(v);
      return Promise.resolve(v === undefined ? [] : v);
    },
    removeParticipant: (r, id) => {
      log.push(`remove ${r} ${id}`);
      return opts.removeFails?.includes(id) ? Promise.reject(new Error('remove failed')) : Promise.resolve();
    },
    stopShare: (r, id) => {
      log.push(`revoke ${r} ${id}`);
      return Promise.resolve();
    },
    endShare: (r, id, track) => {
      log.push(`unshare ${r} ${id} ${track}`);
      return opts.unshareFails?.includes(id) ? Promise.reject(new Error('unshare failed')) : Promise.resolve();
    },
  };
  w.deps = {
    roomPrefix: PREFIX,
    order: (xs) => [...xs], // fixed, so the cases below can name the order; the default is tested on its own
    engine,
    begin: () => Promise.resolve(opts.begin ?? { lease: LEASE, engine: true, calls: [] }),
    running: (lease, ids) => {
      assertEquals(lease, LEASE);
      w.runningAsked.push(ids);
      return Promise.resolve(opts.running ?? []);
    },
    sweepCalls: (lease, calls) => {
      assertEquals(lease, LEASE);
      w.batches.push(calls.length);
      const out: Record<string, SweepCallOutcome> = {};
      for (const c of calls) {
        w.sweepCalls.push({ callId: c.call_id, roomExists: c.room_exists, people: c.participants });
        const r = opts.result?.[c.call_id];
        if (opts.omit?.includes(c.call_id)) continue;
        out[c.call_id] = r instanceof Error ? { error: 'XX000' } : (r ?? { remove: [], end: null });
      }
      if (opts.batchError) return Promise.reject(opts.batchError);
      return Promise.resolve(out);
    },
    finish: (lease, ok) => { w.finishes.push([lease, ok]); return Promise.resolve(opts.recorded ?? true); },
  };
  return w;
}

// Keep expected-failure logging out of the test output.
/** Review round 24 (Gemini 4, Opus 3): runs fn quietly and returns the warnings it wrote, so the backlog line is pinned. */
async function warned<T>(fn: () => Promise<T>): Promise<[T, string[]]> {
  const saved = console.warn;
  const seen: string[] = [];
  console.warn = (...a: unknown[]) => { seen.push(a.map(String).join(' ')); };
  try {
    return [await quiet(fn), seen];
  } finally {
    console.warn = saved;
  }
}

async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const saved = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = saved;
  }
}

Deno.test('lease null -> skipped, no engine calls, finish not called', async () => {
  const w = world({ begin: { lease: null, engine: true, calls: [{ id: A }] } });
  assertEquals(await runSweep(w.deps), { skipped: true });
  assertEquals(w.log, []);
  assertEquals(w.finishes, []);
  assertEquals(w.sweepCalls, []);
});

Deno.test('engine=false -> no engine calls, finish(lease, true); control: engine=true calls the engine', async () => {
  // P1711 r3 (Opus L1) changed this test: a run that skipped the engine used to record ok=true. It now records
  // ok=false, since last_ok_at is what the sweep-down rule reads as "the engine was reached".
  const off = world({ begin: { lease: LEASE, engine: false, calls: [{ id: A }] } });
  assertEquals(await runSweep(off.deps), { ok: false, calls: 1, removed: 0, ended: 0, orphans: 0, unshared: 0 });
  assertEquals(off.log, []);
  assertEquals(off.sweepCalls, []);
  assertEquals(off.finishes, [[LEASE, false]]);

  const on = world({ begin: { lease: LEASE, engine: true, calls: [{ id: A }] }, rooms: [] });
  await runSweep(on.deps);
  assertEquals(on.log.length > 0, true);
});

Deno.test('orphan rooms: only rooms with no running call are deleted; running() sees only uuid ids', async () => {
  const junk = `${PREFIX}not-a-uuid`;
  const w = world({
    rooms: [`${PREFIX}${A}`, `${PREFIX}${B}`, junk],
    running: [A],
  });
  const r = await runSweep(w.deps);
  assertEquals(w.runningAsked, [[A, B]]);
  const deletes = w.log.filter((l) => l.startsWith('deleteRoom'));
  assertEquals(deletes, [`deleteRoom ${PREFIX}${B}`, `deleteRoom ${junk}`]);
  assertEquals(r.orphans, 2);
  assertEquals(r.ok, true);
  assertEquals(w.finishes, [[LEASE, true]]);
  assertEquals(w.log[0], `listRooms ${PREFIX}`);
});

Deno.test('orphan matching is case-insensitive on the running ids', async () => {
  const w = world({ rooms: [`${PREFIX}${A}`], running: [A.toUpperCase()] });
  const r = await runSweep(w.deps);
  assertEquals(r.orphans, 0);
  assertEquals(w.log.filter((l) => l.startsWith('deleteRoom')), []);
});

Deno.test('the database is asked which calls run AFTER the rooms were listed', async () => {
  const w = world({ rooms: [`${PREFIX}${A}`] });
  await runSweep(w.deps);
  // listRooms is logged by the engine before running() is reached; running() is only called with the listing's ids
  assertEquals(w.log[0], `listRooms ${PREFIX}`);
  assertEquals(w.runningAsked.length, 1);
});

Deno.test('per call: people null -> roomExists=false and []', async () => {
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [`${PREFIX}${A}`]: null },
  });
  await runSweep(w.deps);
  assertEquals(w.sweepCalls, [{ callId: A, roomExists: false, people: [] }]);
  assertEquals(w.finishes, [[LEASE, true]]);
});

Deno.test('per call: participants are mapped to snake_case', async () => {
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: {
      [`${PREFIX}${A}`]: [
        ep('PA_1', 'u1', { joinedAt: 1234, camera: true, session: 'S1' }),
        ep('PA_2', 'u2', { joinedAt: null, camera: false, session: null }),
      ],
    },
  });
  await runSweep(w.deps);
  assertEquals(w.sweepCalls[0].roomExists, true);
  assertEquals(w.sweepCalls[0].people, [
    { sid: 'PA_1', identity: 'u1', joined_at: 1234, camera: true, session: 'S1', screen: null },
    { sid: 'PA_2', identity: 'u2', joined_at: null, camera: false, session: null, screen: null },
  ]);
});

Deno.test('remove list is by sid, removed by identity; an unknown sid is skipped', async () => {
  const room = `${PREFIX}${A}`;
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1'), ep('PA_2', 'u2')] },
    result: { [A]: { remove: ['PA_2', 'PA_GHOST'], end: null } },
  });
  const r = await runSweep(w.deps);
  assertEquals(w.log.filter((l) => l.startsWith('remove')), [`remove ${room} u2`]);
  assertEquals(r.removed, 1);
  assertEquals(r.ended, 0);
});

Deno.test('end -> deleteRoom(room); not when the room was null, but still counted as ended', async () => {
  const room = `${PREFIX}${A}`;
  const exists = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1')] },
    result: { [A]: { remove: [], end: 'time' } },
  });
  const r1 = await runSweep(exists.deps);
  assertEquals(exists.log.filter((l) => l.startsWith('deleteRoom')), [`deleteRoom ${room}`]);
  assertEquals(r1.ended, 1);

  const gone = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: null },
    result: { [A]: { remove: [], end: 'time' } },
  });
  const r2 = await runSweep(gone.deps);
  assertEquals(gone.log.filter((l) => l.startsWith('deleteRoom')), []);
  assertEquals(r2.ended, 1);
});

Deno.test('the call id is lowercased into the room name', async () => {
  const w = world({ begin: { lease: LEASE, engine: true, calls: [{ id: A.toUpperCase() }] } });
  await runSweep(w.deps);
  assertEquals(w.log.includes(`listParticipants ${PREFIX}${A}`), true);
});

Deno.test('one call throwing does not stop the next; finish(lease, false)', async () => {
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }, { id: B }] },
    people: { [`${PREFIX}${A}`]: new Error('engine hiccup'), [`${PREFIX}${B}`]: [ep('PB_1', 'u1')] },
    result: { [B]: { remove: ['PB_1'], end: null } },
  });
  const r = await quiet(() => runSweep(w.deps));
  assertEquals(r.ok, false);
  assertEquals(r.removed, 1);
  assertEquals(w.sweepCalls.map((c) => c.callId), [B]);
  assertEquals(w.finishes, [[LEASE, false]]);

  // The database answering an error for one call is the same (round 19: the error answer of the batch)
  const w2 = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }, { id: B }] },
    result: { [A]: new Error('db') },
  });
  await quiet(() => runSweep(w2.deps));
  assertEquals(w2.sweepCalls.map((c) => c.callId), [A, B]);
  assertEquals(w2.finishes, [[LEASE, false]]);
});

Deno.test('a deleteRoom failure on an orphan makes ok false; the next orphan is still tried', async () => {
  const w = world({
    rooms: [`${PREFIX}${A}`, `${PREFIX}${B}`],
    running: [],
    deleteFails: [`${PREFIX}${A}`],
  });
  const r = await quiet(() => runSweep(w.deps));
  assertEquals(r.ok, false);
  assertEquals(r.orphans, 1);
  assertEquals(w.log.filter((l) => l.startsWith('deleteRoom')).length, 2);
  assertEquals(w.finishes, [[LEASE, false]]);
});

Deno.test('finish is called even when listRooms throws; calls still processed; ok false', async () => {
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: C }] },
    rooms: new Error('list failed'),
  });
  const r = await quiet(() => runSweep(w.deps));
  assertEquals(w.finishes, [[LEASE, false]]);
  assertEquals(r.ok, false);
  assertEquals(w.sweepCalls.map((c) => c.callId), [C]);
});

Deno.test('finish is called with ok=false when the running-call lookup rejects', async () => {
  const w = world({ begin: { lease: LEASE, engine: true, calls: [] } });
  w.deps.engine.listRooms = () => Promise.resolve([`${PREFIX}${A}`]);
  w.deps.running = () => Promise.reject(new Error('db down'));
  const r = await quiet(() => runSweep(w.deps));
  assertEquals(r.ok, false);
  assertEquals(w.finishes, [[LEASE, false]]);
});

Deno.test('finish receives ok=true only when nothing failed', async () => {
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }, { id: B }] },
    rooms: [`${PREFIX}${C}`],
    running: [],
    people: { [`${PREFIX}${A}`]: [ep('PA_1', 'u1')], [`${PREFIX}${B}`]: null },
    result: { [A]: { remove: ['PA_1'], end: null }, [B]: { remove: [], end: 'time' } },
  });
  const r = await runSweep(w.deps);
  assertEquals(r, { ok: true, calls: 2, removed: 1, ended: 1, orphans: 1, unshared: 0 });
  assertEquals(w.finishes, [[LEASE, true]]);
});

Deno.test('P1711 r3: a finish that rejects propagates (the caller answers 500), after the work ran', async () => {
  const w = world({ begin: { lease: LEASE, engine: true, calls: [{ id: A }] }, rooms: [] });
  w.deps.finish = () => Promise.reject(new Error('finish failed'));
  let threw = false;
  try {
    await runSweep(w.deps);
  } catch {
    threw = true;
  }
  assertEquals(threw, true);
  assertEquals(w.sweepCalls.map((c) => c.callId), [A]);
});

// Review round 19 (Codex 1): metered-services rule 1, one database request per run however many calls run.
Deno.test('round 19: three running calls make one database request; no running call makes none', async () => {
  const w = world({ begin: { lease: LEASE, engine: true, calls: [{ id: A }, { id: B }, { id: C }] } });
  await runSweep(w.deps);
  assertEquals(w.batches, [3]);
  assertEquals(w.sweepCalls.map((c) => c.callId), [A, B, C]);
  const none = world({ begin: { lease: LEASE, engine: true, calls: [] } });
  await runSweep(none.deps);
  assertEquals(none.batches, []);
});

Deno.test('round 19: a call whose listing fails is left out of the one request; the others are still decided', async () => {
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }, { id: B }] },
    people: { [`${PREFIX}${A}`]: new Error('engine hiccup') },
  });
  const r = await quiet(() => runSweep(w.deps));
  assertEquals(w.batches, [1]);
  assertEquals(w.sweepCalls.map((c) => c.callId), [B]);
  assertEquals(r.ok, false);
});

Deno.test('round 19: the one request failing removes nobody, ends nothing, and records no success', async () => {
  const room = `${PREFIX}${A}`;
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1')] },
    result: { [A]: { remove: ['PA_1'], end: 'time' } },
    batchError: new Error('db down'),
  });
  const r = await quiet(() => runSweep(w.deps));
  assertEquals(w.log.filter((l) => l.startsWith('remove') || l.startsWith('deleteRoom')), []);
  assertEquals(r.ok, false);
  assertEquals(w.finishes, [[LEASE, false]]);
});

Deno.test('round 19 (Codex 4): a run whose finish recorded no success (its lease ran out) does not say ok', async () => {
  const w = world({ begin: { lease: LEASE, engine: true, calls: [] }, recorded: false });
  const r = await runSweep(w.deps);
  assertEquals(w.finishes, [[LEASE, true]]);
  assertEquals(r.ok, false);
  const control = world({ begin: { lease: LEASE, engine: true, calls: [] } });
  assertEquals((await runSweep(control.deps)).ok, true);
});

Deno.test('round 19 (Opus L4): the default order is a fresh shuffle of every call, each kept once', async () => {
  const ids = [A, B, C];
  const seen = new Set<string>();
  for (let i = 0; i < 60; i++) {
    const out = shuffled(ids);
    assertEquals([...out].sort(), [...ids].sort());
    seen.add(out.join());
  }
  assertEquals(seen.size > 1, true); // 60 runs all in one of 6 orders: about 1 in 10^46
  assertEquals(ids, [A, B, C]); // the input is not reordered
  // runSweep uses it when no order is given
  const w = world({ begin: { lease: LEASE, engine: true, calls: [{ id: A }, { id: B }, { id: C }] } });
  delete w.deps.order;
  await runSweep(w.deps);
  assertEquals(w.sweepCalls.map((c) => c.callId).sort(), [A, B, C].sort());
});

Deno.test('round 19 (Opus L5): an ended call removes each person before deleting the room, once each', async () => {
  const room = `${PREFIX}${A}`;
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1'), ep('PA_2', 'u2'), ep('PA_3', 'u3')] },
    result: { [A]: { remove: ['PA_2'], end: 'time' } },
  });
  const r = await runSweep(w.deps);
  assertEquals(w.log.filter((l) => l.startsWith('remove') || l.startsWith('deleteRoom')), [
    `remove ${room} u2`, // the rule's removal
    `remove ${room} u1`,
    `remove ${room} u3`,
    `deleteRoom ${room}`,
  ]);
  assertEquals(r.ok, true);
  assertEquals(r.ended, 1);
});

Deno.test('round 19: a failed end removal still deletes the room and makes the run not ok; control: no end, no removal', async () => {
  const room = `${PREFIX}${A}`;
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1'), ep('PA_2', 'u2')] },
    result: { [A]: { remove: [], end: 'time' } },
    removeFails: ['u1'],
  });
  const r = await runSweep(w.deps);
  assertEquals(w.log.filter((l) => l.startsWith('remove') || l.startsWith('deleteRoom')), [
    `remove ${room} u1`,
    `remove ${room} u2`,
    `deleteRoom ${room}`,
  ]);
  assertEquals(r.ok, false);
  assertEquals(w.finishes.at(-1)?.[1], false);
  const still = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1')] },
    result: { [A]: { remove: [], end: null } },
  });
  await runSweep(still.deps);
  assertEquals(still.log.filter((l) => l.startsWith('remove') || l.startsWith('deleteRoom')), []);
});

Deno.test('round 20 (Codex 2): a failed rule removal still removes the others and deletes the ended room; not ok', async () => {
  const room = `${PREFIX}${A}`;
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1'), ep('PA_2', 'u2'), ep('PA_3', 'u3')] },
    result: { [A]: { remove: ['PA_1', 'PA_2'], end: 'hour' } },
    removeFails: ['u1'],
  });
  const r = await quiet(() => runSweep(w.deps));
  // u1 and u2 by the rule (u1's fails), then at the end u1 once more and u3, then the room. Round 21 (Opus 1): the
  // end skips only removals that worked, so the failed u1 is tried again (this test expected u3 alone before).
  assertEquals(w.log.filter((l) => l.startsWith('remove') || l.startsWith('deleteRoom')), [
    `remove ${room} u1`, `remove ${room} u2`, `remove ${room} u1`, `remove ${room} u3`, `deleteRoom ${room}`,
  ]);
  assertEquals(r.removed, 1);
  assertEquals(r.ended, 1);
  assertEquals(r.ok, false);
  assertEquals(w.finishes, [[LEASE, false]]);
});

Deno.test('round 20 (Codex 3): an orphan room is emptied before it is deleted; a failed listing still deletes it', async () => {
  const room = `${PREFIX}${B}`;
  const w = world({ rooms: [room], running: [], people: { [room]: [ep('PB_1', 'u1'), ep('PB_2', 'u2')] } });
  const r = await runSweep(w.deps);
  assertEquals(w.log.filter((l) => !l.startsWith('listRooms')), [
    `listParticipants ${room}`, `remove ${room} u1`, `remove ${room} u2`, `deleteRoom ${room}`,
  ]);
  assertEquals(r.orphans, 1);
  assertEquals(r.ok, true);

  const failing = world({ rooms: [room], running: [], people: { [room]: new Error('engine hiccup') } });
  const r2 = await quiet(() => runSweep(failing.deps));
  assertEquals(failing.log.filter((l) => l.startsWith('deleteRoom')), [`deleteRoom ${room}`]);
  assertEquals(r2.orphans, 1);
  assertEquals(r2.ok, false);
});

Deno.test('round 20 (Codex 1): listing stops 30 s into the run and the calls listed are still decided; not ok', async () => {
  const run = (msPerListing: number) => {
    let clock = 1_000_000;
    const w = world({ begin: { lease: LEASE, engine: true, calls: [{ id: A }, { id: B }, { id: C }] } });
    w.deps.now = () => clock;
    const list = w.deps.engine.listParticipants;
    w.deps.engine.listParticipants = (room) => {
      clock += msPerListing;
      return list(room);
    };
    return w;
  };
  const slow = run(20_000); // A at 0 s, B at 20 s, C would start at 40 s: past the 30 s budget
  const r = await quiet(() => runSweep(slow.deps));
  assertEquals(slow.sweepCalls.map((c) => c.callId), [A, B]);
  assertEquals(slow.batches, [2]);
  assertEquals(r.ok, false);
  assertEquals(slow.finishes, [[LEASE, false]]);
  assertEquals(LIST_BUDGET_MS, 30_000);

  const quick = run(1_000); // control: every call listed, the run is ok
  const r2 = await runSweep(quick.deps);
  assertEquals(quick.sweepCalls.map((c) => c.callId), [A, B, C]);
  assertEquals(r2.ok, true);
});

Deno.test('round 20 (Opus 9): a call the answer leaves out is not acted on and makes the run not ok', async () => {
  const room = `${PREFIX}${A}`;
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }, { id: B }] },
    people: { [room]: [ep('PA_1', 'u1')] },
    result: { [A]: { remove: ['PA_1'], end: 'hour' }, [B]: { remove: [], end: null } },
    omit: [A],
  });
  const r = await quiet(() => runSweep(w.deps));
  assertEquals(w.log.filter((l) => l.startsWith('remove') || l.startsWith('deleteRoom')), []);
  assertEquals(r.ended, 0);
  assertEquals(r.ok, false);
  // control: answered, the same call is acted on and the run is ok
  const c = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1')] },
    result: { [A]: { remove: ['PA_1'], end: 'hour' } },
  });
  const r2 = await runSweep(c.deps);
  assertEquals(r2.ended, 1);
  assertEquals(r2.ok, true);
});

Deno.test('round 20 (Opus 2): calls go to the database at most 50 per request; a failed request loses only its own', async () => {
  const ids = Array.from({ length: 120 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  const w = world({ begin: { lease: LEASE, engine: true, calls: ids.map((id) => ({ id })) } });
  const r = await runSweep(w.deps);
  assertEquals(BATCH_MAX, 50);
  assertEquals(w.batches, [50, 50, 20]);
  assertEquals(r.ok, true);

  // the second request fails: the first and third are still acted on (their ended calls deleted), the run is not ok
  const ended = Object.fromEntries(ids.map((id) => [id, { remove: [], end: 'hour' }]));
  const f = world({ begin: { lease: LEASE, engine: true, calls: ids.map((id) => ({ id })) }, result: ended });
  let n = 0;
  const send = f.deps.sweepCalls;
  f.deps.sweepCalls = (lease, calls) => (++n === 2 ? Promise.reject(new Error('statement timeout')) : send(lease, calls));
  const r2 = await quiet(() => runSweep(f.deps));
  assertEquals(r2.ended, 70);
  assertEquals(r2.ok, false);
});

Deno.test('round 21 (Gemini 3): orphans are handled after the calls, and none is started past 40 s into the run', async () => {
  const people = { [`${PREFIX}${A}`]: [ep('PA_1', 'u1')] };
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    rooms: [`${PREFIX}${A}`, `${PREFIX}${B}`, `${PREFIX}${C}`],
    running: [A],
    people,
  });
  const r = await runSweep(w.deps);
  const first = (prefix: string) => w.log.findIndex((l) => l.startsWith(prefix));
  assertEquals(first(`listParticipants ${PREFIX}${A}`) < first('listRooms'), true);
  assertEquals(r.orphans, 2);
  assertEquals(r.ok, true);

  // The clock jumps past ORPHAN_STOP_MS after the first orphan: the second is left to the next run. Round 22 (Opus 7): the
  // run stays ok (this test expected not ok in round 21), since a run that is not ok counts toward refusing every join.
  let t = 0;
  const slow = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    rooms: [`${PREFIX}${A}`, `${PREFIX}${B}`, `${PREFIX}${C}`],
    running: [A],
    people,
  });
  slow.deps.now = () => t;
  const del = slow.deps.engine.deleteRoom;
  slow.deps.engine.deleteRoom = (room) => { t += ORPHAN_STOP_MS; return del(room); };
  const r2 = await quiet(() => runSweep(slow.deps));
  assertEquals(slow.log.filter((l) => l.startsWith('deleteRoom')).length, 1);
  assertEquals(r2.orphans, 1);
  assertEquals(r2.ok, true);
  assertEquals(ORPHAN_STOP_MS, 40_000);
});

// Round 23 (Opus 1, 2): this test expected round 22's skip of the whole pass past the stop (no room list, no delete). That
// put leftover rooms off for good when every run was slow, so a run past the stop now still handles exactly one, and the
// 40 seconds still count from the run's start (the clock moves during the calls phase here).
Deno.test('round 23 (Opus 1, 2, 7): a run past ORPHAN_STOP_MS after its calls still handles one leftover room, and stays ok', async () => {
  let t = 0;
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    rooms: [`${PREFIX}${A}`, `${PREFIX}${B}`, `${PREFIX}${C}`],
    running: [A],
    people: { [`${PREFIX}${A}`]: [ep('PA_1', 'u1')], [`${PREFIX}${B}`]: [ep('PB_1', 'u2')] },
  });
  w.deps.now = () => t;
  const sweepCalls = w.deps.sweepCalls;
  w.deps.sweepCalls = (lease, calls) => { t += ORPHAN_STOP_MS; return sweepCalls(lease, calls); };
  const [r, warns] = await warned(() => runSweep(w.deps));
  assertEquals(w.log.filter((l) => l.startsWith('deleteRoom')), [`deleteRoom ${PREFIX}${B}`]); // B first in the fixed order; C waits
  assertEquals(w.log.filter((l) => l.startsWith('remove')), [`remove ${PREFIX}${B} u2`]);
  assertEquals(warns, ['[call-pass sweep] orphan time: 1 room(s) left to the next run']); // round 24 (Gemini 4, Opus 3)
  assertEquals(r.orphans, 1);
  assertEquals(r.ok, true);
  assertEquals(w.finishes, [[LEASE, true]]);
});

Deno.test('round 23 (Opus 1): runs that are all slow still empty every leftover room, one a run', async () => {
  const rooms = [`${PREFIX}${B}`, `${PREFIX}${C}`];
  const gone = new Set<string>();
  for (let run = 0; run < 2; run++) {
    let t = 0;
    const w = world({
      begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
      rooms: rooms.filter((x) => !gone.has(x)),
      running: [A],
      people: {},
    });
    w.deps.now = () => t;
    const sweepCalls = w.deps.sweepCalls;
    w.deps.sweepCalls = (lease, calls) => { t += ORPHAN_STOP_MS + 500; return sweepCalls(lease, calls); };
    const [r, warns] = await warned(() => runSweep(w.deps));
    for (const l of w.log) if (l.startsWith('deleteRoom ')) gone.add(l.slice('deleteRoom '.length));
    assertEquals(r.ok, true);
    assertEquals(warns.length, run === 0 ? 1 : 0); // round 24 (Gemini 4, Opus 3): no warning once nothing is left
  }
  assertEquals([...gone].sort(), [...rooms].sort());
});

Deno.test('round 24 (Gemini 1): a run whose calls took ORPHAN_LAST_MS starts no orphan request, warns, and stays ok', async () => {
  let t = 0;
  const w = world({ begin: { lease: LEASE, engine: true, calls: [{ id: A }] }, rooms: [`${PREFIX}${A}`, `${PREFIX}${B}`], running: [A] });
  w.deps.now = () => t;
  const sweepCalls = w.deps.sweepCalls;
  w.deps.sweepCalls = (lease, calls) => { t += ORPHAN_LAST_MS; return sweepCalls(lease, calls); };
  const [r, warns] = await warned(() => runSweep(w.deps));
  assertEquals(w.log.filter((l) => l.startsWith('listRooms') || l.startsWith('deleteRoom')), []);
  // Round 26 (Gemini 1): the text is pinned, not only that a line was written.
  assertEquals(warns, ['[call-pass sweep] orphan pass skipped: the calls took past 42 seconds; any leftover rooms wait for the next run']);
  assertEquals(r.ok, true);
  assertEquals(w.finishes, [[LEASE, true]]);
});

Deno.test('round 24 (Gemini 1, Opus 1): a room list that ends past ORPHAN_LAST_MS starts no further request', async () => {
  let t = 0;
  const w = world({ rooms: [`${PREFIX}${B}`], running: [] });
  w.deps.now = () => t;
  const engine = w.deps.engine;
  w.deps.engine = { ...engine, listRooms: (p) => { t += ORPHAN_LAST_MS; return engine.listRooms(p); } };
  const [r, warns] = await warned(() => runSweep(w.deps));
  assertEquals(w.runningAsked, []);
  assertEquals(w.log.filter((l) => l.startsWith('deleteRoom') || l.startsWith('listParticipants')), []);
  assertEquals(r.orphans, 0);
  // Round 26 (Gemini 1): the text is pinned, not only that a line was written.
  assertEquals(warns, ['[call-pass sweep] orphan pass stopped after the room list: its 1 room(s), live or not, are checked next run']);
  assertEquals(r.ok, true);
});

Deno.test('round 24 (Opus 1): a room whose removals reach ORPHAN_LAST_MS is left, not deleted, and not counted', async () => {
  let t = 0;
  const room = `${PREFIX}${B}`;
  const w = world({ rooms: [room], running: [], people: { [room]: [ep('PB_1', 'u1'), ep('PB_2', 'u2')] } });
  w.deps.now = () => t;
  const engine = w.deps.engine;
  w.deps.engine = { ...engine, removeParticipant: (r, id) => { t += ORPHAN_LAST_MS; return engine.removeParticipant(r, id); } };
  const [r, warns] = await warned(() => runSweep(w.deps));
  assertEquals(w.log.filter((l) => l.startsWith('remove') || l.startsWith('deleteRoom')), [`remove ${room} u1`]);
  assertEquals(r.orphans, 0);
  assertEquals(warns, ['[call-pass sweep] orphan time: 1 room(s) left to the next run']);
  assertEquals(r.ok, true);
});

Deno.test('round 24 (Opus 1): a running-call lookup that ends past ORPHAN_LAST_MS starts no room, not even the first', async () => {
  let t = 0;
  const room = `${PREFIX}${B}`;
  const w = world({ rooms: [room], running: [], people: { [room]: [ep('PB_1', 'u1')] } });
  w.deps.now = () => t;
  const running = w.deps.running;
  w.deps.running = (lease, ids) => { t += ORPHAN_LAST_MS; return running(lease, ids); };
  const [r, warns] = await warned(() => runSweep(w.deps));
  assertEquals(w.log.filter((l) => l.startsWith('listParticipants') || l.startsWith('remove') || l.startsWith('deleteRoom')), []);
  assertEquals(warns, ['[call-pass sweep] orphan time: 1 room(s) left to the next run']);
  assertEquals(r.ok, true);
});

Deno.test('round 24 (Gemini 1, Opus 1): the last orphan request plus its timeout ends 3 s inside the 55 s lease', () => {
  // Round 25 (Opus 3): against the engine's own timeout, not a copy of it; 3 s is left to record the run. The 55 s is the
  // lease the database sets (lease_until = now() + interval '55 seconds', chat_call_sweep_begin as last defined in
  // migration 20261124054233, corrected in review round 27, Opus 2); a copy of it here
  // would drift just the same (review round 26, Gemini 4, not taken).
  assertEquals(ORPHAN_LAST_MS + ENGINE_REQUEST_MS + 3_000 <= 55_000, true);
  assertEquals(ORPHAN_LAST_MS >= ORPHAN_STOP_MS, true);
});

Deno.test('round 25 (Gemini 3): a room with no call id is an orphan, deleted with no running-call lookup', async () => {
  const w = world({ rooms: [`${PREFIX}stray`], running: [] });
  const r = await runSweep(w.deps);
  assertEquals(w.runningAsked, []);
  assertEquals(w.log.filter((l) => l.startsWith('deleteRoom')), [`deleteRoom ${PREFIX}stray`]);
  assertEquals(r.orphans, 1);
});

Deno.test('round 25 (Gemini 3): a room with no call id, listed past ORPHAN_LAST_MS, is left and warned', async () => {
  let t = 0;
  const w = world({ rooms: [`${PREFIX}stray`], running: [] });
  w.deps.now = () => t;
  const engine = w.deps.engine;
  w.deps.engine = { ...engine, listRooms: (p) => { t += ORPHAN_LAST_MS; return engine.listRooms(p); } };
  const [r, warns] = await warned(() => runSweep(w.deps));
  assertEquals(w.runningAsked, []);
  assertEquals(w.log.filter((l) => l.startsWith('listParticipants') || l.startsWith('deleteRoom')), []);
  assertEquals(warns, ['[call-pass sweep] orphan time: 1 room(s) left to the next run']);
  assertEquals(r.ok, true);
});

Deno.test('round 25 (Opus 2): an empty room whose people list ends past ORPHAN_LAST_MS is not deleted that run', async () => {
  let t = 0;
  const room = `${PREFIX}${B}`;
  const w = world({ rooms: [room], running: [], people: { [room]: [] } });
  w.deps.now = () => t;
  const engine = w.deps.engine;
  w.deps.engine = { ...engine, listParticipants: (r) => { t += ORPHAN_LAST_MS; return engine.listParticipants(r); } };
  const [r, warns] = await warned(() => runSweep(w.deps));
  assertEquals(w.log.filter((l) => l.startsWith('deleteRoom')), []);
  assertEquals(r.orphans, 0);
  assertEquals(warns, ['[call-pass sweep] orphan time: 1 room(s) left to the next run']);
  assertEquals(r.ok, true);
});

Deno.test('round 24 (Gemini 2): no rooms, no running-call lookup', async () => {
  const w = world({ rooms: [] });
  await runSweep(w.deps);
  assertEquals(w.runningAsked, []);
});

Deno.test('round 24 (Opus 3): with no order given, leftover rooms go in a fresh shuffle', async () => {
  const rooms = [0, 1, 2, 3, 4, 5].map((i) => `${PREFIX}room-${i}`);
  const first = new Set<string>();
  for (let i = 0; i < 30; i++) {
    const w = world({ rooms, running: [] });
    w.deps.order = undefined;
    await runSweep(w.deps);
    first.add(w.log.find((l) => l.startsWith('deleteRoom')) ?? '');
  }
  assertEquals(first.size > 1, true); // 30 runs all starting with one room: about 1 in 10^22
});

Deno.test('round 23 (Opus 6): leftover rooms go in the run\'s order (the hook whose default shuffle round 19 tests)', async () => {
  const w = world({ rooms: [`${PREFIX}${B}`, `${PREFIX}${C}`], running: [] });
  w.deps.order = <T,>(xs: readonly T[]) => [...xs].reverse();
  await runSweep(w.deps);
  assertEquals(w.log.filter((l) => l.startsWith('deleteRoom')), [`deleteRoom ${PREFIX}${C}`, `deleteRoom ${PREFIX}${B}`]);
});

Deno.test('round 22 (Opus 1): a lost batch answer still empties and deletes the ended call\'s room in the same run', async () => {
  const room = `${PREFIX}${A}`;
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    rooms: [room],
    running: [], // the database ended A, but its answer never came back
    people: { [room]: [ep('PA_1', 'u1')] },
    batchError: new Error('answer lost'),
  });
  const r = await quiet(() => runSweep(w.deps));
  assertEquals(w.log.filter((l) => l.startsWith('remove') || l.startsWith('deleteRoom')), [`remove ${room} u1`, `deleteRoom ${room}`]);
  assertEquals(r.orphans, 1);
  assertEquals(r.ok, false);
});

// P1780: shares the database refuses end without removing the person; the right to share goes only with `revoke`.
const U = (identity: string, track = `TR_${identity}`, revoke = false) => ({ identity, track, revoke });

Deno.test('P1780: unshare mutes each named track; skips people removed this run and people not in the room', async () => {
  const room = `${PREFIX}${A}`;
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1'), ep('PA_2', 'u2'), ep('PA_3', 'u3')] },
    result: { [A]: { remove: ['PA_2'], end: null, unshare: [U('u1'), U('u2'), U('ghost')] } },
  });
  const r = await runSweep(w.deps);
  assertEquals(w.log.filter((l) => l.startsWith('unshare') || l.startsWith('revoke')), [`unshare ${room} u1 TR_u1`]);
  assertEquals(r.unshared, 1);
  assertEquals(r.removed, 1);
  assertEquals(r.ok, true);
});

Deno.test('P1780: revoke takes the right to share before muting; without it the right stays', async () => {
  const room = `${PREFIX}${A}`;
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1'), ep('PA_2', 'u2')] },
    result: { [A]: { remove: [], end: null, unshare: [U('u1', 'TR_a', true), U('u2', 'TR_b', false)] } },
  });
  await runSweep(w.deps);
  assertEquals(w.log.filter((l) => l.startsWith('unshare') || l.startsWith('revoke')), [`revoke ${room} u1`, `unshare ${room} u1 TR_a`, `unshare ${room} u2 TR_b`]);
});

Deno.test('P1780: a failed share end makes the run not ok; an ended call ends no share (its room goes)', async () => {
  const room = `${PREFIX}${A}`;
  const failing = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1')] },
    result: { [A]: { remove: [], end: null, unshare: [U('u1')] } },
    unshareFails: ['u1'],
  });
  const r = await runSweep(failing.deps);
  assertEquals(r.ok, false);
  assertEquals(r.unshared, 0);

  const ended = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1')] },
    result: { [A]: { remove: [], end: 'hour', unshare: [U('u1')] } },
  });
  await runSweep(ended.deps);
  assertEquals(ended.log.filter((l) => l.startsWith('unshare')), []);
});

Deno.test('P1780: every share on a connection is muted, the reported one once', async () => {
  const room = `${PREFIX}${A}`;
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1')] },
    result: { [A]: { remove: [], end: null, unshare: [{ identity: 'u1', track: 'TR_a', tracks: ['TR_a', 'TR_b', 7] as unknown as string[], revoke: true }] } },
  });
  await runSweep(w.deps);
  assertEquals(w.log.filter((l) => l.startsWith('unshare') || l.startsWith('revoke')),
    [`revoke ${room} u1`, `unshare ${room} u1 TR_a`, `unshare ${room} u1 TR_b`]);
});

Deno.test('P1780: a share step the database could not run makes the run not ok', async () => {
  const room = `${PREFIX}${A}`;
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1')] },
    result: { [A]: { remove: [], end: null, share_error: 'XX000' } },
  });
  const r = await runSweep(w.deps);
  assertEquals(r.ok, false);
});

Deno.test('P1780: the share is sent to the database with each person', async () => {
  const room = `${PREFIX}${A}`;
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A }] },
    people: { [room]: [ep('PA_1', 'u1', { screen: { track: 'TR_s', width: 1280, height: 720, count: 1, tracks: ['TR_s'] } })] },
    result: { [A]: { remove: [], end: null } },
  });
  await runSweep(w.deps);
  assertEquals(w.sweepCalls[0].people[0].screen, { track: 'TR_s', width: 1280, height: 720, count: 1, tracks: ['TR_s'] }); // count: two shares on one connection end (r3)
});

// --- P1908: a call with breakout rooms ---------------------------------------
const R1 = 'e1111111-1111-4111-8111-111111111111';
const R2 = 'e2222222-2222-4222-8222-222222222222';
const withRooms = (rooms: string[]): SweepBegin => ({ lease: LEASE, engine: true, calls: [{ id: A, rooms }] });

Deno.test('P1908: one call, its rooms read together: the database gets everyone once, each with their room', async () => {
  const w = world({ begin: withRooms([R1, R2]), people: { [PREFIX + A]: null, [PREFIX + R1]: [ep('s1', 'u1')], [PREFIX + R2]: [ep('s2', 'u2')] } });
  assertEquals((await runSweep(w.deps)).ok, true);
  assertEquals(w.batches, [1]);
  assertEquals(w.sweepCalls[0].roomExists, true); // the main room is gone, the call is not
  assertEquals(w.sweepCalls[0].people.map((p) => [p.identity, p.room]), [['u1', R1], ['u2', R2]]);
});

Deno.test('P1908: one room that cannot be read leaves the whole call out: nobody is reported gone; control: another call is decided', async () => {
  const w = world({
    begin: { lease: LEASE, engine: true, calls: [{ id: A, rooms: [R1] }, { id: B }] },
    people: { [PREFIX + A]: [ep('s1', 'u1')], [PREFIX + R1]: new Error('engine'), [PREFIX + B]: [ep('s9', 'u9')] },
  });
  assertEquals((await quiet(() => runSweep(w.deps))).ok, false);
  assertEquals(w.sweepCalls.map((c) => c.callId), [B]);
});

Deno.test('P1908: a stray connection is removed from the room it is in, and its person\'s other one stays', async () => {
  const w = world({
    begin: withRooms([R1]),
    people: { [PREFIX + A]: [ep('s1', 'u1', { screen: { track: 'T', width: 1, height: 1, count: 1, tracks: ['T'] } })], [PREFIX + R1]: [ep('s2', 'u1')] },
    result: { [A]: { remove: ['s2'], end: null, unshare: [U('u1', 'T')] } },
  });
  await runSweep(w.deps);
  assertEquals(w.log.filter((l) => /^(remove|unshare)/.test(l)), [`remove ${PREFIX}${R1} u1`, `unshare ${PREFIX}${A} u1 T`]);
});

Deno.test('P1908: an ended call empties and deletes all 16 rooms; one failed delete does not keep the others', async () => {
  const rooms = Array.from({ length: 15 }, (_, i) => `e${String(i).padStart(7, '0')}-1111-4111-8111-111111111111`);
  const people = Object.fromEntries([A, ...rooms].map((r, i) => [PREFIX + r, [ep(`s${i}`, `u${i}`)]]));
  const w = world({ begin: withRooms(rooms), people, result: { [A]: { remove: [], end: 'hour' } }, deleteFails: [PREFIX + rooms[3]] });
  const out = await quiet(() => runSweep(w.deps));
  assertEquals([out.ok, out.ended], [false, 1]);
  assertEquals(w.log.filter((l) => l.startsWith('deleteRoom')).length, 16);
  assertEquals(w.log.filter((l) => l.startsWith('remove ')).length, 16);
});
