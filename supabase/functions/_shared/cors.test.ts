// Deno test: run with `deno test --config supabase/functions/deno.json supabase/functions/_shared/cors.test.ts`
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { buildCorsHeaders, resolveAllowedOrigin, resolveExactOrigin } from './cors.ts';

function makeReq(origin: string): Request {
  return new Request('https://example.com', {
    headers: origin ? { Origin: origin } : {},
  });
}

Deno.test('prod origin reflects back', () => {
  assertEquals(resolveAllowedOrigin(makeReq('https://claritypledge.com')), 'https://claritypledge.com');
});

Deno.test('w0 localhost:5001 reflects back', () => {
  assertEquals(resolveAllowedOrigin(makeReq('http://localhost:5001')), 'http://localhost:5001');
});

Deno.test('w1 localhost:5100 reflects back', () => {
  assertEquals(resolveAllowedOrigin(makeReq('http://localhost:5100')), 'http://localhost:5100');
});

Deno.test('w2 localhost:5200 reflects back', () => {
  assertEquals(resolveAllowedOrigin(makeReq('http://localhost:5200')), 'http://localhost:5200');
});

Deno.test('w3 localhost:5300 reflects back', () => {
  assertEquals(resolveAllowedOrigin(makeReq('http://localhost:5300')), 'http://localhost:5300');
});

Deno.test('Vercel preview URL reflects back', () => {
  const preview = 'https://claritypledge-abc123.vercel.app';
  assertEquals(resolveAllowedOrigin(makeReq(preview)), preview);
});

Deno.test('Vercel branch preview with team suffix reflects back', () => {
  const o = 'https://claritypledge-git-feature-p1-slavas-projects-42f2b5c0.vercel.app';
  assertEquals(resolveAllowedOrigin(makeReq(o)), o);
});

Deno.test('Vercel staging branch alias reflects back', () => {
  const o = 'https://claritypledge-git-staging.vercel.app';
  assertEquals(resolveAllowedOrigin(makeReq(o)), o);
});

Deno.test('foreign *.vercel.app origins are rejected', () => {
  for (const o of ['https://evil.vercel.app', 'https://notclaritypledge-x.vercel.app', 'https://evil.vercel.app.attacker.com']) {
    assertEquals(resolveAllowedOrigin(makeReq(o)), 'https://claritypledge.com');
  }
});

Deno.test('unknown origin returns prod default', () => {
  const result = resolveAllowedOrigin(makeReq('https://evil.example.com'));
  assertEquals(result, 'https://claritypledge.com');
});

Deno.test('missing Origin header returns prod default', () => {
  const result = resolveAllowedOrigin(makeReq(''));
  assertEquals(result, 'https://claritypledge.com');
});

function withSupabaseUrl(url: string | undefined, run: () => void) {
  const before = Deno.env.get('SUPABASE_URL');
  if (url === undefined) Deno.env.delete('SUPABASE_URL'); else Deno.env.set('SUPABASE_URL', url);
  try { run(); } finally {
    if (before === undefined) Deno.env.delete('SUPABASE_URL'); else Deno.env.set('SUPABASE_URL', before);
  }
}

Deno.test('P1738: the store app test host reflects back on the self-hosted TEST server; a look-alike does not', () => {
  withSupabaseUrl('https://136-85-1-126.sslip.io', () => {
    assertEquals(resolveAllowedOrigin(makeReq('https://app-test.claritypledge.com')), 'https://app-test.claritypledge.com');
    assertEquals(resolveAllowedOrigin(makeReq('https://app-test.claritypledge.com.evil.example')), 'https://claritypledge.com');
    assertEquals(resolveAllowedOrigin(makeReq('http://app-test.claritypledge.com')), 'https://claritypledge.com');
    assertEquals(resolveAllowedOrigin(makeReq('https://x.app-test.claritypledge.com')), 'https://claritypledge.com');
  });
});

Deno.test('P1738: prod, and a server whose address is unknown, refuse the store app test host (review round 1)', () => {
  for (const url of ['https://besjtuodziykmjidubzw.supabase.co', undefined, '', 'not a url', 'httpfoo://136-85-1-126.sslip.io']) {
    withSupabaseUrl(url, () => {
      assertEquals(resolveAllowedOrigin(makeReq('https://app-test.claritypledge.com')), 'https://claritypledge.com');
    });
  }
});

Deno.test('no origin is ever granted credentials', () => {
  assertEquals('Access-Control-Allow-Credentials' in buildCorsHeaders(makeReq('https://claritypledge.com')), false);
});

// resolveExactOrigin: for an origin that becomes an address a person is sent to. Exact addresses only.

Deno.test('exact origin: prod and the generated dev origins reflect back', () => {
  for (const o of ['https://claritypledge.com', 'http://localhost:5001', 'http://localhost:5300']) {
    assertEquals(resolveExactOrigin(makeReq(o)), o);
  }
});

Deno.test('exact origin: an origin accepted for CORS by name pattern alone is not exact', () => {
  for (const o of [
    'https://claritypledge-abc123.vercel.app',
    'https://claritypledge-git-feature-p1-slavas-projects-42f2b5c0.vercel.app',
    'https://claritypledge-git-staging.vercel.app',
    'https://claritypledge.vercel.app',
  ]) {
    assertEquals(resolveAllowedOrigin(makeReq(o)), o, 'still answered for CORS');
    assertEquals(resolveExactOrigin(makeReq(o)), 'https://claritypledge.com');
  }
});

Deno.test('exact origin: unknown, look-alike and missing origins get prod', () => {
  for (const o of ['https://evil.example.com', 'https://claritypledge.com.evil.example.com', 'http://localhost:80', 'http://localhost:5001/', '']) {
    assertEquals(resolveExactOrigin(makeReq(o)), 'https://claritypledge.com');
  }
});

Deno.test('exact origin: the staging host is exact on a test server only', () => {
  const staging = 'https://claritypledge-git-staging.vercel.app';
  for (const testServer of ['https://136-85-1-126.sslip.io', 'http://kong:8000']) {
    withSupabaseUrl(testServer, () => {
      assertEquals(resolveExactOrigin(makeReq(staging)), staging, testServer);
    });
  }
  for (const url of ['https://besjtuodziykmjidubzw.supabase.co', undefined, '', 'not a url']) {
    withSupabaseUrl(url, () => {
      assertEquals(resolveExactOrigin(makeReq(staging)), 'https://claritypledge.com', String(url));
      assertEquals(resolveAllowedOrigin(makeReq(staging)), staging, 'still answered for CORS');
    });
  }
});

Deno.test('exact origin: an address that only resembles the staging host is not exact, on any server', () => {
  for (const url of ['https://136-85-1-126.sslip.io', 'https://besjtuodziykmjidubzw.supabase.co']) {
    withSupabaseUrl(url, () => {
      for (const o of [
        'https://claritypledge-git-staging-x.vercel.app',
        'https://claritypledge-x.vercel.app',
        'https://claritypledge-git-staging.vercel.app.elsewhere.example.com',
        'http://claritypledge-git-staging.vercel.app',
        'https://claritypledge-git-staging.vercel.app/',
        'https://x.claritypledge-git-staging.vercel.app',
        'https://claritypledge-abc123.vercel.app',
      ]) {
        assertEquals(resolveExactOrigin(makeReq(o)), 'https://claritypledge.com', `${o} on ${url}`);
      }
    });
  }
});
