// Deno test, no network: run with
//   deno test --config supabase/functions/deno.json -A supabase/functions/_shared/p1815-email-stop-endpoint.test.ts
//
// P1815: the anonymous email-stop function, through its real index.ts (in-memory socket and backend,
// like send-agreement-emails/index.test.ts). Describe changes nothing; stop spends the ticket once and
// stops only notification preferences and only the ticket's own chats; used, expired and unknown
// tickets answer alike; a bad request spends nothing.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { captureStdServe } from './serve-capture.test-util.ts';
import { HttpBackend } from './http-backend.test-util.ts';
import { FakeSupabase, type Row } from './fake-supabase.test-util.ts';
import { hashTicket } from './event-links.ts';

// index.ts reads SUPABASE_URL and the service key once, at import. Set them for the import only and put
// the previous values back: left set, they switch on live tests that skip without them
// (check-login-email/p1511 runs later in a whole-suite run and fails against this fake address).
const ENV_KEYS = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
const envBefore = ENV_KEYS.map((k) => [k, Deno.env.get(k)] as const);
Deno.env.set('SUPABASE_URL', 'http://kong:8000');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-only-not-a-real-key');
Deno.env.set('MAILGUN_API_KEY', 'test-only-not-a-real-key');
Deno.env.set('MAILGUN_DOMAIN', 'mg.p1815.example.com');

const server = captureStdServe();
await import('../email-stop/index.ts');
for (const [k, v] of envBefore) {
  if (v === undefined) Deno.env.delete(k);
  else Deno.env.set(k, v);
}
const opts = { sanitizeOps: false, sanitizeResources: false };

const PERSON = '11111111-1111-4111-8111-111111111111';
const CHAT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const OTHER_CHAT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const GOOD = 'A'.repeat(43);
const USED = 'B'.repeat(43);
const EXPIRED = 'C'.repeat(43);
const UNKNOWN = 'D'.repeat(43);

async function fixture() {
  const hour = 3600_000;
  const ticket = async (t: string, over: Row = {}): Promise<Row> => ({
    token_hash: await hashTicket(t), profile_id: PERSON, chat_ids: [CHAT], source_kind: 'message_alert',
    expires_at: new Date(Date.now() + 24 * hour).toISOString(), used_at: null, ...over,
  });
  const db = new FakeSupabase({
    tables: {
      email_stop_tickets: [
        await ticket(GOOD),
        await ticket(USED, { used_at: new Date().toISOString() }),
        await ticket(EXPIRED, { expires_at: new Date(Date.now() - hour).toISOString() }),
      ],
      chat_conversations: [{ id: CHAT, title: 'Doi Suthep hike', kind: 'event', event_id: null }],
      email_kind_stops: [],
      chat_alert_mutes: [],
      event_rsvps: [],
      events: [],
    },
    rpc: { chat_access_since: () => '2026-01-01T00:00:00Z' },
  });
  const backend = new HttpBackend(db);
  const call = async (body: unknown) => {
    const res = await backend.during(() => server.dispatch(new Request('https://fn.p1815.example.com/email-stop', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })));
    return { status: res.status, json: await res.json() as Record<string, unknown> };
  };
  return { db, backend, call };
}

Deno.test({ name: 'email-stop: describe lists what can be stopped and changes nothing', ...opts, fn: async () => {
  const { db, call } = await fixture();
  const r = await call({ t: GOOD, action: 'describe' });
  assertEquals(r.status, 200);
  assertEquals(r.json, {
    ok: true,
    preferences: [{ key: 'messages', stopped: false }, { key: 'event_reminders', stopped: false }],
    chats: [{ id: CHAT, title: 'Doi Suthep hike' }],
  });
  assertEquals(db.writes.length, 0, 'describe wrote nothing');
  assertEquals(db.rows('email_stop_tickets').filter((t) => t.used_at).length, 1, 'only the already-used one');
} });

Deno.test({ name: 'email-stop: stop with everything checked stops both preferences and spends the ticket once', ...opts, fn: async () => {
  const { db, call } = await fixture();
  const r = await call({ t: GOOD, action: 'stop', preferences: ['messages', 'event_reminders'], chats: [] });
  assertEquals(r.json.ok, true);
  assertEquals(db.rows('email_kind_stops').map((s) => s.preference).sort(), ['event_reminders', 'messages']);
  assert(db.rows('email_kind_stops').every((s) => s.profile_id === PERSON));
  const again = await call({ t: GOOD, action: 'stop', preferences: ['messages'], chats: [] });
  assertEquals(again.json, { ok: false, reason: 'expired' }, 'works once');
} });

Deno.test({ name: 'email-stop: an unchecked preference keeps coming; a named chat is muted', ...opts, fn: async () => {
  const { db, call } = await fixture();
  const r = await call({ t: GOOD, action: 'stop', preferences: ['event_reminders'], chats: [CHAT] });
  assertEquals(r.json, { ok: true, stopped: ['event_reminders'], muted: [CHAT] });
  assertEquals(db.rows('email_kind_stops').map((s) => s.preference), ['event_reminders']);
  assertEquals(db.rows('chat_alert_mutes').map((m) => m.conversation_id), [CHAT]);
} });

Deno.test({ name: 'email-stop: a service preference is refused and spends nothing', ...opts, fn: async () => {
  const { db, call } = await fixture();
  for (const bad of ['sign_in_link', 'event_confirmation', 'service', 'newsletter']) {
    const r = await call({ t: GOOD, action: 'stop', preferences: ['messages', bad], chats: [] });
    assertEquals(r.status, 400, bad);
  }
  assertEquals(db.rows('email_kind_stops').length, 0);
  assertEquals(db.rows('email_stop_tickets')[0].used_at, null, 'the ticket is still usable');
  assertEquals((await call({ t: GOOD, action: 'stop', preferences: ['messages'], chats: [] })).json.ok, true);
} });

Deno.test({ name: 'email-stop: a request with no known action is a 400 whatever the ticket, and spends nothing', ...opts, fn: async () => {
  // The deploy smoke (scripts/edge-function-smoke.mjs) sends {} and expects this 400.
  const { db, call } = await fixture();
  for (const body of [{}, { t: GOOD }, { t: GOOD, action: 'start' }, { t: UNKNOWN, action: 'stop' + 'x' }]) {
    const r = await call(body);
    assertEquals(r.status, 400, JSON.stringify(body));
    assertEquals(r.json, { error: 'invalid action' });
  }
  assertEquals(db.rows('email_stop_tickets')[0].used_at, null, 'the ticket is still usable');
  assertEquals(db.rows('email_kind_stops').length, 0);
} });

Deno.test({ name: 'email-stop: a chat outside the ticket is refused and spends nothing', ...opts, fn: async () => {
  const { db, call } = await fixture();
  const r = await call({ t: GOOD, action: 'stop', preferences: ['messages'], chats: [OTHER_CHAT] });
  assertEquals(r.status, 400);
  assertEquals(db.rows('chat_alert_mutes').length, 0);
  assertEquals(db.rows('email_stop_tickets')[0].used_at, null);
} });

Deno.test({ name: 'email-stop: used, expired, unknown and malformed tickets answer alike and change nothing', ...opts, fn: async () => {
  const { db, call } = await fixture();
  for (const t of [USED, EXPIRED, UNKNOWN, 'short', '']) {
    for (const action of ['describe', 'stop']) {
      const r = await call({ t, action, preferences: ['messages', 'event_reminders'], chats: [] });
      assertEquals(r.json, { ok: false, reason: 'expired' }, `${action} ${t.slice(0, 3)}`);
    }
  }
  assertEquals(db.rows('email_kind_stops').length, 0);
} });

Deno.test({ name: 'email-stop: it only ever stops (no request turns a preference on) and GET is refused', ...opts, fn: async () => {
  const { db, call } = await fixture();
  db.rows('email_kind_stops').push({ profile_id: PERSON, preference: 'messages' });
  await call({ t: GOOD, action: 'stop', preferences: [], chats: [], enabled: true, on: ['messages'] });
  assertEquals(db.rows('email_kind_stops').length, 1, 'the stop is still there');
  const res = await server.dispatch(new Request('https://fn.p1815.example.com/email-stop?t=' + GOOD, { method: 'GET' }));
  assertEquals(res.status, 405);
  await res.body?.cancel();
} });

Deno.test({ name: 'email-stop: describe answers 500 when it cannot read the stops or the chats, never a shorter list', ...opts, fn: async () => {
  for (const op of ['select:email_kind_stops', 'select:chat_conversations']) {
    const f = await fixture();
    f.db.failures[op] = 'db hiccup';
    const r = await f.call({ t: GOOD, action: 'describe' });
    assertEquals(r.status, 500, `${op}: a read failure is a server error, so the page offers Try again`);
    assert(r.json.ok !== true, `${op}: never a describe that silently drops the chats or the stops`);
  }
} });

Deno.test({ name: 'email-stop: describe answers 500 when it cannot read an event chat\'s title, never "This chat"', ...opts, fn: async () => {
  const f = await fixture();
  const conv = f.db.rows('chat_conversations')[0];
  conv.title = null;
  conv.event_id = 'e1';
  f.db.rows('events').push({ id: 'e1', title: 'Doi Suthep hike' });
  const ok = await f.call({ t: GOOD, action: 'describe' });
  assertEquals((ok.json.chats as Array<{ title: string }>)[0].title, 'Doi Suthep hike', 'the event title names the chat');
  f.db.failures['select:events'] = 'db hiccup';
  const r = await f.call({ t: GOOD, action: 'describe' });
  assertEquals(r.status, 500, 'a failed title read is a server error, so the page offers Try again');
} });

Deno.test({ name: 'email-stop: a failed ticket read or spend is a 500, never "expired", and leaves the ticket live', ...opts, fn: async () => {
  const read = await fixture();
  read.db.failures['select:email_stop_tickets'] = 'db hiccup';
  const r1 = await read.call({ t: GOOD, action: 'describe' });
  assertEquals(r1.status, 500, 'a read failure is a server error');
  assert(r1.json.reason !== 'expired', 'never reported as expired');

  const spend = await fixture();
  spend.db.failures['update:email_stop_tickets'] = 'db hiccup';
  const r2 = await spend.call({ t: GOOD, action: 'stop', preferences: ['messages'], chats: [] });
  assertEquals(r2.status, 500, 'a spend failure is a server error');
  assertEquals(spend.db.rows('email_kind_stops').length, 0, 'nothing stopped');
  delete spend.db.failures['update:email_stop_tickets'];
  const r3 = await spend.call({ t: GOOD, action: 'stop', preferences: ['messages'], chats: [] });
  assertEquals(r3.json.ok, true, 'the ticket is still live after the failed spend');
} });
