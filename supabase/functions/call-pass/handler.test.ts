// Deno test: run from the repo root with
//   deno test --config supabase/functions/deno.json -A supabase/functions/call-pass/
//
// P1688, P1711. Every gate of handleCallPass, exercised with fakes. Each refusal sits next to the same call succeeding for the
// caller entitled to it (the control), so a handler that refuses everything cannot pass.
import { assert, assertEquals, assertFalse, assertNotEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  callRoomName,
  callRoomPrefix,
  handleCallPass,
  named,
  refusalFromError,
  secretMatches,
  sessionIdFromJwt,
  type CallConfig,
  type HandlerDeps,
  type IssuedPass,
  type PassRefusal,
} from './handler.ts';

const ALICE = '11111111-1111-4111-8111-111111111111';
const CONV = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_CONV = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CALL = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SESSION = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const NOW = 1_800_000_000;
const ENDS_AT = NOW + 3600;
const SECRET = 'test-livekit-secret-value';
const CRON = 'cron-secret-value-for-tests';
const CONFIG: CallConfig = {
  apiKey: 'APIkeyForTests',
  apiSecret: SECRET,
  url: 'wss://example.livekit.test',
  callEnv: 'test',
  cronSecret: CRON,
};

const enc = new TextEncoder();
const b64urlOf = (v: unknown) =>
  btoa(String.fromCharCode(...enc.encode(JSON.stringify(v)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A real-shaped JWT; the signature is junk because getUserId is faked. */
function fakeJwt(payload: Record<string, unknown>): string {
  return `${b64urlOf({ alg: 'HS256', typ: 'JWT' })}.${b64urlOf(payload)}.c2ln`;
}
const JWT = fakeJwt({ sub: ALICE, session_id: SESSION });
const JWT_NO_SESSION = fakeJwt({ sub: ALICE });

function deps(over: Partial<HandlerDeps> = {}): HandlerDeps {
  return {
    corsHeaders: { 'Access-Control-Allow-Origin': 'https://claritypledge.com' },
    config: CONFIG,
    getUserId: (t) => Promise.resolve(t === 'not-a-session' ? null : ALICE),
    issuePass: () => Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT }),
    ensureRoom: () => Promise.resolve(),
    refundPass: () => Promise.resolve(),
    getDisplayName: () => Promise.resolve('Alice Test'),
    now: () => NOW,
    ...over,
  };
}

function post(body: unknown, token: string | null = JWT, extra: Record<string, string> = {}): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...extra };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request('https://x.test/functions/v1/call-pass', { method: 'POST', headers, body: JSON.stringify(body) });
}

const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const decode = (part: string) => JSON.parse(new TextDecoder().decode(b64(part)));

async function verifies(token: string, secret: string): Promise<boolean> {
  const [h, p, s] = token.split('.');
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, b64(s), enc.encode(`${h}.${p}`));
}

async function success(over: Partial<HandlerDeps> = {}, body: unknown = { conversationId: CONV }) {
  const res = await handleCallPass(post(body), deps(over));
  assertEquals(res.status, 200);
  return await res.json() as { token: string; url: string; callId: string; endsAt: number };
}

function counter() {
  let n = 0;
  return { hit: () => { n++; }, get n() { return n; } };
}

Deno.test('success: returns token, url, callId, endsAt; every claim is as specified', async () => {
  const out = await success();
  assertEquals(out.url, CONFIG.url);
  assertEquals(out.callId, CALL);
  assertEquals(out.endsAt, ENDS_AT);
  const [h, p] = out.token.split('.');
  assertEquals(decode(h), { alg: 'HS256', typ: 'JWT' });
  const claims = decode(p);
  assertEquals(claims.iss, CONFIG.apiKey);
  assertEquals(claims.sub, ALICE);
  assertEquals(claims.name, 'Alice Test');
  assertEquals(claims.nbf, NOW);
  assertEquals(claims.exp, NOW + 300);
  assert(claims.exp - claims.nbf <= 300);
  const v = claims.video;
  assertEquals(v.room, `test-call-${CALL}`);
  assertEquals(v.roomJoin, true);
  assertEquals(v.canSubscribe, true);
  assertEquals(v.canPublish, true);
  assertEquals(v.canPublishSources, ['microphone', 'camera']);
  assertEquals(v.canPublishData, true); // P1799 §1: the recording nudge
  for (const k of ['roomAdmin', 'roomRecord', 'roomCreate', 'roomList', 'ingressAdmin', 'hidden', 'recorder', 'canUpdateOwnMetadata']) {
    assert(!v[k], `grant ${k} must be absent or false`);
  }
  assertEquals(v.canUpdateOwnMetadata, false);
  assertEquals(Object.keys(v).sort(), ['canPublish', 'canPublishData', 'canPublishSources', 'canSubscribe', 'canUpdateOwnMetadata', 'room', 'roomJoin']);
});

Deno.test('signature verifies with the secret and fails with a different secret', async () => {
  const { token } = await success();
  assert(await verifies(token, SECRET));
  assertFalse(await verifies(token, SECRET + 'x'));
  const [h, , s] = token.split('.');
  const forged = `${h}.${btoa(JSON.stringify({ sub: 'someone-else' })).replace(/=+$/, '')}.${s}`;
  assertFalse(await verifies(forged, SECRET));
});

Deno.test('room name comes from CALL_ENV and the call id; live differs from test', async () => {
  const live = await success({ config: { ...CONFIG, callEnv: 'live' } });
  assertEquals(decode(live.token.split('.')[1]).video.room, `live-call-${CALL}`);
  assertEquals(callRoomName('test', CALL.toUpperCase()), `test-call-${CALL}`);
  assertNotEquals(callRoomName('test', CALL), callRoomName('live', CALL));
  assertEquals(callRoomPrefix('test'), 'test-call-');
  assertEquals(callRoomPrefix('live'), 'live-call-');
});

Deno.test('success: room is callRoomName(env, callId) and ensureRoom ran with it before the token was returned', async () => {
  const events: string[] = [];
  const rooms: string[] = [];
  const res = await handleCallPass(post({ conversationId: CONV }), deps({
    ensureRoom: (r) => { events.push('ensure'); rooms.push(r); return Promise.resolve(); },
    getDisplayName: () => { events.push('name'); return Promise.resolve('A'); },
  }));
  assertEquals(res.status, 200);
  assertEquals(rooms, [callRoomName('test', CALL)]);
  assertEquals(events[0], 'ensure');
});

Deno.test('P1746: roomCap from issuePass is forwarded to ensureRoom', async () => {
  const seen: Array<{ room: string; roomCap?: number }> = [];
  const res = await handleCallPass(post({ conversationId: CONV }), deps({
    issuePass: () => Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT, roomCap: 90 }),
    ensureRoom: (room, roomCap) => { seen.push({ room, roomCap }); return Promise.resolve(); },
  }));
  assertEquals(res.status, 200);
  assertEquals(seen, [{ room: callRoomName('test', CALL), roomCap: 90 }]);
});

Deno.test('P1787: an event meeting pass carries its latest end; any other pass does not', async () => {
  const meeting = await handleCallPass(post({ conversationId: CONV }), deps({
    issuePass: () => Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT, meetingLatestEnd: ENDS_AT + 600 }),
  }));
  assertEquals(meeting.status, 200);
  assertEquals((await meeting.json()).meetingLatestEnd, ENDS_AT + 600);
  const chat = await handleCallPass(post({ conversationId: CONV }), deps());
  assertEquals('meetingLatestEnd' in (await chat.json()), false);
});

Deno.test('ensureRoom throws -> 503 engine, no token (control: same call succeeds)', async () => {
  // Review round 5 (spec change): a failure after the pass was recorded answers 503 `engine`, which the client does not
  // retry, instead of 500: each retry would spend another of the person's 6 passes.
  await success();
  const res = await quietly(() => handleCallPass(post({ conversationId: CONV }), deps({ ensureRoom: () => Promise.reject(new Error('engine down')) })));
  assertEquals(res.status, 503);
  assertEquals(await res.json(), { error: 'engine' });
});

// P1908: `room` is no longer ignored (it names a breakout room, below); an engine room name in it is not a room id.
Deno.test('a room name, display name, identity or env in the request is ignored', async () => {
  const { token } = await success({}, {
    conversationId: CONV,
    roomName: 'live-call-' + OTHER_CONV,
    name: 'Mallory',
    displayName: 'Mallory',
    identity: 'mallory',
    userId: 'mallory',
    env: 'live',
    callEnv: 'live',
    callId: OTHER_CONV,
    session: 'x',
  });
  const claims = decode(token.split('.')[1]);
  assertEquals(claims.video.room, `test-call-${CALL}`);
  assertEquals(claims.name, 'Alice Test');
  assertEquals(claims.sub, ALICE);
  assertEquals(claims.attributes, { session: SESSION });
});

Deno.test('issuePass receives the caller id, the lowercased conversation id and the session id', async () => {
  const seen: Array<[string, string, string]> = [];
  const issue = (u: string, c: string, s: string): Promise<IssuedPass> => {
    seen.push([u, c, s]);
    return Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT });
  };
  await success({ issuePass: issue });
  await success({ issuePass: issue }, { conversationId: CONV.toUpperCase() });
  assertEquals(seen, [[ALICE, CONV, SESSION], [ALICE, CONV, SESSION]]);
});

Deno.test('attributes.session equals the JWT session_id (lowercased)', async () => {
  const { token } = await success();
  assertEquals(decode(token.split('.')[1]).attributes, { session: SESSION });
  const upper = fakeJwt({ sub: ALICE, session_id: SESSION.toUpperCase() });
  const res = await handleCallPass(post({ conversationId: CONV }, upper), deps());
  assertEquals(decode((await res.json()).token.split('.')[1]).attributes, { session: SESSION });
});

Deno.test('exp = min(now + 300, endsAt) for both orderings', async () => {
  const far = await success({ issuePass: () => Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: NOW + 10_000 }) });
  assertEquals(decode(far.token.split('.')[1]).exp, NOW + 300);
  const near = await success({ issuePass: () => Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: NOW + 90 }) });
  assertEquals(decode(near.token.split('.')[1]).exp, NOW + 90);
});

Deno.test('a person with no display name gets a token with no name claim', async () => {
  const { token } = await success({ getDisplayName: () => Promise.resolve(null) });
  assertEquals('name' in decode(token.split('.')[1]), false);
});

Deno.test('a display name that is only spaces gives no name claim; a padded one is trimmed', async () => {
  const blank = await success({ getDisplayName: () => Promise.resolve('   ') });
  assertEquals('name' in decode(blank.token.split('.')[1]), false);
  const padded = await success({ getDisplayName: () => Promise.resolve('  Alice Test ') });
  assertEquals(decode(padded.token.split('.')[1]).name, 'Alice Test');
});

Deno.test('refusalFromError: known codes map; unknown code and no code throw', () => {
  assertEquals(refusalFromError({ code: '42501' }), 'refused');
  assertEquals(refusalFromError({ code: '55000' }), 'refused');
  const table: Array<[string, PassRefusal]> = [
    ['CC001', 'not_open'],
    ['CC002', 'month_used'],
    ['CC003', 'sweep_down'],
    ['CC004', 'call_full'],
    ['CC005', 'busy'],
    ['CC006', 'share_used'],
    ['CC007', 'too_many'],
    ['CC008', 'call_over'],
    // P1711 D18: the two direct-call refusals the ringing migration added.
    ['CC012', 'not_answered'],
    ['CC013', 'answered_elsewhere'],
    // P1746: online_cp event meeting refusals.
    ['CC014', 'meeting_cancelled'],
    ['CC015', 'meeting_not_open'],
    // P1822: the third person's grace ran out.
    ['CC030', 'upgrade_needed'],
    // P1908: the breakout rooms are closed; or open, and this one is not theirs.
    ['CC040', 'room_closed'],
    ['CC042', 'room_not_yours'],
  ];
  for (const [code, reason] of table) assertEquals(refusalFromError({ code }), reason);
  for (const err of [{ code: '' }, { code: 'PGRST202' }, {}, { code: '42P01' }, { code: 'CC009' }, { code: 'cc001' }]) {
    let threw = false;
    try {
      refusalFromError(err);
    } catch {
      threw = true;
    }
    assertEquals(threw, true, JSON.stringify(err));
  }
});

Deno.test('every PassRefusal -> 403 {error:refused, reason}, nothing minted (control: ok succeeds)', async () => {
  await success();
  const reasons: PassRefusal[] = ['refused', 'not_open', 'month_used', 'sweep_down', 'call_full', 'busy', 'share_used', 'too_many', 'call_over', 'not_answered', 'answered_elsewhere', 'meeting_cancelled', 'meeting_not_open', 'upgrade_needed', 'room_closed'];
  const ensure = counter();
  for (const reason of reasons) {
    const res = await handleCallPass(post({ conversationId: CONV }), deps({
      issuePass: () => Promise.resolve({ kind: 'refused', reason }),
      ensureRoom: () => { ensure.hit(); return Promise.resolve(); },
    }));
    assertEquals(res.status, 403);
    assertEquals(await res.json(), { error: 'refused', reason });
  }
  assertEquals(ensure.n, 0);
});

Deno.test('the pass function throws -> 500 with no detail, no token (fail closed)', async () => {
  await success();
  for (const err of [new Error('connection reset'), new TypeError('fetch failed')]) {
    const res = await handleCallPass(post({ conversationId: CONV }), deps({ issuePass: () => Promise.reject(err) }));
    assertEquals(res.status, 500);
    const text = await res.text();
    assertEquals(JSON.parse(text), { error: 'failed' });
    assertFalse(text.includes('token'));
    assertFalse(text.includes(err.message));
  }
});

// Review round 6 (Opus L2): the database counted the pass, but the answer had no usable shape, so nothing can be refunded.
// A 500 would be retried by the client and spend more passes; this answers 503 `engine`, which is final.
Deno.test('a malformed pass answer (PassShapeError) -> 503 engine, no token; control: another error stays 500', async () => {
  const bad = await handleCallPass(post({ conversationId: CONV }), deps({ issuePass: () => Promise.reject(named('PassShapeError')) }));
  assertEquals(bad.status, 503);
  assertEquals(await bad.json(), { error: 'engine' });
  const other = await handleCallPass(post({ conversationId: CONV }), deps({ issuePass: () => Promise.reject(named('RpcTransportError')) }));
  assertEquals(other.status, 500);
});

Deno.test('a body declared larger than 1024 bytes -> 400, issuePass not asked', async () => {
  const asked = counter();
  const d = deps({ issuePass: () => { asked.hit(); return Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT }); } });
  const big = new Request('https://x.test/functions/v1/call-pass', {
    method: 'POST',
    headers: { Authorization: `Bearer ${JWT}`, 'Content-Length': '1025' },
    body: JSON.stringify({ conversationId: CONV }),
  });
  assertEquals((await handleCallPass(big, d)).status, 400);
  // A streamed body declares no length; it is read only up to the cap and then refused.
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < 4; i++) c.enqueue(new Uint8Array(512).fill(97));
      c.close();
    },
  });
  const streamed = new Request('https://x.test/functions/v1/call-pass', {
    method: 'POST',
    headers: { Authorization: `Bearer ${JWT}` },
    body: stream,
    // deno-lint-ignore no-explicit-any
    duplex: 'half' as any,
  } as RequestInit);
  assertEquals(streamed.headers.get('content-length'), null);
  assertEquals((await handleCallPass(streamed, d)).status, 400);
  assertEquals(asked.n, 0);
  // control: a normal body reaches the database
  assertEquals((await handleCallPass(post({ conversationId: CONV }), d)).status, 200);
  assertEquals(asked.n, 1);
});

Deno.test('signed out: no header, bad token -> 401, no pass, and issuePass is never asked', async () => {
  const asked = counter();
  const d = deps({ issuePass: () => { asked.hit(); return Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT }); } });
  for (const token of [null, 'not-a-session']) {
    const res = await handleCallPass(post({ conversationId: CONV }, token), d);
    assertEquals(res.status, 401);
    const text = await res.text();
    assertFalse(text.includes('token'));
  }
  assertEquals(asked.n, 0);
  assertEquals((await handleCallPass(post({ conversationId: CONV }), d)).status, 200);
});

Deno.test('a verified JWT with no session_id (or a malformed one) -> 401, issuePass never asked', async () => {
  const asked = counter();
  const d = deps({ issuePass: () => { asked.hit(); return Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT }); } });
  const bad = [
    JWT_NO_SESSION,
    fakeJwt({ sub: ALICE, session_id: 'not-a-uuid' }),
    fakeJwt({ sub: ALICE, session_id: 42 }),
    'abc',
  ];
  for (const token of bad) {
    const res = await handleCallPass(post({ conversationId: CONV }, token), d);
    assertEquals(res.status, 401);
  }
  assertEquals(asked.n, 0);
  assertEquals((await handleCallPass(post({ conversationId: CONV }, JWT), d)).status, 200);
});

Deno.test('sessionIdFromJwt: reads session_id, null when absent or unparseable', () => {
  assertEquals(sessionIdFromJwt(JWT), SESSION);
  assertEquals(sessionIdFromJwt(JWT_NO_SESSION), null);
  assertEquals(sessionIdFromJwt('nodots'), null);
  assertEquals(sessionIdFromJwt('a.@@@.c'), null);
});

Deno.test('the pass function refuses for a chat that does not exist: same answer as any refusal', async () => {
  const refuse = () => Promise.resolve<IssuedPass>({ kind: 'refused', reason: 'refused' });
  const res = await handleCallPass(post({ conversationId: CONV }), deps({ issuePass: refuse }));
  const body = await res.json();
  const res2 = await handleCallPass(post({ conversationId: OTHER_CONV }), deps({ issuePass: refuse }));
  assertEquals(await res2.json(), body);
});

Deno.test('a profile read that errors -> 503 engine, no pass', async () => {
  // Review round 5 (spec change): a failure after the pass was recorded answers 503 `engine`, which the client does not
  // retry, instead of 500: each retry would spend another of the person's 6 passes.
  const res = await quietly(() => handleCallPass(post({ conversationId: CONV }), deps({ getDisplayName: () => Promise.reject(new Error('boom')) })));
  assertEquals(res.status, 503);
  assertFalse((await res.text()).includes('token'));
});

Deno.test('missing secret (config null) -> 503 and never a token, even for a valid caller', async () => {
  const asked = counter();
  const res = await handleCallPass(post({ conversationId: CONV }), deps({
    config: null,
    issuePass: () => { asked.hit(); return Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT }); },
  }));
  assertEquals(res.status, 503);
  assertEquals(await res.json(), { error: 'unavailable' });
  assertEquals(asked.n, 0);
  assertEquals((await handleCallPass(post({ conversationId: CONV }), deps())).status, 200);
});

Deno.test('a body that is not a chat id -> 400, issuePass not asked', async () => {
  const asked = counter();
  const d = deps({ issuePass: () => { asked.hit(); return Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT }); } });
  for (const body of [{}, { conversationId: 5 }, { conversationId: 'not-a-uuid' }, { conversationId: `${CONV}/../x` }, null]) {
    assertEquals((await handleCallPass(post(body), d)).status, 400);
  }
  const bad = new Request('https://x.test', { method: 'POST', headers: { Authorization: `Bearer ${JWT}` }, body: '{nope' });
  assertEquals((await handleCallPass(bad, d)).status, 400);
  assertEquals(asked.n, 0);
  assertEquals((await handleCallPass(post({ conversationId: CONV }), d)).status, 200);
});

Deno.test('OPTIONS answers 200 with CORS; other methods 405', async () => {
  const opt = await handleCallPass(new Request('https://x.test', { method: 'OPTIONS' }), deps());
  assertEquals(opt.status, 200);
  assertEquals(opt.headers.get('Access-Control-Allow-Origin'), 'https://claritypledge.com');
  assertEquals((await handleCallPass(new Request('https://x.test', { method: 'GET' }), deps())).status, 405);
  assertEquals((await handleCallPass(new Request('https://x.test', { method: 'PUT' }), deps())).status, 405);
});

// ---- sweep mode ----

function cronPost(secret: string | null, body: unknown, token: string | null = null): Request {
  const extra: Record<string, string> = {};
  if (secret !== null) extra['x-cron-secret'] = secret;
  return post(body, token, extra);
}

function sweepDeps(calls: { n: number }) {
  return {
    engine: {
      createRoom: () => Promise.resolve(),
      listRooms: () => Promise.resolve([]),
      deleteRoom: () => Promise.resolve(),
      listParticipants: () => Promise.resolve(null),
      removeParticipant: () => Promise.resolve(),
      stopShare: () => Promise.resolve(),
      endShare: () => Promise.resolve(),
    },
    begin: () => { calls.n++; return Promise.resolve({ lease: null, engine: false, calls: [] }); },
    running: () => Promise.resolve([]),
    sweepCalls: () => Promise.resolve({}),
    finish: () => Promise.resolve(true),
  };
}

Deno.test('sweep: wrong or empty secret -> 401 and deps.sweep never touched (control: right secret runs)', async () => {
  const calls = { n: 0 };
  const d = deps({ sweep: sweepDeps(calls) });
  for (const s of ['wrong', '', CRON + 'x', CRON.slice(0, -1)]) {
    const res = await handleCallPass(cronPost(s, { mode: 'sweep' }), d);
    assertEquals(res.status, 401);
  }
  assertEquals(calls.n, 0);
  const ok = await handleCallPass(cronPost(CRON, { mode: 'sweep' }), d);
  assertEquals(ok.status, 200);
  assertEquals(calls.n, 1);
});

Deno.test('sweep: right secret but body mode not sweep -> 400, sweep untouched', async () => {
  const calls = { n: 0 };
  const d = deps({ sweep: sweepDeps(calls) });
  for (const body of [{}, { mode: 'other' }, { conversationId: CONV }, null]) {
    assertEquals((await handleCallPass(cronPost(CRON, body), d)).status, 400);
  }
  const garbage = new Request('https://x.test', { method: 'POST', headers: { 'x-cron-secret': CRON }, body: '{nope' });
  assertEquals((await handleCallPass(garbage, d)).status, 400);
  assertEquals(calls.n, 0);
});

Deno.test('sweep: right secret and deps.sweep absent -> 503', async () => {
  const res = await handleCallPass(cronPost(CRON, { mode: 'sweep' }), deps());
  assertEquals(res.status, 503);
  assertEquals(await res.json(), { error: 'unavailable' });
});

Deno.test('sweep: right secret -> 200 and the runSweep result', async () => {
  const calls = { n: 0 };
  const res = await handleCallPass(cronPost(CRON, { mode: 'sweep' }), deps({ sweep: sweepDeps(calls) }));
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { skipped: true });
  // a full run with a lease reports its counts
  const d = deps({
    sweep: { ...sweepDeps(calls), begin: () => Promise.resolve({ lease: 'L', engine: false, calls: [{ id: CALL }] }) },
  });
  const full = await handleCallPass(cronPost(CRON, { mode: 'sweep' }), d);
  // P1711 r3 (Opus L1) changed this expectation from ok: true: this run skipped the engine (engine: false), and a run
  // that never reached the engine no longer reports or records a success.
  assertEquals(await full.json(), { ok: false, calls: 1, removed: 0, ended: 0, orphans: 0, unshared: 0 });
});

Deno.test('sweep: the room prefix passed to the sweep comes from CALL_ENV', async () => {
  const seen: string[] = [];
  const calls = { n: 0 };
  const base = sweepDeps(calls);
  const d = deps({
    config: { ...CONFIG, callEnv: 'live' },
    sweep: {
      ...base,
      begin: () => Promise.resolve({ lease: 'L', engine: true, calls: [] }),
      engine: { ...base.engine, listRooms: (p: string) => { seen.push(p); return Promise.resolve([]); } },
    },
  });
  assertEquals((await handleCallPass(cronPost(CRON, { mode: 'sweep' }), d)).status, 200);
  assertEquals(seen, ['live-call-']);
});

Deno.test('a request with x-cron-secret is never treated as a pass, even with a valid bearer', async () => {
  const asked = counter();
  const d = deps({ issuePass: () => { asked.hit(); return Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT }); } });
  // wrong secret + valid bearer + pass body
  const wrong = await handleCallPass(cronPost('wrong', { conversationId: CONV }, JWT), d);
  assertEquals(wrong.status, 401);
  // right secret + valid bearer + pass body: a sweep request without mode, not a pass
  const right = await handleCallPass(cronPost(CRON, { conversationId: CONV }, JWT), d);
  assertEquals(right.status, 400);
  assertEquals(asked.n, 0);
  assertFalse((await right.text()).includes('token'));
  // control: without the header the same call is a pass
  assertEquals((await handleCallPass(post({ conversationId: CONV }), d)).status, 200);
  assertEquals(asked.n, 1);
});

Deno.test('secretMatches: equal true; same length differing false; prefix false; empty expected false', () => {
  assertEquals(secretMatches('abcdef', 'abcdef'), true);
  assertEquals(secretMatches('abcdeg', 'abcdef'), false);
  assertEquals(secretMatches('abc', 'abcdef'), false);
  assertEquals(secretMatches('abcdefg', 'abcdef'), false);
  assertEquals(secretMatches('', ''), false);
  assertEquals(secretMatches('abc', ''), false);
  assertEquals(secretMatches(null, 'abc'), false);
});

Deno.test('the pass and the secret are never logged', async () => {
  const lines: string[] = [];
  const saved = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug };
  const grab = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); };
  console.log = grab; console.error = grab; console.warn = grab; console.info = grab; console.debug = grab;
  try {
    const { token } = await success();
    await handleCallPass(post({ conversationId: CONV }), deps({ issuePass: () => Promise.reject(new Error(`secret ${SECRET}`)) }));
    const all = lines.join('\n');
    assertFalse(all.includes(token));
    assertFalse(all.includes(SECRET));
    assertFalse(all.includes(CRON));
    const before = lines.length;
    const boom = Object.assign(new Error(`secret-bearing ${SECRET}`), { name: 'ProfileReadError' });
    const res = await handleCallPass(post({ conversationId: CONV }), deps({ getDisplayName: () => Promise.reject(boom) }));
    assertEquals(res.status, 503); // review round 5: an engine-step failure answers 503 `engine`
    const added = lines.slice(before).join('\n');
    assert(added.includes('[call-pass] engine step failed: ProfileReadError'));
    assertFalse(added.includes(SECRET));
  } finally {
    Object.assign(console, saved);
  }
});

Deno.test('P1711 r3: ensureRoom throws -> the pass is reported with its id and the caller, then 503 engine', async () => {
  // Review round 5 (spec change): a failure after the pass was recorded answers 503 `engine`, which the client does not
  // retry, instead of 500: each retry would spend another of the person's 6 passes.
  const refunds: Array<[number, string]> = [];
  const res = await quietly(() => handleCallPass(
    post({ conversationId: CONV }),
    deps({
      ensureRoom: () => Promise.reject(new Error('engine down')),
      refundPass: (id, uid) => { refunds.push([id, uid]); return Promise.resolve(); },
    }),
  ));
  assertEquals(res.status, 503);
  assertEquals(refunds, [[7, ALICE]]);
});

Deno.test('P1711 r3: a refund that also fails still answers 503 engine with no detail (control: no refund on success)', async () => {
  // Review round 5 (spec change): a failure after the pass was recorded answers 503 `engine`, which the client does not
  // retry, instead of 500: each retry would spend another of the person's 6 passes.

  const refunds: number[] = [];
  await success({ refundPass: (id) => { refunds.push(id); return Promise.resolve(); } });
  assertEquals(refunds, []);
  const res = await quietly(() =>
    handleCallPass(
      post({ conversationId: CONV }),
      deps({
        ensureRoom: () => Promise.reject(new Error('engine down')),
        refundPass: () => Promise.reject(new Error('db down')),
      }),
    )
  );
  assertEquals(res.status, 503);
  assertEquals(await res.json(), { error: 'engine' });
});

async function quietly<T>(f: () => Promise<T>): Promise<T> {
  const orig = console.error;
  console.error = () => {};
  try {
    return await f();
  } finally {
    console.error = orig;
  }
}

Deno.test('P1711 r4: getDisplayName throws after the room was made -> the pass is still reported, then 503 engine', async () => {
  // Review round 5 (spec change): a failure after the pass was recorded answers 503 `engine`, which the client does not
  // retry, instead of 500: each retry would spend another of the person's 6 passes.

  // Gemini F-02 / GLM 1 (round 3): the refund covered only the room step; a later failure stranded the pass.
  const refunds: Array<[number, string]> = [];
  const res = await quietly(() =>
    handleCallPass(
      post({ conversationId: CONV }),
      deps({
        getDisplayName: () => Promise.reject(new Error('db down')),
        refundPass: (id, uid) => { refunds.push([id, uid]); return Promise.resolve(); },
      }),
    )
  );
  assertEquals(res.status, 503);
  assertEquals(refunds, [[7, ALICE]]);
});

// P1780: the pass carries screen_share only when the database allows it; never its sound; a failed check withholds it.
Deno.test('P1780: share allowed -> screen_share in the pass and share:true; never screen_share_audio', async () => {
  const asked: Array<[string, string]> = [];
  const out = await success({ shareAllowed: (c, u) => { asked.push([c, u]); return Promise.resolve(true); } }) as unknown as { token: string; share: boolean };
  assertEquals(asked, [[CALL, ALICE]]);
  assertEquals(out.share, true);
  const v = decode(out.token.split('.')[1]).video;
  assertEquals(v.canPublishSources, ['microphone', 'camera', 'screen_share']);
  assertFalse(v.canPublishSources.includes('screen_share_audio'));
});

Deno.test('P1780: share refused, check failing, or no check -> no screen_share, share:false, the call still joins', async () => {
  for (const over of [
    { shareAllowed: () => Promise.resolve(false) },
    { shareAllowed: () => Promise.reject(new Error('db down')) },
    {},
  ] as Partial<HandlerDeps>[]) {
    const out = await success(over) as unknown as { token: string; share: boolean };
    assertEquals(out.share, false);
    assertEquals(decode(out.token.split('.')[1]).video.canPublishSources, ['microphone', 'camera']);
  }
});

Deno.test('P1822: a grace caps the token exp below the call end and is forwarded; no grace leaves exp alone', async () => {
  const grace = NOW + 120;
  const res = await handleCallPass(post({ conversationId: CONV }), deps({
    issuePass: () => Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT, graceUntil: grace }),
  }));
  assertEquals(res.status, 200);
  const out = await res.json() as { token: string; graceUntil?: number };
  assertEquals(out.graceUntil, grace);
  assertEquals(decode(out.token.split('.')[1]).exp, grace);
  // control: no grace -> the 5-minute pass, no graceUntil in the answer
  const plain = await success() as { token: string; graceUntil?: number };
  assertEquals(decode(plain.token.split('.')[1]).exp, NOW + 300);
  assertEquals(plain.graceUntil, undefined);
  // a grace beyond the call end never extends it
  const late = await handleCallPass(post({ conversationId: CONV }), deps({
    issuePass: () => Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: NOW + 60, graceUntil: NOW + 500 }),
  }));
  assertEquals(decode((await late.json()).token.split('.')[1]).exp, NOW + 60);
});

Deno.test('P1892: the host\'s minutes left are forwarded, 0 included; absent when the database sends none', async () => {
  for (const left of [0, 30]) {
    const res = await handleCallPass(post({ conversationId: CONV }), deps({
      issuePass: () => Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT, hostMinutesLeft: left }),
    }));
    assertEquals((await res.json() as { hostMinutesLeft?: number }).hostMinutesLeft, left);
  }
  assertEquals('hostMinutesLeft' in (await success() as unknown as Record<string, unknown>), false);
});

Deno.test('P1892: CC031 is the host out of hours, told apart from the caller\'s own (CC006)', () => {
  assertEquals(refusalFromError({ code: 'CC031' }), 'host_hours_used');
  assertEquals(refusalFromError({ code: 'CC006' }), 'share_used');
});

// ── P1865: host call controls ────────────────────────────────────────────────
import type { HostAction, HostActResult } from './handler.ts';
import type { EngineParticipant } from './engine.ts';

const TARGET = '22222222-2222-4222-8222-222222222222';
const THIRD = '33333333-3333-4333-8333-333333333333';
const ROOM = `test-call-${CALL}`;

function person(identity: string, mics: string[]): EngineParticipant {
  return { sid: `PA_${identity.slice(0, 2)}`, identity, joinedAt: 1, camera: false, session: null, screen: null, mics };
}

function hostWorld(opts: {
  result?: HostActResult;
  people?: EngineParticipant[] | null;
  listThrows?: boolean;
  muteFails?: string[];
  removeFails?: boolean;
  hostActThrows?: boolean;
  byRoom?: (room: string, look: number) => EngineParticipant[] | null; // P1908
  gate?: boolean; // muteTrack waits on a deferred, so in-flight can be measured
} = {}) {
  const log: string[] = [];
  const muted: Array<{ room: string; identity: string; track: string }> = [];
  const asked: Array<{ userId: string; callId: string; action: HostAction; target: string | null }> = [];
  let issued = 0, inFlight = 0, maxInFlight = 0;
  const waiters: Array<() => void> = [];
  const over: Partial<HandlerDeps> = {
    issuePass: () => { issued++; return Promise.resolve({ kind: 'ok', passId: 1, callId: CALL, endsAt: ENDS_AT }); },
    hostAct: (userId, callId, action, target) => {
      log.push('hostAct');
      asked.push({ userId, callId, action, target });
      if (opts.hostActThrows) return Promise.reject(named('HostActError'));
      return Promise.resolve(opts.result ?? { kind: 'ok' });
    },
    hostEngine: {
      listParticipants: (room) => {
        log.push(`list ${room}`);
        if (opts.listThrows) return Promise.reject(named('ListError'));
        if (opts.byRoom) return Promise.resolve(opts.byRoom(room, log.filter((l) => l === `list ${room}`).length));
        return Promise.resolve(opts.people === undefined ? [] : opts.people);
      },
      removeParticipant: (room, identity) => {
        log.push(`remove ${room} ${identity}`);
        return opts.removeFails ? Promise.reject(new Error('engine down')) : Promise.resolve();
      },
      muteTrack: async (room, identity, track) => {
        log.push('mute');
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        if (opts.gate) await new Promise<void>((r) => waiters.push(r));
        inFlight--;
        if (opts.muteFails?.includes(track)) throw new Error('mute failed');
        muted.push({ room, identity, track });
      },
    },
  };
  return { over, log, muted, asked, waiters, get issued() { return issued; }, get maxInFlight() { return maxInFlight; } };
}

const act = (body: unknown, w: ReturnType<typeof hostWorld>, token: string | null = JWT) =>
  handleCallPass(post(body, token), deps(w.over));

for (const action of ['mute', 'remove', 'let_in'] as const) {
  Deno.test(`P1865 ${action}: refused 403 not_host when the database refuses, engine never called; the host passes`, async () => {
    const refused = hostWorld({ result: { kind: 'refused' }, people: [person(TARGET, ['TR_1'])] });
    const res = await act({ action, callId: CALL, target: TARGET }, refused);
    assertEquals(res.status, 403);
    assertEquals(await res.json(), { error: 'refused', reason: 'not_host' });
    assertEquals(refused.log, ['hostAct']);
    assertEquals(refused.issued, 0);
    // control
    const ok = hostWorld({ people: [person(TARGET, ['TR_1'])] });
    assertEquals((await act({ action, callId: CALL, target: TARGET }, ok)).status, 200);
    assertEquals(ok.issued, 0);
    assertEquals(ok.asked, [{ userId: ALICE, callId: CALL, action, target: TARGET }]);
  });
}

Deno.test('P1865 mute_all: refused 403 not_host, engine never called; the host passes (control)', async () => {
  const refused = hostWorld({ result: { kind: 'refused' }, people: [person(TARGET, ['TR_1'])] });
  const res = await act({ action: 'mute_all', callId: CALL }, refused);
  assertEquals(res.status, 403);
  assertEquals(refused.log, ['hostAct']);
  assertEquals(refused.issued, 0);
  const ok = hostWorld({ people: [person(TARGET, ['TR_1'])] });
  assertEquals((await act({ action: 'mute_all', callId: CALL }, ok)).status, 200);
  assertEquals(ok.asked[0].target, null);
});

Deno.test('P1865: the person acting is the verified user, never a body field', async () => {
  const w = hostWorld();
  await act({ action: 'mute', callId: CALL, target: TARGET, userId: THIRD, uid: THIRD }, w);
  assertEquals(w.asked[0].userId, ALICE);
  assertEquals((await act({ action: 'mute', callId: CALL, target: TARGET }, hostWorld(), null)).status, 401);
  assertEquals((await act({ action: 'mute', callId: CALL, target: TARGET }, hostWorld(), JWT_NO_SESSION)).status, 401);
});

Deno.test('P1865: malformed bodies are 400 with no database or engine call; a good body passes (control)', async () => {
  const bad: unknown[] = [
    { action: 'mute', callId: CALL },
    { action: 'remove', callId: CALL },
    { action: 'let_in', callId: CALL, target: null },
    { action: 'mute_all', callId: CALL, target: TARGET },
    { action: 'mute', callId: 'nope', target: TARGET },
    { action: 'mute', callId: CALL, target: 'nope' },
    { action: 'mute', target: TARGET },
    { action: 'unmute', callId: CALL, target: TARGET },
    { action: 'mute', callId: CALL, target: TARGET, conversationId: CONV },
    { action: 'mute_all', callId: CALL, conversationId: CONV },
    { action: null, callId: CALL, target: TARGET },
    { action: 5, callId: CALL, target: TARGET },
  ];
  for (const body of bad) {
    const w = hostWorld();
    const res = await act(body, w);
    assertEquals(res.status, 400, JSON.stringify(body));
    assertEquals(w.log, []);
    assertEquals(w.issued, 0);
  }
  assertEquals((await act({ action: 'mute_all', callId: CALL, target: null }, hostWorld())).status, 200);
  assertEquals((await act({ action: 'mute', callId: CALL, target: TARGET }, hostWorld())).status, 200);
});

Deno.test('P1865: the database saying 22023 is 400; any other database failure is 500 with no engine call', async () => {
  const malformed = hostWorld({ result: { kind: 'malformed' } });
  assertEquals((await act({ action: 'mute', callId: CALL, target: TARGET }, malformed)).status, 400);
  assertEquals(malformed.log, ['hostAct']);
  const down = hostWorld({ hostActThrows: true });
  const res = await act({ action: 'remove', callId: CALL, target: TARGET }, down);
  assertEquals(res.status, 500);
  assertEquals(down.log, ['hostAct']);
});

Deno.test('P1865 remove: the database call comes BEFORE the engine removal, in the call room; guest flag passes through', async () => {
  const w = hostWorld({ result: { kind: 'ok', guest: true } });
  const res = await act({ action: 'remove', callId: CALL, target: TARGET }, w);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { ok: true, guest: true });
  assertEquals(w.log, ['hostAct', `remove ${ROOM} ${TARGET}`]);
  const member = hostWorld({ result: { kind: 'ok', guest: false } });
  assertEquals(await (await act({ action: 'remove', callId: CALL, target: TARGET }, member)).json(), { ok: true, guest: false });
});

Deno.test('P1865 remove: an engine failure after the database said ok still answers 200', async () => {
  const w = hostWorld({ removeFails: true });
  const res = await act({ action: 'remove', callId: CALL, target: TARGET }, w);
  assertEquals(res.status, 200);
  assertEquals(w.log, ['hostAct', `remove ${ROOM} ${TARGET}`]);
});

Deno.test('P1865 let_in: database only, no engine step', async () => {
  const w = hostWorld();
  assertEquals((await act({ action: 'let_in', callId: CALL, target: TARGET }, w)).status, 200);
  assertEquals(w.log, ['hostAct']);
});

Deno.test('P1865 mute: only the target\'s unmuted mics are muted; none, or not in the room, is 200 and mutes nothing', async () => {
  const w = hostWorld({ people: [person(TARGET, ['TR_1', 'TR_2']), person(THIRD, ['TR_3']), person(ALICE, ['TR_4'])] });
  const res = await act({ action: 'mute', callId: CALL, target: TARGET }, w);
  assertEquals(res.status, 200);
  assertEquals(w.muted, [{ room: ROOM, identity: TARGET, track: 'TR_1' }, { room: ROOM, identity: TARGET, track: 'TR_2' }]);
  assertEquals(w.log.filter((l) => l.startsWith('list')).length, 1);
  const noMic = hostWorld({ people: [person(TARGET, []), person(THIRD, ['TR_3'])] });
  assertEquals((await act({ action: 'mute', callId: CALL, target: TARGET }, noMic)).status, 200);
  assertEquals(noMic.muted, []);
  const gone = hostWorld({ people: [person(THIRD, ['TR_3'])] });
  assertEquals((await act({ action: 'mute', callId: CALL, target: TARGET }, gone)).status, 200);
  assertEquals(gone.muted, []);
  const noRoom = hostWorld({ people: null });
  assertEquals((await act({ action: 'mute', callId: CALL, target: TARGET }, noRoom)).status, 200);
  assertEquals(noRoom.muted, []);
});

Deno.test('P1865 mute: a failing engine mute is 500', async () => {
  const w = hostWorld({ people: [person(TARGET, ['TR_1'])], muteFails: ['TR_1'] });
  assertEquals((await act({ action: 'mute', callId: CALL, target: TARGET }, w)).status, 500);
});

Deno.test('P1865 mute_all: everyone else\'s unmuted mics, never the host\'s own', async () => {
  const w = hostWorld({ people: [person(ALICE, ['TR_host']), person(TARGET, ['TR_1']), person(THIRD, ['TR_3', 'TR_4'])] });
  const res = await act({ action: 'mute_all', callId: CALL }, w);
  assertEquals(res.status, 200);
  assertEquals(w.muted.map((m) => m.track).sort(), ['TR_1', 'TR_3', 'TR_4']);
  assert(!w.muted.some((m) => m.identity === ALICE));
});

Deno.test('P1865 mute_all: never more than 8 in flight; all 20 are muted', async () => {
  const people = Array.from({ length: 20 }, (_, i) => person(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, [`TR_${i}`]));
  const w = hostWorld({ people, gate: true });
  const pending = act({ action: 'mute_all', callId: CALL }, w);
  for (let spins = 0; spins < 200 && w.muted.length < 20; spins++) {
    await new Promise((r) => setTimeout(r, 0));
    while (w.waiters.length) w.waiters.shift()!();
  }
  const res = await pending;
  assertEquals(res.status, 200);
  assertEquals(w.muted.length, 20);
  assertEquals(w.maxInFlight, 8);
});

Deno.test('P1865 mute_all: one failure is 502 partial and the others are still muted', async () => {
  const w = hostWorld({ people: [person(TARGET, ['TR_1']), person(THIRD, ['TR_3'])], muteFails: ['TR_1'] });
  const res = await act({ action: 'mute_all', callId: CALL }, w);
  assertEquals(res.status, 502);
  assertEquals(await res.json(), { error: 'partial' });
  assertEquals(w.muted.map((m) => m.track), ['TR_3']);
});

Deno.test('P1865 mute_all: many failed track mutes log ONE line per press (spec cost budget)', async () => {
  const people = Array.from({ length: 12 }, (_, i) => person(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, [`TR_${i}`]));
  const w = hostWorld({ people, muteFails: people.map((_, i) => `TR_${i}`) });
  const lines: unknown[][] = [];
  const saved = console.error;
  console.error = (...args: unknown[]) => { lines.push(args); };
  try {
    assertEquals((await act({ action: 'mute_all', callId: CALL }, w)).status, 502);
  } finally {
    console.error = saved;
  }
  assertEquals(lines.length, 1);
  assert(String(lines[0].join(' ')).includes('12 of 12'));
});

Deno.test('P1865 mute and mute_all: the engine failing to list the room is 500 with one log line, no mute sent', async () => {
  for (const body of [{ action: 'mute', callId: CALL, target: TARGET }, { action: 'mute_all', callId: CALL }]) {
    const w = hostWorld({ listThrows: true });
    const lines: unknown[][] = [];
    const saved = console.error;
    console.error = (...args: unknown[]) => { lines.push(args); };
    try {
      const res = await act(body, w);
      assertEquals(res.status, 500);
      assertEquals(await res.json(), { error: 'failed' });
    } finally {
      console.error = saved;
    }
    assertEquals(lines.length, 1);
    assertEquals(w.muted, []);
  }
});

Deno.test('P1865: host actions answer 503 when config is missing (control: pass path unchanged)', async () => {
  const res = await handleCallPass(post({ action: 'mute_all', callId: CALL }), deps({ ...hostWorld().over, config: null }));
  assertEquals(res.status, 503);
});

Deno.test('P1865 refusalFromError: 42501 with hint p1865_removed is removed; plain 42501 stays refused', () => {
  assertEquals(refusalFromError({ code: '42501', hint: 'p1865_removed' }), 'removed');
  assertEquals(refusalFromError({ code: '42501' }), 'refused');
  assertEquals(refusalFromError({ code: '42501', hint: 'something_else' }), 'refused');
  assertEquals(refusalFromError({ code: '42501', hint: null }), 'refused');
  assertEquals(refusalFromError({ code: 'CC004', hint: 'p1865_removed' }), 'call_full');
});

// --- P1908: breakout rooms -------------------------------------------------
const BR1 = 'e1111111-1111-4111-8111-111111111111';
const BR2 = 'e2222222-2222-4222-8222-222222222222';

Deno.test('P1908: a pass for a breakout room: the database is asked for that room, and the token is for its engine room only', async () => {
  const asked: Array<string | null> = [];
  const ensured: string[] = [];
  const over: Partial<HandlerDeps> = {
    issuePass: (_u, _c, _s, room) => {
      asked.push(room);
      return Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT, breakout: { room, muted: true, until: null, session: BR2, seat: 4 } });
    },
    ensureRoom: (r) => { ensured.push(r); return Promise.resolve(); },
  };
  const out = await success(over, { conversationId: CONV, room: BR1.toUpperCase() }) as unknown as { token: string; callId: string; breakout: unknown };
  assertEquals(decode(out.token.split('.')[1]).video.room, `test-call-${BR1}`);
  assertEquals([out.callId, out.breakout], [CALL, { room: BR1, muted: true, until: null, session: BR2, seat: 4 }]);
  const main = await success(over); // control: no room asked for is the main call
  assertEquals(decode(main.token.split('.')[1]).video.room, `test-call-${CALL}`);
  assertEquals(asked, [BR1, null]);
  assertEquals(ensured, [`test-call-${BR1}`, `test-call-${CALL}`]);
});

Deno.test('P1908: only `missed: true` with a room named says the page fell back from a room', async () => {
  const seen: Array<[string | null, boolean]> = [];
  const over: Partial<HandlerDeps> = {
    issuePass: (_u, _c, _s, room, missed) => { seen.push([room, missed]); return Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT }); },
  };
  for (const body of [{ room: CALL, missed: true }, { room: CALL }, { room: CALL, missed: 'true' }, { missed: true }]) await success(over, { conversationId: CONV, ...body });
  assertEquals(seen, [[CALL, true], [CALL, false], [CALL, false], [null, false]]);
});

Deno.test('P1908: a room that is not an id is 400 and no pass is asked for', async () => {
  const issue = counter();
  for (const room of ['live-call-' + BR1, '', 7, {}, `${BR1}/x`]) {
    const res = await handleCallPass(post({ conversationId: CONV, room }), deps({
      issuePass: () => { issue.hit(); return Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT }); },
    }));
    assertEquals(res.status, 400);
  }
  assertEquals(issue.n, 0);
});

Deno.test('P1908: a room pass never outlives the closing time set when it was made; a main pass is not cut by it', async () => {
  const exp = async (room: string | null, until: number | null) => {
    const out = await success({ issuePass: () => Promise.resolve({ kind: 'ok', passId: 7, callId: CALL, endsAt: ENDS_AT, breakout: { room, muted: false, until, session: BR2, seat: 1 } }) },
      { conversationId: CONV, ...(room ? { room } : {}) });
    return decode(out.token.split('.')[1]).exp;
  };
  assertEquals(await exp(BR1, NOW + 20), NOW + 20);
  assertEquals(await exp(BR1, null), NOW + 300);
  assertEquals(await exp(null, NOW + 20), NOW + 300);
});

const inRooms = (people: Record<string, EngineParticipant[]>) => (room: string) => people[room] ?? null;
const OPEN: HostActResult = { kind: 'ok', rooms: [BR1, BR2] };

Deno.test('P1908 mute: reaches a person in a breakout room, there only', async () => {
  const w = hostWorld({ result: OPEN, byRoom: inRooms({ [ROOM]: [person(ALICE, ['a'])], [`test-call-${BR2}`]: [person(TARGET, ['t']), person(THIRD, ['x'])] }) });
  assertEquals((await act({ action: 'mute', callId: CALL, target: TARGET }, w)).status, 200);
  assertEquals(w.muted, [{ room: `test-call-${BR2}`, identity: TARGET, track: 't' }]);
  assertEquals(w.log.filter((l) => l.startsWith('list')).length, 3); // found at once: not listed again
});

Deno.test('P1908 mute all: every room, never the host; someone who was between rooms is muted when they arrive, and nobody twice', async () => {
  const w = hostWorld({
    result: OPEN,
    byRoom: (room, look) => {
      if (room === ROOM) return [person(ALICE, ['a'])];
      if (room === `test-call-${BR1}`) return [person(TARGET, [`t${look}`])]; // turns the microphone back on after each look
      return look > 1 ? [person(THIRD, ['x'])] : null;
    },
  });
  assertEquals((await act({ action: 'mute_all', callId: CALL }, w)).status, 200);
  assertEquals(w.muted.map((m) => m.track), ['t1', 'x']);
});

Deno.test('P1908 remove: from every room of the call; one room failing still tries the others and answers 200', async () => {
  const w = hostWorld({ result: OPEN, removeFails: true });
  assertEquals((await quietly(() => act({ action: 'remove', callId: CALL, target: TARGET }, w))).status, 200);
  assertEquals(w.log, ['hostAct', `remove ${ROOM} ${TARGET}`, `remove test-call-${BR1} ${TARGET}`, `remove test-call-${BR2} ${TARGET}`]);
});
