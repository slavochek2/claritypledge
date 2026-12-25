// Deno test: run with
//   deno test --frozen --config supabase/functions/stripe-checkout/deno.json --allow-env supabase/functions/stripe-checkout/index.test.ts
//
// Rule under test: the addresses a buyer is returned to after checkout are on one of our own
// exact addresses. The request's origin is used only when it is the production site, the store
// app's test host on a test server, or one of the generated development origins; any other
// origin, including one that only matches a name pattern, gets the production site.
//
// Every request goes through the function's real index.ts (handler.test.ts covers the handler
// with the origin handed in, so it cannot see where the origin comes from). The auth server, the
// database and the payment provider are answered in memory; the form sent to the provider is
// recorded. No deploy and no network: the test runs without network permission.
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';

type Handler = (req: Request) => Response | Promise<Response>;

const PROD_PROJECT = 'https://besjtuodziykmjidubzw.supabase.co';
// The project address a function sees inside a self-hosted or local stack.
const TEST_STACK = 'http://kong:8000';
const PROD_SITE = 'https://claritypledge.com';
const BUYER = '11111111-1111-4111-8111-111111111111';
// What the page shows and the provider charges in these tests; the amounts themselves are not under test.
const MONTH_CENTS = 1000;
const YEAR_CENTS = 10000;

Deno.env.set('SUPABASE_URL', PROD_PROJECT);
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-only-not-a-real-key');
Deno.env.set('SUPABASE_ANON_KEY', 'test-only-not-a-real-key');
Deno.env.set('STRIPE_SECRET_KEY', 'test-only-not-a-real-key');
Deno.env.set('STRIPE_PRICE_MONTHLY', 'price_month_fixture');
Deno.env.set('STRIPE_PRICE_YEARLY', 'price_year_fixture');

let posted: URLSearchParams[] = [];

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** In-memory stand-in for the auth server, the plan table and the payment provider. */
async function backend(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const req = input instanceof Request ? input : new Request(String(input), init);
  const url = new URL(req.url);
  if (url.origin === 'https://api.stripe.com' && url.pathname === '/v1/checkout/sessions' && req.method === 'POST') {
    posted.push(new URLSearchParams(await req.text()));
    return jsonRes({ id: 'cs_fixture', url: 'https://checkout.stripe.com/c/pay/cs_fixture' });
  }
  // The handler compares the price the page showed with the one the provider would charge (P1894).
  if (url.origin === 'https://api.stripe.com' && url.pathname.startsWith('/v1/prices/') && req.method === 'GET') {
    const year = url.pathname.endsWith('/price_year_fixture');
    return jsonRes({
      id: year ? 'price_year_fixture' : 'price_month_fixture', active: true, currency: 'usd', tax_behavior: 'exclusive',
      unit_amount: year ? YEAR_CENTS : MONTH_CENTS, recurring: { interval: year ? 'year' : 'month', interval_count: 1 },
    });
  }
  if (url.origin === PROD_PROJECT && url.pathname === '/auth/v1/user') {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (token !== 'buyer-token') return jsonRes({ code: 401, msg: 'invalid token' }, 401);
    return jsonRes({ id: BUYER, aud: 'authenticated', role: 'authenticated', email: 'buyer@fixture.claritypledge.com', is_anonymous: false });
  }
  if (url.origin === PROD_PROJECT && url.pathname === '/rest/v1/user_plans' && req.method === 'GET') {
    // No plan row: not on Premium, no earlier customer.
    return (req.headers.get('Accept') ?? '').includes('application/vnd.pgrst.object+json')
      ? jsonRes({ code: 'PGRST116', details: 'The result contains 0 rows', message: 'JSON object requested, multiple (or no) rows returned' }, 406)
      : jsonRes([]);
  }
  throw new Error(`unexpected request in a test: ${req.method} ${url.origin}${url.pathname}`);
}

function swapServe(value: unknown) {
  Object.defineProperty(Deno, 'serve', { configurable: true, writable: true, value });
}

const realServe = Deno.serve;
let captured: Handler | null = null;
swapServe((h: Handler) => {
  captured = h;
  return { finished: Promise.resolve(), shutdown: () => Promise.resolve(), ref() {}, unref() {}, addr: { transport: 'tcp', hostname: '0.0.0.0', port: 0 } };
});
await import('./index.ts');
swapServe(realServe);
if (typeof captured !== 'function') throw new Error('index.ts did not register a handler with Deno.serve');
const handler = captured as Handler;

// The function's clients start background timers.
const opts = { sanitizeOps: false, sanitizeResources: false };

/** One checkout request from a page at `origin`; the return addresses the provider was given, and the CORS answer. */
async function checkout(origin: string | null, period: 'month' | 'year' = 'month') {
  posted = [];
  const real = globalThis.fetch;
  globalThis.fetch = backend as typeof fetch;
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Authorization: 'Bearer buyer-token' };
    if (origin) headers.Origin = origin;
    const res = await handler(new Request('http://stripe-checkout.test/', { method: 'POST', headers, body: JSON.stringify({ period, amount: period === 'year' ? YEAR_CENTS : MONTH_CENTS, currency: 'usd' }) }));
    await res.body?.cancel();
    return {
      status: res.status,
      allowOrigin: res.headers.get('Access-Control-Allow-Origin'),
      success: posted[0]?.get('success_url') ?? null,
      cancel: posted[0]?.get('cancel_url') ?? null,
    };
  } finally {
    globalThis.fetch = real;
  }
}

/** Runs `run` as the function would on a self-hosted test server. */
async function onTestServer<T>(run: () => Promise<T>): Promise<T> {
  Deno.env.set('SUPABASE_URL', TEST_STACK);
  try {
    return await run();
  } finally {
    Deno.env.set('SUPABASE_URL', PROD_PROJECT);
  }
}

// ── the legitimate callers return to where they started ───────────────────────

Deno.test('a buyer on the production site returns to the production site', opts, async () => {
  const month = await checkout(PROD_SITE);
  assertEquals(month.status, 200);
  assertEquals(month.success, `${PROD_SITE}/pricing?subscribed=1&period=monthly`);
  assertEquals(month.cancel, `${PROD_SITE}/pricing?period=monthly`);
  const year = await checkout(PROD_SITE, 'year');
  assertEquals(year.cancel, `${PROD_SITE}/pricing?period=yearly`);
});

Deno.test('a buyer on a development origin returns to that origin', opts, async () => {
  for (const dev of ['http://localhost:5001', 'http://localhost:5300']) {
    const got = await checkout(dev);
    assertEquals(got.status, 200);
    assertEquals(got.success, `${dev}/pricing?subscribed=1&period=monthly`);
    assertEquals(got.cancel, `${dev}/pricing?period=monthly`);
    assertEquals(got.allowOrigin, dev);
  }
});

Deno.test('the store app\'s test host returns to itself on a test server only', opts, async () => {
  const appTest = 'https://app-test.claritypledge.com';
  const onTest = await onTestServer(() => checkout(appTest));
  assertEquals(onTest.success, `${appTest}/pricing?subscribed=1&period=monthly`);
  const onProd = await checkout(appTest);
  assertEquals(onProd.success, `${PROD_SITE}/pricing?subscribed=1&period=monthly`);
});

Deno.test('the staging host returns to itself on a test server only', opts, async () => {
  const staging = 'https://claritypledge-git-staging.vercel.app';
  const onTest = await onTestServer(() => checkout(staging, 'year'));
  assertEquals(onTest.status, 200);
  assertEquals(onTest.success, `${staging}/pricing?subscribed=1&period=yearly`);
  assertEquals(onTest.cancel, `${staging}/pricing?period=yearly`);
  assertEquals(onTest.allowOrigin, staging);
  const onProd = await checkout(staging);
  assertEquals(onProd.status, 200);
  assertEquals(onProd.success, `${PROD_SITE}/pricing?subscribed=1&period=monthly`);
  assertEquals(onProd.cancel, `${PROD_SITE}/pricing?period=monthly`);
  assertEquals(onProd.allowOrigin, staging, 'the page still gets its CORS answer');
});

// ── an origin that only matches a name pattern is not a return address ────────

Deno.test('an origin accepted by name pattern alone is answered for CORS and never used as a return address', opts, async () => {
  for (const origin of [
    'https://claritypledge-abc123.vercel.app',
    'https://claritypledge-git-some-branch-some-team.vercel.app',
    'https://claritypledge-git-staging-x.vercel.app',
    'https://claritypledge-x.vercel.app',
  ]) {
    for (const run of [() => checkout(origin), () => onTestServer(() => checkout(origin, 'year'))]) {
      const got = await run();
      assertEquals(got.status, 200, origin);
      assertEquals(got.allowOrigin, origin, 'the page still gets its CORS answer');
      assertEquals(new URL(got.success ?? '').origin, PROD_SITE, origin);
      assertEquals(new URL(got.cancel ?? '').origin, PROD_SITE, origin);
    }
  }
});

Deno.test('an unknown or missing origin returns to the production site', opts, async () => {
  for (const origin of ['https://elsewhere.example.com', 'http://localhost:5001.elsewhere.example.com', 'http://localhost:80', null]) {
    const got = await checkout(origin);
    assertEquals(got.status, 200, String(origin));
    assertEquals(got.success, `${PROD_SITE}/pricing?subscribed=1&period=monthly`, String(origin));
    assertEquals(got.cancel, `${PROD_SITE}/pricing?period=monthly`, String(origin));
  }
});
