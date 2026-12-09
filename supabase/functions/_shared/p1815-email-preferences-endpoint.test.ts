// Deno test, no network: run with
//   deno test --config supabase/functions/deno.json -A supabase/functions/_shared/p1815-email-preferences-endpoint.test.ts
//
// P1815: the signed-in Settings endpoint, through its real index.ts (in-memory socket and backend).
// The caller is the bearer token's user and nobody else; only notification preferences switch.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { captureStdServe } from './serve-capture.test-util.ts';
import { HttpBackend } from './http-backend.test-util.ts';
import { FakeSupabase } from './fake-supabase.test-util.ts';

// index.ts reads SUPABASE_URL and the service key once, at import. Set them for the import only and put
// the previous values back: left set, they switch on live tests that skip without them.
const ENV_KEYS = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
const envBefore = ENV_KEYS.map((k) => [k, Deno.env.get(k)] as const);
Deno.env.set('SUPABASE_URL', 'http://kong:8000');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-only-not-a-real-key');

const server = captureStdServe();
await import('../email-preferences/index.ts');
for (const [k, v] of envBefore) {
  if (v === undefined) Deno.env.delete(k);
  else Deno.env.set(k, v);
}
const opts = { sanitizeOps: false, sanitizeResources: false };

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ME_TOKEN = 'token-for-me';
const OTHER_TOKEN = 'token-for-other';

function fixture() {
  const db = new FakeSupabase({
    tables: { email_kind_stops: [], event_rsvps: [], events: [] },
    tokens: { [ME_TOKEN]: ME, [OTHER_TOKEN]: OTHER },
    authUsers: [{ id: ME, email: 'me@p1815.example.com' }, { id: OTHER, email: 'other@p1815.example.com' }],
  });
  const backend = new HttpBackend(db);
  const call = async (body: unknown, over: { token?: string | null; method?: string; raw?: string } = {}) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = over.token === undefined ? ME_TOKEN : over.token;
    if (token !== null) headers.Authorization = `Bearer ${token}`;
    const method = over.method ?? 'POST';
    const res = await backend.during(() => server.dispatch(new Request('https://fn.p1815.example.com/email-preferences', {
      method, headers, body: method === 'GET' ? undefined : (over.raw ?? JSON.stringify(body)),
    })));
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json };
  };
  return { db, call };
}

Deno.test({ name: 'email-preferences: no Authorization header is a 401 and writes nothing', ...opts, fn: async () => {
  const { db, call } = fixture();
  const r = await call({ action: 'set', preference: 'event_reminders', enabled: false }, { token: null });
  assertEquals(r.status, 401);
  assertEquals(db.writes.length, 0);
  assertEquals(db.rows('email_kind_stops').length, 0);
} });

Deno.test({ name: 'email-preferences: an unknown bearer token is a 401 and writes nothing', ...opts, fn: async () => {
  const { db, call } = fixture();
  const r = await call({ action: 'set', preference: 'event_reminders', enabled: false }, { token: 'not-a-real-token' });
  assertEquals(r.status, 401);
  assertEquals(db.writes.length, 0);
  assertEquals(db.rows('email_kind_stops').length, 0);
} });

Deno.test({ name: 'email-preferences: turning event_reminders off writes a stop for that caller only', ...opts, fn: async () => {
  const { db, call } = fixture();
  const r = await call({ action: 'set', preference: 'event_reminders', enabled: false });
  assertEquals(r.status, 200);
  assertEquals(r.json, { ok: true, preference: 'event_reminders', enabled: false });
  assertEquals(db.rows('email_kind_stops').map((s) => [s.profile_id, s.preference]), [[ME, 'event_reminders']]);
  assert(!db.rows('email_kind_stops').some((s) => s.profile_id === OTHER), 'nobody else got a stop');
} });

Deno.test({ name: 'email-preferences: turning it back on removes the caller\'s row and leaves another person\'s alone', ...opts, fn: async () => {
  const { db, call } = fixture();
  db.rows('email_kind_stops').push(
    { profile_id: ME, preference: 'event_reminders' },
    { profile_id: ME, preference: 'messages' },
    { profile_id: OTHER, preference: 'event_reminders' },
  );
  const r = await call({ action: 'set', preference: 'event_reminders', enabled: true });
  assertEquals(r.status, 200);
  assertEquals(r.json, { ok: true, preference: 'event_reminders', enabled: true });
  const left = db.rows('email_kind_stops').map((s) => `${s.profile_id}:${s.preference}`).sort();
  assertEquals(left, [`${ME}:messages`, `${OTHER}:event_reminders`].sort());
} });

Deno.test({ name: 'email-preferences: a service or unknown preference is a 4xx and writes nothing', ...opts, fn: async () => {
  const { db, call } = fixture();
  for (const bad of ['sign_in_link', 'newsletter', 'x', '', null, 5]) {
    for (const enabled of [false, true]) {
      const r = await call({ action: 'set', preference: bad, enabled });
      assert(r.status >= 400 && r.status < 500, `${String(bad)} enabled=${enabled} got ${r.status}`);
    }
  }
  assertEquals(db.writes.length, 0);
  assertEquals(db.rows('email_kind_stops').length, 0);
} });

Deno.test({ name: 'email-preferences: a non-POST method or a malformed body is a 4xx and writes nothing', ...opts, fn: async () => {
  const { db, call } = fixture();
  const get = await call({}, { method: 'GET' });
  assertEquals(get.status, 405);
  const notJson = await call(null, { raw: 'not json{' });
  assertEquals(notJson.status, 400);
  for (const body of [{}, { action: 'set' }, { action: 'set', preference: 'messages' }, { action: 'set', preference: 'messages', enabled: 'false' },
    { action: 'toggle', preference: 'messages', enabled: false }]) {
    const r = await call(body);
    assertEquals(r.status, 400, JSON.stringify(body));
  }
  assertEquals(db.writes.length, 0);
  assertEquals(db.rows('email_kind_stops').length, 0);
} });
