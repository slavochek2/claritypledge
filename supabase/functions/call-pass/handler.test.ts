// Deno test: run from the repo root with
//   deno test --config supabase/functions/deno.json -A supabase/functions/call-pass/
//
// P1688. Every gate of handleCallPass, exercised with fakes. Each refusal sits next to the same call succeeding for the
// caller entitled to it (the control), so a handler that refuses everything cannot pass.
import { assert, assertEquals, assertFalse, assertNotEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { callRoomName, handleCallPass, joinCheckFromError, type CallConfig, type HandlerDeps } from './handler.ts';

const ALICE = '11111111-1111-4111-8111-111111111111';
const CONV = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_CONV = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = 1_800_000_000;
const SECRET = 'test-livekit-secret-value';
const CONFIG: CallConfig = { apiKey: 'APIkeyForTests', apiSecret: SECRET, url: 'wss://example.livekit.test', callEnv: 'test' };

function deps(over: Partial<HandlerDeps> = {}): HandlerDeps {
  return {
    corsHeaders: { 'Access-Control-Allow-Origin': 'https://claritypledge.com' },
    config: CONFIG,
    getUserId: (t) => Promise.resolve(t === 'alice-jwt' ? ALICE : null),
    checkJoin: () => Promise.resolve('ok'),
    getDisplayName: () => Promise.resolve('Alice Test'),
    now: () => NOW,
    ...over,
  };
}

function post(body: unknown, token: string | null = 'alice-jwt'): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request('https://x.test/functions/v1/call-pass', { method: 'POST', headers, body: JSON.stringify(body) });
}

const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const decode = (part: string) => JSON.parse(new TextDecoder().decode(b64(part)));

async function verifies(token: string, secret: string): Promise<boolean> {
  const [h, p, s] = token.split('.');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, b64(s), new TextEncoder().encode(`${h}.${p}`));
}

async function success(over: Partial<HandlerDeps> = {}, body: unknown = { conversationId: CONV }) {
  const res = await handleCallPass(post(body), deps(over));
  assertEquals(res.status, 200);
  return await res.json() as { token: string; url: string };
}

Deno.test('success: returns token and url; every claim is as specified', async () => {
  const { token, url } = await success();
  assertEquals(url, CONFIG.url);
  const [h, p] = token.split('.');
  assertEquals(decode(h), { alg: 'HS256', typ: 'JWT' });
  const claims = decode(p);
  assertEquals(claims.iss, CONFIG.apiKey);
  assertEquals(claims.sub, ALICE);
  assertEquals(claims.name, 'Alice Test');
  assertEquals(claims.nbf, NOW);
  assertEquals(claims.exp, NOW + 300);
  assert(claims.exp - claims.nbf <= 300);
  const v = claims.video;
  assertEquals(v.room, `test-chat-${CONV}`);
  assertEquals(v.roomJoin, true);
  assertEquals(v.canSubscribe, true);
  assertEquals(v.canPublish, true);
  assertEquals(v.canPublishSources, ['microphone', 'camera']);
  assertEquals(v.canPublishData, false);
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
  // a tampered payload fails too
  const [h, , s] = token.split('.');
  const forged = `${h}.${btoa(JSON.stringify({ sub: 'someone-else' })).replace(/=+$/, '')}.${s}`;
  assertFalse(await verifies(forged, SECRET));
});

Deno.test('room name comes from CALL_ENV and the chat id; live differs from test', async () => {
  const live = await success({ config: { ...CONFIG, callEnv: 'live' } });
  assertEquals(decode(live.token.split('.')[1]).video.room, `live-chat-${CONV}`);
  assertEquals(callRoomName('test', CONV.toUpperCase()), `test-chat-${CONV}`);
  assertNotEquals(callRoomName('test', CONV), callRoomName('live', CONV));
});

Deno.test('a room name, display name, identity or env in the request is ignored', async () => {
  const { token } = await success({}, {
    conversationId: CONV,
    room: 'live-chat-' + OTHER_CONV,
    roomName: 'live-chat-' + OTHER_CONV,
    name: 'Mallory',
    displayName: 'Mallory',
    identity: 'mallory',
    userId: 'mallory',
    env: 'live',
    callEnv: 'live',
  });
  const claims = decode(token.split('.')[1]);
  assertEquals(claims.video.room, `test-chat-${CONV}`);
  assertEquals(claims.name, 'Alice Test');
  assertEquals(claims.sub, ALICE);
});

Deno.test('the database is asked with the caller id from the session and the chat id from the body', async () => {
  const seen: Array<[string, string]> = [];
  await success({ checkJoin: (u, c) => { seen.push([u, c]); return Promise.resolve('ok'); } });
  assertEquals(seen, [[ALICE, CONV]]);
});

Deno.test('a person with no display name gets a token with no name claim', async () => {
  const { token } = await success({ getDisplayName: () => Promise.resolve(null) });
  assertEquals('name' in decode(token.split('.')[1]), false);
});

Deno.test('the database error mapping: only no error is a yes, only the two known codes refuse, all else throws', () => {
  assertEquals(joinCheckFromError(null), 'ok');
  assertEquals(joinCheckFromError(undefined), 'ok');
  assertEquals(joinCheckFromError({ code: '42501' }), 'refused');
  assertEquals(joinCheckFromError({ code: '55000' }), 'refused');
  for (const err of [{ code: '' }, { code: 'PGRST202' }, {}, { code: '42P01' }]) {
    let threw = false;
    try {
      joinCheckFromError(err);
    } catch {
      threw = true;
    }
    assertEquals(threw, true);
  }
});

Deno.test('a display name that is only spaces gives no name claim; a padded one is trimmed', async () => {
  const blank = await success({ getDisplayName: () => Promise.resolve('   ') });
  assertEquals('name' in decode(blank.token.split('.')[1]), false);
  const padded = await success({ getDisplayName: () => Promise.resolve('  Alice Test ') });
  assertEquals(decode(padded.token.split('.')[1]).name, 'Alice Test');
});

Deno.test('a body declared larger than 1024 bytes -> 400, database not asked', async () => {
  let asked = 0;
  const d = deps({ checkJoin: () => { asked++; return Promise.resolve('ok'); } });
  const big = new Request('https://x.test/functions/v1/call-pass', {
    method: 'POST',
    headers: { Authorization: 'Bearer alice-jwt', 'Content-Length': '1025' },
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
    headers: { Authorization: 'Bearer alice-jwt' },
    body: stream,
    // deno-lint-ignore no-explicit-any
    duplex: 'half' as any,
  } as RequestInit);
  assertEquals(streamed.headers.get('content-length'), null);
  assertEquals((await handleCallPass(streamed, d)).status, 400);
  assertEquals(asked, 0);
});

Deno.test('signed out: no header, bad token -> 401, no pass, and the database is never asked', async () => {
  let asked = 0;
  const d = deps({ checkJoin: () => { asked++; return Promise.resolve('ok'); } });
  for (const token of [null, 'not-a-session']) {
    const res = await handleCallPass(post({ conversationId: CONV }, token), d);
    assertEquals(res.status, 401);
    const text = await res.text();
    assertFalse(text.includes('token'));
  }
  assertEquals(asked, 0);
});

Deno.test('refused (not a member, blocked, calls off all reach the handler as a refusal) -> 403 with no pass and no detail', async () => {
  const res = await handleCallPass(post({ conversationId: CONV }), deps({ checkJoin: () => Promise.resolve('refused') }));
  assertEquals(res.status, 403);
  const body = await res.json();
  assertEquals(body, { error: 'refused' });
  // the same answer for a chat that does not exist: nothing distinguishes them
  const res2 = await handleCallPass(post({ conversationId: OTHER_CONV }), deps({ checkJoin: () => Promise.resolve('refused') }));
  assertEquals(await res2.json(), body);
});

Deno.test('the database check raises or fails in transport -> 500, no pass (fail closed)', async () => {
  for (const err of [new Error('connection reset'), new TypeError('fetch failed')]) {
    const res = await handleCallPass(post({ conversationId: CONV }), deps({ checkJoin: () => Promise.reject(err) }));
    assertEquals(res.status, 500);
    const text = await res.text();
    assertFalse(text.includes('token'));
    assertFalse(text.includes(err.message));
  }
});

Deno.test('a profile read that errors -> 500, no pass', async () => {
  const res = await handleCallPass(post({ conversationId: CONV }), deps({ getDisplayName: () => Promise.reject(new Error('boom')) }));
  assertEquals(res.status, 500);
});

Deno.test('missing secret (config null) -> 503 and never a token, even for a valid caller', async () => {
  let asked = 0;
  const res = await handleCallPass(post({ conversationId: CONV }), deps({ config: null, checkJoin: () => { asked++; return Promise.resolve('ok'); } }));
  assertEquals(res.status, 503);
  assertEquals(await res.json(), { error: 'unavailable' });
  assertEquals(asked, 0);
});

Deno.test('a body that is not a chat id -> 400, database not asked', async () => {
  let asked = 0;
  const d = deps({ checkJoin: () => { asked++; return Promise.resolve('ok'); } });
  for (const body of [{}, { conversationId: 5 }, { conversationId: 'not-a-uuid' }, { conversationId: `${CONV}/../x` }, null]) {
    assertEquals((await handleCallPass(post(body), d)).status, 400);
  }
  const bad = new Request('https://x.test', { method: 'POST', headers: { Authorization: 'Bearer alice-jwt' }, body: '{nope' });
  assertEquals((await handleCallPass(bad, d)).status, 400);
  assertEquals(asked, 0);
});

Deno.test('OPTIONS answers 200 with CORS; other methods 405', async () => {
  const opt = await handleCallPass(new Request('https://x.test', { method: 'OPTIONS' }), deps());
  assertEquals(opt.status, 200);
  assertEquals(opt.headers.get('Access-Control-Allow-Origin'), 'https://claritypledge.com');
  assertEquals((await handleCallPass(new Request('https://x.test', { method: 'GET' }), deps())).status, 405);
});

Deno.test('the pass and the secret are never logged', async () => {
  const lines: string[] = [];
  const saved = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug };
  const grab = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); };
  console.log = grab; console.error = grab; console.warn = grab; console.info = grab; console.debug = grab;
  try {
    const { token } = await success();
    await handleCallPass(post({ conversationId: CONV }), deps({ checkJoin: () => Promise.reject(new Error(`secret ${SECRET}`)) }));
    const all = lines.join('\n');
    assertFalse(all.includes(token));
    assertFalse(all.includes(SECRET));
    // A failure must leave a trace that says which step failed, and nothing from the error's message.
    const before = lines.length;
    const boom = Object.assign(new Error(`secret-bearing ${SECRET}`), { name: 'ProfileReadError' });
    const res = await handleCallPass(post({ conversationId: CONV }), deps({ getDisplayName: () => Promise.reject(boom) }));
    assertEquals(res.status, 500);
    const added = lines.slice(before).join('\n');
    assert(added.includes('[call-pass] failed: ProfileReadError'));
    assertFalse(added.includes(SECRET));
  } finally {
    Object.assign(console, saved);
  }
});
