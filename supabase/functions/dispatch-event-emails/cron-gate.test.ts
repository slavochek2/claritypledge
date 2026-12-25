// Deno test: run with
//   deno test --frozen --config supabase/functions/dispatch-event-emails/deno.json --allow-env supabase/functions/dispatch-event-emails/cron-gate.test.ts
//
// Rule under test: the caller check admits a request carrying the configured secret in either
// accepted header (`x-cron-secret`, the one the scheduler uses, or `Authorization: Bearer`), and
// nothing else.
//
// The requests go through the function's real index.ts over an in-memory socket
// (_shared/serve-capture.test-util.ts). An admitted request is recognised without a database: the
// retired backfill body is refused with 400 right after the caller check. No deploy, no network.
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { captureStdServe } from '../_shared/serve-capture.test-util.ts';

// Made up for this run, so no secret-shaped value is written in this file.
const SECRET = `k${crypto.randomUUID()}${crypto.randomUUID()}`;

Deno.env.set('SUPABASE_URL', 'http://supabase.cron-gate.test');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-only-not-a-real-key');
Deno.env.set('CRON_SECRET', SECRET);

const server = captureStdServe();
await import('./index.ts');

// The function builds its client per request, and each client starts background timers.
const opts = { sanitizeOps: false, sanitizeResources: false };

async function statusFor(headers: Record<string, string>): Promise<number> {
  const real = globalThis.fetch;
  globalThis.fetch = (() => Promise.reject(new Error('no outbound request is expected'))) as typeof fetch;
  try {
    const res = await server.dispatch(new Request('http://dispatch-event-emails.test/', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ backfill_event_id: 'x' }),
    }));
    await res.body?.cancel();
    return res.status;
  } finally {
    globalThis.fetch = real;
  }
}

const ADMITTED = 400; // past the caller check, refused by the body check
const REFUSED = 401;

Deno.test('the secret is accepted in either header, as the scheduler and a manual run send it', opts, async () => {
  assertEquals(await statusFor({ 'x-cron-secret': SECRET }), ADMITTED);
  // The scheduler's shape: a gateway token in Authorization, the secret in x-cron-secret.
  assertEquals(await statusFor({ Authorization: 'Bearer some.gateway.token', 'x-cron-secret': SECRET }), ADMITTED);
  assertEquals(await statusFor({ Authorization: `Bearer ${SECRET}` }), ADMITTED);
});

Deno.test('anything else is refused', opts, async () => {
  for (const headers of [
    {},
    { 'x-cron-secret': 'not-the-secret' },
    { 'x-cron-secret': SECRET.slice(0, -1) },
    { 'x-cron-secret': `${SECRET}x` },
    { 'x-cron-secret': `Bearer ${SECRET}` },
    { Authorization: SECRET },
    { Authorization: `bearer ${SECRET}` },
    { Authorization: `Bearer ${SECRET}x` },
    { Authorization: 'Bearer ' },
    { Authorization: 'Bearer some.gateway.token' },
  ] as Record<string, string>[]) {
    assertEquals(await statusFor(headers), REFUSED, JSON.stringify(headers));
  }
});
