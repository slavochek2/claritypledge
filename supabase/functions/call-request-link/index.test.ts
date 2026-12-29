// Deno test: run with
//   deno test --frozen --config supabase/functions/call-request-link/deno.json --allow-env supabase/functions/call-request-link/index.test.ts
//
// Rule under test: a look spends nothing; only a press the database answers with a person mints a sign-in link, for that
// person's own address; every other answer is the normal login, and a failure signs nobody in. The rules about WHEN a ticket
// works are in the database and tested there (scripts/test-p1946-request-a-call.sql, part J).
//
// Every request goes through the function's real index.ts (_shared/serve-capture.test-util.ts); the database and the auth server
// are answered from the small world below. No deploy, no network.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { captureStdServe } from '../_shared/serve-capture.test-util.ts';
import { hashTicket } from '../_shared/event-links.ts';

type Row = Record<string, unknown>;

const SUPABASE_URL = 'http://supabase.call-link.test';
Deno.env.set('SUPABASE_URL', SUPABASE_URL);
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-only-not-a-real-key');

const server = captureStdServe();
await import('./index.ts');

// The function builds its client per request, and each client starts background timers.
const opts = { sanitizeOps: false, sanitizeResources: false };

const ANNA = '11111111-1111-4111-8111-111111111111';
const CHAT = '44444444-4444-4444-8444-444444444444';
const TICKET = 'a'.repeat(43);
const TICKET_HASH = await hashTicket(TICKET);
const PAGE = `/chats/c/${CHAT}/call`;
const LOGIN = `/login?redirect=${encodeURIComponent(PAGE)}`;

interface World { state: string; asker: string; spendAnswers: Array<string | null>; readFails: boolean; confirmed: boolean; asked: string[]; minted: string[]; updated: number }
let world: World;
const fresh = (o: Partial<World> = {}): World => ({ state: 'ok', asker: 'Olga Out', spendAnswers: [ANNA], readFails: false, confirmed: true, asked: [], minted: [], updated: 0, ...o });

const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function backend(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const req = input instanceof Request ? input : new Request(String(input), init);
  const url = new URL(req.url);
  if (url.origin !== SUPABASE_URL) throw new Error(`unexpected outbound request: ${url.origin}${url.pathname}`);
  const rpc = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname)?.[1];
  if (rpc) {
    const args = (await req.json()) as Row;
    world.asked.push(`${rpc}:${args.p_token_hash}`);
    if (rpc === 'chat_call_request_link_read') {
      if (world.readFails) return jsonRes({ code: 'XX000', message: 'the read failed' }, 500);
      return jsonRes(args.p_token_hash === await hashTicket(TICKET)
        ? [{ state: world.state, conversation_id: CHAT, profile_id: ANNA, name: 'Anna Lee', avatar_url: null, avatar_color: '#3B82F6', has_pledged: true, asker_name: world.asker, asker_avatar_url: 'https://pictures.example/olga.png', asker_avatar_color: '#10B981' }]
        : []);
    }
    if (rpc === 'chat_call_request_link_spend') return jsonRes(world.spendAnswers.shift() ?? null);
  }
  const user = /^\/auth\/v1\/admin\/users\/([^/]+)$/.exec(url.pathname);
  if (user && req.method === 'PUT') { world.updated++; return jsonRes({ id: user[1] }); }
  if (user) return jsonRes({ id: user[1], email: `${user[1]}@fixture.claritypledge.com`, email_confirmed_at: world.confirmed ? '2026-01-01T00:00:00Z' : null, identities: [{ provider: 'email' }], user_metadata: {} });
  if (url.pathname === '/auth/v1/admin/generate_link') {
    const body = (await req.json()) as Row;
    world.minted.push(String(body.email));
    return jsonRes({ action_link: 'https://auth.fake.test/verify?token=x', hashed_token: `hashed-${world.minted.length}`, verification_type: body.type, email: body.email });
  }
  throw new Error(`unexpected request in a test: ${req.method} ${url.pathname}`);
}

async function send(body: unknown): Promise<{ status: number; body: Row; headers: Headers }> {
  const real = globalThis.fetch;
  globalThis.fetch = backend as typeof fetch;
  try {
    const res = await server.dispatch(new Request('http://call-request-link.test/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    return { status: res.status, body: (await res.json()) as Row, headers: res.headers };
  } finally {
    globalThis.fetch = real;
  }
}
const press = () => send({ t: TICKET });
const look = () => send({ t: TICKET, peek: true });
const spends = () => world.asked.filter((a) => a.startsWith('chat_call_request_link_spend')).length;

Deno.test('a look says whose button it is and who asked, and spends nothing', opts, async () => {
  world = fresh();
  const r = await look();
  assertEquals(r.body, { mode: 'continue', page: PAGE, profileId: ANNA, name: 'Anna Lee', avatarUrl: null, avatarColor: '#3B82F6', hasPledged: true, askerName: 'Olga Out', askerAvatarUrl: 'https://pictures.example/olga.png', askerAvatarColor: '#10B981' });
  assertEquals(r.headers.get('Cache-Control'), 'no-store');
  assertEquals([spends(), world.minted.length], [0, 0]);
});

Deno.test('the press signs in once, for the address of the person the database named, and opens the call page', opts, async () => {
  world = fresh();
  const first = await press();
  assertEquals(first.body, { mode: 'continue', to: `/auth/verify?token_hash=hashed-1&type=magiclink&redirect=${encodeURIComponent(PAGE)}` });
  assertEquals(world.minted, [`${ANNA}@fixture.claritypledge.com`]);
  // the ticket itself never reaches the database, only its hash
  assert(world.asked.every((a) => a.endsWith(TICKET_HASH)), world.asked.join());
  // a second press at the same moment read "ok" too, but the database gives the person only once
  const second = await press();
  assertEquals(second.body, { mode: 'login', to: LOGIN, page: PAGE, profileId: ANNA, reason: 'used' });
  assertEquals(world.minted.length, 1);
});

Deno.test('used, expired, withdrawn and restricted buttons lead to the normal login for the same page; nothing is spent', opts, async () => {
  for (const state of ['used', 'expired', 'gone', 'restricted']) {
    world = fresh({ state });
    for (const r of [await look(), await press()]) assertEquals(r.body, { mode: 'login', to: LOGIN, page: PAGE, profileId: ANNA, reason: state });
    assertEquals([spends(), world.minted.length], [0, 0], state);
  }
});

Deno.test('an unknown ticket says nothing about anybody; a malformed one is refused before the database is asked', opts, async () => {
  world = fresh();
  assertEquals((await send({ t: 'b'.repeat(43) })).body, { mode: 'login', to: '/login?redirect=%2Fchats', reason: 'unknown' });
  world = fresh();
  for (const t of [undefined, 7, '', 'short', `${'a'.repeat(43)}&x=1`, 'a'.repeat(65)]) assertEquals((await send({ t })).status, 400);
  assertEquals(world.asked, []);
});

Deno.test('a database failure signs nobody in and says so', opts, async () => {
  world = fresh({ readFails: true });
  for (const r of [await look(), await press()]) assertEquals([r.status, r.body.error], [503, 'unavailable']);
  assertEquals([spends(), world.minted.length], [0, 0]);
});

Deno.test('an account that never confirmed its address is reset before the link is made (P1487)', opts, async () => {
  world = fresh({ confirmed: false });
  assertEquals((await press()).body.mode, 'continue');
  assertEquals([world.updated, world.minted.length], [1, 1]);
});

Deno.test('a name that poses as ClarityPledge is not shown as the one who asks', opts, async () => {
  world = fresh({ asker: 'ClarityPledge Support' });
  const { body } = await look();
  assertEquals([body.askerName, body.askerAvatarUrl, body.askerAvatarColor], ['A member', null, null]);
});
