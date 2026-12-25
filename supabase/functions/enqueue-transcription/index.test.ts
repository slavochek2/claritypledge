// Deno test: run with
//   deno test --frozen --config supabase/functions/enqueue-transcription/deno.json --allow-env supabase/functions/enqueue-transcription/index.test.ts
//
// Rules under test:
//   1. Only a request carrying the configured webhook secret gets past the caller check; an unset
//      secret admits nobody.
//   2. When the token exchange fails, the error the function raises (which the runtime logs) names
//      the status only, never what the token endpoint answered.
//
// The requests go through the function's real index.ts; the handler it gives Deno.serve is
// captured. The token endpoint is answered in memory. No deploy and no network.
import { assert, assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';

type Handler = (req: Request) => Response | Promise<Response>;

// Made up for this run, so no secret-shaped value is written in this file.
const SECRET = `k${crypto.randomUUID()}${crypto.randomUUID()}`;
const JOB = '11111111-1111-4111-8111-111111111111';
// Stands for anything the token endpoint might put in an error answer.
const ENDPOINT_ANSWER = 'ENDPOINT-ANSWER-MARKER request details echoed here';

async function testSigningKeyPem(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  let binary = '';
  for (const b of der) binary += String.fromCharCode(b);
  const b64 = btoa(binary).replace(/(.{64})/g, '$1\n');
  return `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n`;
}

Deno.env.set('WEBHOOK_SECRET', SECRET);
Deno.env.set('GCP_ENQUEUER_SA_KEY', JSON.stringify({ client_email: 'enqueuer@example.com', private_key: await testSigningKeyPem() }));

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

let outbound: string[] = [];

/** One webhook call. The token endpoint answers `tokenStatus`; any other outbound request is refused. */
async function call(headers: Record<string, string>, body: unknown, tokenStatus = 400): Promise<Response> {
  outbound = [];
  const real = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    outbound.push(`${url.origin}${url.pathname}`);
    if (url.origin === 'https://oauth2.googleapis.com') return Promise.resolve(new Response(ENDPOINT_ANSWER, { status: tokenStatus }));
    return Promise.reject(new Error(`unexpected outbound request: ${url.origin}${url.pathname}`));
  }) as typeof fetch;
  try {
    return await handler(new Request('http://enqueue-transcription.test/', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
    }));
  } finally {
    globalThis.fetch = real;
  }
}

Deno.test('only the configured secret gets past the caller check', async () => {
  for (const headers of [
    {},
    { 'x-webhook-secret': 'not-the-secret' },
    { 'x-webhook-secret': SECRET.slice(0, -1) },
    { 'x-webhook-secret': `${SECRET}x` },
    { 'x-webhook-secret': SECRET.toUpperCase() },
    { Authorization: `Bearer ${SECRET}` },
  ] as Record<string, string>[]) {
    const res = await call(headers, { record: { id: JOB } });
    assertEquals(res.status, 401, JSON.stringify(headers));
    assertEquals(outbound, [], 'a refused caller reaches nothing');
  }
  // With the secret, the request reaches the body check (a malformed job id is answered 400).
  const ok = await call({ 'x-webhook-secret': SECRET }, { record: { id: 'not-a-job-id' } });
  assertEquals(ok.status, 400);
});

Deno.test('an unset secret admits nobody', async () => {
  Deno.env.delete('WEBHOOK_SECRET');
  try {
    assertEquals((await call({}, { record: { id: JOB } })).status, 401);
    assertEquals((await call({ 'x-webhook-secret': '' }, { record: { id: JOB } })).status, 401);
  } finally {
    Deno.env.set('WEBHOOK_SECRET', SECRET);
  }
});

Deno.test('a failed token exchange is reported by status, without the endpoint\'s answer', async () => {
  const err = await assertRejects(() => call({ 'x-webhook-secret': SECRET }, { record: { id: JOB } }, 400), Error);
  assertEquals(outbound, ['https://oauth2.googleapis.com/token']);
  assert(err.message.includes('400'), `the status is kept: ${err.message}`);
  assert(!err.message.includes('ENDPOINT-ANSWER-MARKER'), `the endpoint's answer is not carried: ${err.message}`);
});
