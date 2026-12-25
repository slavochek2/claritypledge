// Deno test: run with
//   deno test --frozen --config supabase/functions/send-agreement-emails/deno.json --allow-env supabase/functions/send-agreement-emails/internal-secret-unset.test.ts
//
// Rule under test: with no INTERNAL_FN_SECRET configured (unset, or set to nothing) the internal
// entrance admits nobody. A request without a user token is then refused with 401, whatever it
// carries in the internal header.
//
// index.ts reads the secret once, when it loads. Each state therefore loads its own copy of the
// function: the query on the import makes it a separate module. The requests go through the real
// index.ts over an in-memory socket (_shared/serve-capture.test-util.ts). No deploy, no network:
// a refused request makes no outbound call, and any that is attempted fails the request.
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { captureStdServe, type CapturedServer } from '../_shared/serve-capture.test-util.ts';

Deno.env.set('SUPABASE_URL', 'http://kong:8000');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-only-not-a-real-key');
Deno.env.set('SUPABASE_ANON_KEY', 'test-only-not-a-real-key');
Deno.env.set('MAILGUN_API_KEY', 'test-only-not-a-real-key');
Deno.env.set('MAILGUN_DOMAIN', 'mail.internal-secret.test');
Deno.env.set('APP_URL', 'https://claritypledge.com');
Deno.env.set('IP_HASH_SECRET', 'internal-secret-test-salt');

Deno.env.delete('INTERNAL_FN_SECRET');
const unset = captureStdServe();
await import('./index.ts?secret=unset');

Deno.env.set('INTERNAL_FN_SECRET', '');
const empty = captureStdServe();
await import('./index.ts?secret=empty');

// The function builds its clients per request, and each client starts background timers.
const opts = { sanitizeOps: false, sanitizeResources: false };

const AGREEMENT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

async function statusFor(server: CapturedServer, headers: Record<string, string>): Promise<number> {
  const real = globalThis.fetch;
  globalThis.fetch = (() => Promise.reject(new Error('no outbound request is expected'))) as typeof fetch;
  try {
    const res = await server.dispatch(new Request('http://send-agreement-emails.test/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      // The one action the internal entrance is allowed: if it opened, this would not be a 401.
      body: JSON.stringify({ action: 'accepted', agreementId: AGREEMENT }),
    }));
    await res.body?.cancel();
    return res.status;
  } finally {
    globalThis.fetch = real;
  }
}

const NOTHING_TO_MATCH: Record<string, string>[] = [
  {},
  { 'x-internal-secret': '' },
  { 'x-internal-secret': 'undefined' },
  { 'x-internal-secret': 'null' },
  { 'x-internal-secret': 'anything' },
];

for (const [state, server] of [['unset', unset], ['set to nothing', empty]] as const) {
  Deno.test(`INTERNAL_FN_SECRET ${state}: the internal entrance admits nobody`, opts, async () => {
    for (const headers of NOTHING_TO_MATCH) {
      assertEquals(await statusFor(server, headers), 401, JSON.stringify(headers));
    }
  });
}
