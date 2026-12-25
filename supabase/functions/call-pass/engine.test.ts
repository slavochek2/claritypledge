// Deno test: deno test --config supabase/functions/deno.json -A supabase/functions/call-pass/
// P1711: the engine's room API, with an injected fake fetch that records each request.
import { assert, assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { ENGINE_REQUEST_MS, EngineError, httpBase, makeEngine, parseParticipant } from './engine.ts';

const NOW = 1_800_000_000;
const CFG = { apiKey: 'APIkeyForTests', apiSecret: 'engine-secret-for-tests', url: 'wss://example.livekit.test/' };

const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const decode = (part: string) => JSON.parse(new TextDecoder().decode(b64(part)));

interface Recorded {
  url: string;
  method?: string;
  headers: Record<string, string>;
  body: unknown;
  claims: { iss: string; sub: string; nbf: number; exp: number; video: Record<string, unknown> };
}

function setup(reply: { status?: number; body?: unknown } | ((r: Recorded) => { status?: number; body?: unknown }) = {}) {
  const calls: Recorded[] = [];
  const fetchFn = ((url: string | URL | Request, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    const bearer = headers.Authorization.replace('Bearer ', '');
    const rec: Recorded = {
      url: String(url),
      method: init?.method,
      headers,
      body: JSON.parse(String(init?.body)),
      claims: decode(bearer.split('.')[1]),
    };
    calls.push(rec);
    const r = typeof reply === 'function' ? reply(rec) : reply;
    const status = r.status ?? 200;
    return Promise.resolve(new Response(r.body === undefined ? '{}' : JSON.stringify(r.body), { status }));
  }) as typeof fetch;
  return { calls, engine: makeEngine(CFG, () => NOW, fetchFn) };
}

const BASE = 'https://example.livekit.test/twirp/livekit.RoomService';

Deno.test('httpBase: wss->https, ws->http, trailing slash stripped, https untouched', () => {
  assertEquals(httpBase('wss://a.test'), 'https://a.test');
  assertEquals(httpBase('ws://a.test:7880'), 'http://a.test:7880');
  assertEquals(httpBase('wss://a.test/'), 'https://a.test');
  assertEquals(httpBase('wss://a.test///'), 'https://a.test');
  assertEquals(httpBase('https://a.test/'), 'https://a.test');
});

Deno.test('createRoom: POST with admin token {roomCreate:true}, body fields, exp = nbf + 60', async () => {
  const { calls, engine } = setup();
  await engine.createRoom('test-call-x', 2, 30);
  assertEquals(calls.length, 1);
  const c = calls[0];
  assertEquals(c.url, `${BASE}/CreateRoom`);
  assertEquals(c.method, 'POST');
  assertEquals(c.headers['Content-Type'], 'application/json');
  assert(c.headers.Authorization.startsWith('Bearer '));
  assertEquals(c.claims.video, { roomCreate: true });
  assertEquals(c.claims.iss, CFG.apiKey);
  assertEquals(c.claims.nbf, NOW);
  assertEquals(c.claims.exp, c.claims.nbf + 60);
  assertEquals(c.body, { name: 'test-call-x', max_participants: 2, empty_timeout: 30, departure_timeout: 20 });
});

Deno.test('listRooms: grants {roomList:true}; filters by prefix', async () => {
  const { calls, engine } = setup({ body: { rooms: [{ name: 'test-call-a' }, { name: 'live-call-b' }, { name: 'test-call-c' }, { name: 5 }, {}] } });
  const rooms = await engine.listRooms('test-call-');
  assertEquals(rooms, ['test-call-a', 'test-call-c']);
  assertEquals(calls[0].url, `${BASE}/ListRooms`);
  assertEquals(calls[0].claims.video, { roomList: true });
  assertEquals(calls[0].body, {});
});

Deno.test('listRooms: no rooms array -> empty', async () => {
  const { engine } = setup({ body: {} });
  assertEquals(await engine.listRooms('test-call-'), []);
});

Deno.test('deleteRoom: grants {roomCreate:true}, body {room}', async () => {
  const { calls, engine } = setup();
  await engine.deleteRoom('test-call-a');
  assertEquals(calls[0].url, `${BASE}/DeleteRoom`);
  assertEquals(calls[0].claims.video, { roomCreate: true });
  assertEquals(calls[0].body, { room: 'test-call-a' });
});

Deno.test('listParticipants: grants {roomAdmin:true, room}; parses and drops disconnected', async () => {
  const { calls, engine } = setup({
    body: {
      participants: [
        { sid: 'PA_1', identity: 'u1', state: 'ACTIVE' },
        { sid: 'PA_2', identity: 'u2', state: 'DISCONNECTED' },
        { identity: 'nosid' },
      ],
    },
  });
  const list = await engine.listParticipants('test-call-a');
  assertEquals(calls[0].url, `${BASE}/ListParticipants`);
  assertEquals(calls[0].claims.video, { roomAdmin: true, room: 'test-call-a' });
  assertEquals(calls[0].body, { room: 'test-call-a' });
  assertEquals(list?.map((p) => p.sid), ['PA_1']);
});

Deno.test('listParticipants: null on 404 (control: 200 gives a list); throws on 500', async () => {
  assertEquals(await setup({ body: { participants: [] } }).engine.listParticipants('r'), []);
  assertEquals(await setup({ status: 404, body: { code: 'not_found', msg: 'no room' } }).engine.listParticipants('r'), null);
  assertEquals(await setup({ status: 404, body: {} }).engine.listParticipants('r'), null);
  await assertRejects(() => setup({ status: 500, body: { code: 'internal' } }).engine.listParticipants('r'), EngineError);
});

Deno.test('removeParticipant: grants {roomAdmin:true, room}, body {room, identity}', async () => {
  const { calls, engine } = setup();
  await engine.removeParticipant('test-call-a', 'u1');
  assertEquals(calls[0].url, `${BASE}/RemoveParticipant`);
  assertEquals(calls[0].claims.video, { roomAdmin: true, room: 'test-call-a' });
  assertEquals(calls[0].body, { room: 'test-call-a', identity: 'u1' });
});

Deno.test('deleteRoom and removeParticipant swallow 404 / not_found but throw EngineError on 500', async () => {
  for (const reply of [{ status: 404, body: { code: 'not_found' } }, { status: 404, body: 'x' }, { status: 400, body: { code: 'not_found' } }]) {
    await setup(reply).engine.deleteRoom('r');
    await setup(reply).engine.removeParticipant('r', 'u');
  }
  const err = await assertRejects(() => setup({ status: 500, body: { code: 'internal' } }).engine.deleteRoom('r'), EngineError);
  assertEquals((err as EngineError).status, 500);
  assertEquals((err as EngineError).code, 'internal');
  await assertRejects(() => setup({ status: 500 }).engine.removeParticipant('r', 'u'), EngineError);
  await assertRejects(() => setup({ status: 500 }).engine.createRoom('r', 2, 30), EngineError);
  await assertRejects(() => setup({ status: 500 }).engine.listRooms('p'), EngineError);
});

Deno.test('an unparseable error body still throws EngineError with code unknown', async () => {
  const fetchFn = (() => Promise.resolve(new Response('<html>bad gateway</html>', { status: 502 }))) as typeof fetch;
  const engine = makeEngine(CFG, () => NOW, fetchFn);
  const err = await assertRejects(() => engine.deleteRoom('r'), EngineError);
  assertEquals((err as EngineError).code, 'unknown');
  assertEquals((err as EngineError).status, 502);
});

Deno.test('parseParticipant: joined_at snake, camel, string number', () => {
  assertEquals(parseParticipant({ sid: 's', identity: 'i', joined_at: 1700 })?.joinedAt, 1700);
  assertEquals(parseParticipant({ sid: 's', identity: 'i', joinedAt: 1800 })?.joinedAt, 1800);
  assertEquals(parseParticipant({ sid: 's', identity: 'i', joined_at: '1700000000' })?.joinedAt, 1_700_000_000);
  assertEquals(parseParticipant({ sid: 's', identity: 'i' })?.joinedAt, null);
  assertEquals(parseParticipant({ sid: 's', identity: 'i', joined_at: 'junk' })?.joinedAt, null);
  assertEquals(parseParticipant({ sid: 's', identity: 'i', joined_at: 0 })?.joinedAt, null);
});

Deno.test('parseParticipant: camera only for a CAMERA (or 1) source that is not muted', () => {
  const cam = (tracks: unknown) => parseParticipant({ sid: 's', identity: 'i', tracks })?.camera;
  assertEquals(cam([{ source: 'CAMERA' }]), true);
  assertEquals(cam([{ source: 1 }]), true);
  assertEquals(cam([{ source: 'CAMERA', muted: true }]), false);
  assertEquals(cam([{ source: 1, muted: true }]), false);
  assertEquals(cam([{ source: 'MICROPHONE' }]), false);
  assertEquals(cam([{ source: 2 }]), false);
  assertEquals(cam([{ source: 'MICROPHONE' }, { source: 'CAMERA', muted: false }]), true);
  assertEquals(cam([]), false);
  assertEquals(cam(undefined), false);
});

Deno.test('parseParticipant: DISCONNECTED (or 3) dropped; ACTIVE and 2 kept', () => {
  assertEquals(parseParticipant({ sid: 's', identity: 'i', state: 'DISCONNECTED' }), null);
  assertEquals(parseParticipant({ sid: 's', identity: 'i', state: 3 }), null);
  assertEquals(parseParticipant({ sid: 's', identity: 'i', state: 'ACTIVE' })?.sid, 's');
  assertEquals(parseParticipant({ sid: 's', identity: 'i', state: 2 })?.sid, 's');
});

Deno.test('parseParticipant: missing sid or identity dropped; junk input dropped', () => {
  assertEquals(parseParticipant({ identity: 'i' }), null);
  assertEquals(parseParticipant({ sid: '', identity: 'i' }), null);
  assertEquals(parseParticipant({ sid: 's' }), null);
  assertEquals(parseParticipant(null), null);
  assertEquals(parseParticipant(undefined), null);
});

Deno.test('parseParticipant: session attribute read; empty or non-string -> null', () => {
  const s = (attributes: unknown) => parseParticipant({ sid: 's', identity: 'i', attributes })?.session;
  assertEquals(s({ session: 'abc' }), 'abc');
  assertEquals(s({ session: '' }), null);
  assertEquals(s({ session: 5 }), null);
  assertEquals(s({}), null);
  assertEquals(s(undefined), null);
});

// Review round 26 (Opus 1): the sweep's lease bound (ORPHAN_LAST_MS + ENGINE_REQUEST_MS) holds only if every engine
// request really carries a timeout of ENGINE_REQUEST_MS; this fails if the signal is dropped or given another value.
Deno.test('every engine request carries a timeout signal of ENGINE_REQUEST_MS', async () => {
  const asked: number[] = [];
  const real = AbortSignal.timeout;
  AbortSignal.timeout = (ms: number) => {
    asked.push(ms);
    return real.call(AbortSignal, ms);
  };
  try {
    const signals: (AbortSignal | null | undefined)[] = [];
    const fetchFn = ((_url: string | URL | Request, init?: RequestInit) => {
      signals.push(init?.signal);
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as typeof fetch;
    const engine = makeEngine(CFG, () => NOW, fetchFn);
    // Review round 27 (Gemini 1): all five requests, so the title's "every" holds if one moves off the shared helper.
    await engine.createRoom('test-room', 8, 60);
    await engine.listRooms('test-');
    await engine.listParticipants('test-room');
    await engine.removeParticipant('test-room', 'u1');
    await engine.deleteRoom('test-room');
    assertEquals(asked, Array(5).fill(ENGINE_REQUEST_MS));
    assertEquals(signals.length, 5);
    assert(signals.every((x) => x instanceof AbortSignal));
  } finally {
    AbortSignal.timeout = real;
  }
});

// P1780
Deno.test('P1780 stopShare: UpdateParticipant with sources microphone+camera only, other rights restated', async () => {
  const { calls, engine } = setup();
  await engine.stopShare('test-call-a', 'u1');
  assertEquals(calls[0].url, `${BASE}/UpdateParticipant`);
  assertEquals(calls[0].claims.video, { roomAdmin: true, room: 'test-call-a' });
  assertEquals(calls[0].body, {
    room: 'test-call-a',
    identity: 'u1',
    permission: { can_subscribe: true, can_publish: true, can_publish_data: false, can_publish_sources: ['MICROPHONE', 'CAMERA'], can_update_metadata: false },
  });
  await setup({ status: 404, body: { code: 'not_found' } }).engine.stopShare('r', 'u');
  await assertRejects(() => setup({ status: 500 }).engine.stopShare('r', 'u'), EngineError);
});

Deno.test('P1780 endShare: MutePublishedTrack on that track only', async () => {
  const { calls, engine } = setup();
  await engine.endShare('test-call-a', 'u1', 'TR_1');
  assertEquals(calls[0].url, `${BASE}/MutePublishedTrack`);
  assertEquals(calls[0].claims.video, { roomAdmin: true, room: 'test-call-a' });
  assertEquals(calls[0].body, { room: 'test-call-a', identity: 'u1', track_sid: 'TR_1', muted: true });
  await setup({ status: 404, body: { code: 'not_found' } }).engine.endShare('r', 'u', 't');
  await assertRejects(() => setup({ status: 500 }).engine.endShare('r', 'u', 't'), EngineError);
});

Deno.test('P1780 parseParticipant: screen share read by name or number, muted and missing sid ignored, size kept', () => {
  const t = (track: Record<string, unknown>) => parseParticipant({ sid: 's', identity: 'i', tracks: [track] })?.screen;
  assertEquals(t({ sid: 'TR_1', source: 'SCREEN_SHARE', width: 1280, height: 720 }), { track: 'TR_1', width: 1280, height: 720, count: 1, tracks: ['TR_1'] });
  assertEquals(t({ sid: 'TR_1', source: 3 }), { track: 'TR_1', width: null, height: null, count: 1, tracks: ['TR_1'] });
  assertEquals(t({ sid: 'TR_1', source: 'SCREEN_SHARE', muted: true }), null);
  assertEquals(t({ source: 'SCREEN_SHARE' }), null);
  assertEquals(t({ sid: 'TR_1', source: 'CAMERA' }), null);
  assertEquals(t({ sid: 'TR_1', source: 'SCREEN_SHARE_AUDIO' }), null);
  // Two unmuted shares on one connection: the first is reported with the count, so the sweep can end it (review r3).
  const two = parseParticipant({ sid: 's', identity: 'i', tracks: [
    { sid: 'TR_1', source: 'SCREEN_SHARE' }, { sid: 'TR_2', source: 3 }, { sid: 'TR_3', source: 3, muted: true },
  ] })?.screen;
  assertEquals(two, { track: 'TR_1', width: null, height: null, count: 2, tracks: ['TR_1', 'TR_2'] });
});

Deno.test('P1865 parseParticipant: mics are the unmuted MICROPHONE tracks, by name or number, sids only', () => {
  const mics = (tracks: unknown) => parseParticipant({ sid: 's', identity: 'i', tracks })?.mics;
  assertEquals(mics([{ source: 'MICROPHONE', sid: 'TR_a' }]), ['TR_a']);
  assertEquals(mics([{ source: 2, sid: 'TR_b' }]), ['TR_b']);
  assertEquals(mics([{ source: 'MICROPHONE', sid: 'TR_a', muted: true }, { source: 2, sid: 'TR_b', muted: true }]), []);
  assertEquals(mics([{ source: 'CAMERA', sid: 'TR_c' }, { source: 'SCREEN_SHARE', sid: 'TR_d' }]), []);
  assertEquals(mics([{ source: 'MICROPHONE' }]), []);
  assertEquals(mics([{ source: 'MICROPHONE', sid: 'TR_a' }, { source: 2, sid: 'TR_b' }, { source: 'MICROPHONE', sid: 'TR_m', muted: true }]), ['TR_a', 'TR_b']);
  assertEquals(mics(undefined), []);
});

Deno.test('P1865 muteTrack: MutePublishedTrack with muted: true only; not-found is done; other errors throw', async () => {
  const { calls, engine } = setup();
  await engine.muteTrack('test-call-a', 'u1', 'TR_m');
  assertEquals(calls[0].url, `${BASE}/MutePublishedTrack`);
  assertEquals(calls[0].claims.video, { roomAdmin: true, room: 'test-call-a' });
  assertEquals(calls[0].body, { room: 'test-call-a', identity: 'u1', track_sid: 'TR_m', muted: true });
  await setup({ status: 404, body: { code: 'not_found' } }).engine.muteTrack('r', 'u', 't');
  await assertRejects(() => setup({ status: 500 }).engine.muteTrack('r', 'u', 't'), EngineError);
});

Deno.test('P1865: no engine request ever sends muted: false', async () => {
  const { calls, engine } = setup({ body: { participants: [] } });
  await engine.muteTrack('r', 'u', 't');
  await engine.endShare('r', 'u', 't');
  await engine.removeParticipant('r', 'u');
  await engine.stopShare('r', 'u');
  await engine.listParticipants('r');
  for (const c of calls) assert((c.body as { muted?: unknown }).muted !== false, 'muted: false must never be sent');
});
