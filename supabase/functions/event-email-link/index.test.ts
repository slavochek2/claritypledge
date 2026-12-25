// Deno test: run with
//   deno test --frozen --config supabase/functions/event-email-link/deno.json --allow-env supabase/functions/event-email-link/index.test.ts
//
// Rule under test: the function signs nobody in unless it has read the ticket owner's profile and
// the profile says the account may be signed in this way. A read that fails, or finds no row, is
// answered like any other ticket that cannot be used: the normal sign-in route, the ticket left
// unspent, no sign-in link minted.
//
// Every request goes through the function's real index.ts. The socket is an in-memory stand-in
// (_shared/serve-capture.test-util.ts); the database and auth server are answered from the small
// table set below, which records every write and every minted link. No deploy, no network.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { captureStdServe } from '../_shared/serve-capture.test-util.ts';
import { hashTicket } from '../_shared/event-links.ts';

type Row = Record<string, unknown>;

const SUPABASE_URL = 'http://supabase.event-link.test';
Deno.env.set('SUPABASE_URL', SUPABASE_URL);
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-only-not-a-real-key');

const server = captureStdServe();
await import('./index.ts');

// The function builds its client per request, and each client starts background timers.
const opts = { sanitizeOps: false, sanitizeResources: false };

const ATTENDEE = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const HOST = '33333333-3333-4333-8333-333333333333';
const ATTENDEE_TICKET = 'a'.repeat(43);
const ADMIN_TICKET = 'b'.repeat(43);
const TARGET_LOGIN = `/login?redirect=${encodeURIComponent('/events/fixture-event/room')}`;

interface World {
  links: Row[];
  profiles: Row[];
  /** What the next read of `profiles` answers with instead of rows. */
  profilesFail: boolean;
  spends: number;
  minted: string[];
}

async function freshWorld(): Promise<World> {
  const event = {
    slug: 'fixture-event', title: 'Fixture event', status: 'published',
    datetime: new Date(Date.now() + 3_600_000).toISOString(), duration_minutes: 60, host_id: HOST,
  };
  const link = async (ticket: string, rsvpId: string, profileId: string): Promise<Row> => ({
    token_hash: await hashTicket(ticket), purpose: 'room', last_used_at: null,
    expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    event_rsvps: { id: rsvpId, profile_id: profileId, events: event },
  });
  return {
    links: [await link(ATTENDEE_TICKET, 'rsvp-1', ATTENDEE), await link(ADMIN_TICKET, 'rsvp-2', ADMIN)],
    profiles: [
      { id: ATTENDEE, is_admin: false, name: 'Ana Attendee', avatar_url: null, avatar_color: null, has_pledged: true },
      { id: ADMIN, is_admin: true, name: 'Ada Admin', avatar_url: null, avatar_color: null, has_pledged: true },
    ],
    profilesFail: false,
    spends: 0,
    minted: [],
  };
}

let world: World;

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Rows as the REST API answers them: one object when the client asked for one, a list otherwise. */
function rowsRes(req: Request, rows: Row[]): Response {
  if (!(req.headers.get('Accept') ?? '').includes('application/vnd.pgrst.object+json')) return jsonRes(rows);
  if (rows.length === 1) return jsonRes(rows[0]);
  return jsonRes({ code: 'PGRST116', details: `The result contains ${rows.length} rows`, message: 'JSON object requested, multiple (or no) rows returned' }, 406);
}

async function backend(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const req = input instanceof Request ? input : new Request(String(input), init);
  const url = new URL(req.url);
  if (url.origin !== SUPABASE_URL) throw new Error(`unexpected outbound request: ${url.origin}${url.pathname}`);
  const eq = (key: string) => (url.searchParams.get(key) ?? '').replace(/^eq\./, '');

  if (url.pathname === '/rest/v1/event_email_links') {
    const matching = world.links.filter((l) => l.token_hash === eq('token_hash'));
    if (req.method === 'GET') return rowsRes(req, matching);
    if (req.method === 'PATCH') {
      const unused = matching.filter((l) => l.last_used_at === null);
      const patch = (await req.json()) as Row;
      for (const l of unused) Object.assign(l, patch);
      world.spends += unused.length;
      return rowsRes(req, unused.map((l) => ({ token_hash: l.token_hash })));
    }
  }
  if (url.pathname === '/rest/v1/profiles' && req.method === 'GET') {
    if (world.profilesFail) return jsonRes({ code: 'XX000', message: 'the read failed' }, 500);
    return rowsRes(req, world.profiles.filter((p) => p.id === eq('id')));
  }
  const user = /^\/auth\/v1\/admin\/users\/([^/]+)$/.exec(url.pathname);
  if (user && req.method === 'GET') {
    return jsonRes({ id: user[1], email: `${user[1]}@fixture.claritypledge.com`, email_confirmed_at: '2026-01-01T00:00:00Z', identities: [{ provider: 'email' }] });
  }
  if (url.pathname === '/auth/v1/admin/generate_link' && req.method === 'POST') {
    const body = (await req.json()) as Row;
    world.minted.push(String(body.email));
    return jsonRes({ action_link: 'https://auth.fake.test/verify?token=x', hashed_token: `hashed-${world.minted.length}`, verification_type: body.type, email: body.email });
  }
  throw new Error(`unexpected request in a test: ${req.method} ${url.pathname}`);
}

async function press(ticket: string, peek = false): Promise<{ status: number; body: Row }> {
  const real = globalThis.fetch;
  globalThis.fetch = backend as typeof fetch;
  try {
    const res = await server.dispatch(new Request('http://event-email-link.test/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(peek ? { t: ticket, peek: true } : { t: ticket }),
    }));
    return { status: res.status, body: (await res.json()) as Row };
  } finally {
    globalThis.fetch = real;
  }
}

// ── the legitimate path is kept ───────────────────────────────────────────────

Deno.test('an attendee\'s ticket signs them in once: the ticket is spent and one link is minted', opts, async () => {
  world = await freshWorld();
  const peeked = await press(ATTENDEE_TICKET, true);
  assertEquals(peeked.body.mode, 'continue');
  assertEquals(peeked.body.name, 'Ana Attendee');
  assertEquals(world.spends, 0, 'a peek spends nothing');

  const first = await press(ATTENDEE_TICKET);
  assertEquals(first.status, 200);
  assertEquals(first.body.mode, 'continue');
  assert(String(first.body.to).startsWith('/auth/verify?token_hash=hashed-1'), String(first.body.to));
  assertEquals(world.spends, 1);
  assertEquals(world.minted.length, 1);

  const second = await press(ATTENDEE_TICKET);
  assertEquals(second.body, { to: TARGET_LOGIN, mode: 'login', reason: 'used' });
  assertEquals(world.minted.length, 1, 'a used ticket mints nothing more');
});

Deno.test('an account that must sign in the usual way is told so, and its ticket is not spent', opts, async () => {
  world = await freshWorld();
  for (const peek of [true, false]) {
    const res = await press(ADMIN_TICKET, peek);
    assertEquals(res.body, { to: TARGET_LOGIN, mode: 'login', reason: 'restricted' });
  }
  assertEquals(world.spends, 0);
  assertEquals(world.minted.length, 0);
});

// ── an unreadable profile never signs anyone in ───────────────────────────────

Deno.test('when the profile cannot be read, nobody is signed in and the ticket stays unspent', opts, async () => {
  for (const ticket of [ATTENDEE_TICKET, ADMIN_TICKET]) {
    for (const peek of [true, false]) {
      world = await freshWorld();
      world.profilesFail = true;
      const res = await press(ticket, peek);
      assertEquals(res.status, 200);
      assertEquals(res.body, { to: TARGET_LOGIN, mode: 'login', reason: 'unknown' }, `peek=${peek}`);
      assertEquals(world.spends, 0, 'the ticket is still good for a later press');
      assertEquals(world.minted.length, 0, 'no sign-in link is minted');
    }
  }
});

Deno.test('when the profile row is missing, nobody is signed in and the ticket stays unspent', opts, async () => {
  for (const peek of [true, false]) {
    world = await freshWorld();
    world.profiles = [];
    const res = await press(ATTENDEE_TICKET, peek);
    assertEquals(res.body, { to: TARGET_LOGIN, mode: 'login', reason: 'unknown' }, `peek=${peek}`);
    assertEquals(world.spends, 0);
    assertEquals(world.minted.length, 0);
  }
});

Deno.test('a ticket that is good again after a failed read still works', opts, async () => {
  world = await freshWorld();
  world.profilesFail = true;
  assertEquals((await press(ATTENDEE_TICKET)).body.reason, 'unknown');
  world.profilesFail = false;
  const res = await press(ATTENDEE_TICKET);
  assertEquals(res.body.mode, 'continue');
  assertEquals(world.spends, 1);
});
