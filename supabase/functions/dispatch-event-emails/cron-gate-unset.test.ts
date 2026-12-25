// Deno test: run with
//   deno test --frozen --config supabase/functions/dispatch-event-emails/deno.json --allow-env supabase/functions/dispatch-event-emails/cron-gate-unset.test.ts
//
// Rule under test: with no CRON_SECRET configured (unset, or set to nothing) the caller check
// admits nobody, whatever the request carries.
//
// index.ts reads the secret once, when it loads. Each state therefore loads its own copy of the
// function: the query on the import makes it a separate module. The requests go through the real
// index.ts over an in-memory socket (_shared/serve-capture.test-util.ts). No deploy, no network.
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { captureStdServe, type CapturedServer } from '../_shared/serve-capture.test-util.ts';

Deno.env.set('SUPABASE_URL', 'http://supabase.cron-gate.test');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-only-not-a-real-key');

Deno.env.delete('CRON_SECRET');
const unset = captureStdServe();
await import('./index.ts?secret=unset');

Deno.env.set('CRON_SECRET', '');
const empty = captureStdServe();
await import('./index.ts?secret=empty');

// The function builds its client per request, and each client starts background timers.
const opts = { sanitizeOps: false, sanitizeResources: false };

async function statusFor(server: CapturedServer, headers: Record<string, string>): Promise<number> {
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

const REFUSED = 401;

// What a caller can send when there is nothing to match: no value, an empty one, or a word that an
// unset value turns into when it is written into a string.
const NOTHING_TO_MATCH: Record<string, string>[] = [
  {},
  { 'x-cron-secret': '' },
  { Authorization: 'Bearer ' },
  { Authorization: 'Bearer' },
  { 'x-cron-secret': '', Authorization: 'Bearer ' },
  { 'x-cron-secret': 'undefined' },
  { 'x-cron-secret': 'null' },
  { Authorization: 'Bearer undefined' },
  { Authorization: 'Bearer some.gateway.token', 'x-cron-secret': '' },
];

for (const [state, server] of [['unset', unset], ['set to nothing', empty]] as const) {
  Deno.test(`CRON_SECRET ${state}: nobody is admitted`, opts, async () => {
    for (const headers of NOTHING_TO_MATCH) {
      assertEquals(await statusFor(server, headers), REFUSED, JSON.stringify(headers));
    }
  });
}
