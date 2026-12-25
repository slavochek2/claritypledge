// Shared CORS helper for all edge functions.
// See docs/technical/edge-functions.md for usage.

import { isDevOrigin } from './dev-origins.ts';
import { isProdProject } from './nonprod-image-guard.ts';

// Dev origins are an exact set, defined by the allocator in scripts/lib/worktree-port.mjs (devOrigins())
// and generated into ./dev-origins.ts, because edge functions cannot import scripts/. Regenerate with
// `node scripts/lib/worktree-port.mjs --dev-origins-ts > supabase/functions/_shared/dev-origins.ts`;
// src/tests/p1705-dev-origins.test.ts fails on any difference, and
// src/tests/inbox205-cors-dev-ports.test.ts checks every allocator origin is accepted here.
// Project-prefixed: claritypledge-<hash>, claritypledge-git-<branch>-<team>-<id>, claritypledge-git-staging.
// Narrows, does not close: Vercel subdomains are first-come, so another account's
// "claritypledge-x" project would still match. No Allow-Credentials is sent, so
// a matching origin gains no cookie-authenticated access.
const VERCEL_PREVIEW_RE = /^https:\/\/claritypledge(-[a-z0-9-]+)?\.vercel\.app$/;
const PROD_ORIGIN = 'https://claritypledge.com';
// P1738: the store app's test build opens the site from its own test host, a separate Vercel project pointed at TEST.
// Accepted only where this function knows its project address and it is not prod (an absent address refuses it), so a
// test build wrongly pointed at prod still fails at CORS instead of talking to prod (review round 1).
const APP_TEST_ORIGIN = 'https://app-test.claritypledge.com';
// The staging deployment's one fixed address, which runs against TEST. Exact, and accepted as a return address
// only on a test server, like the host above; every other preview deployment is matched by name pattern alone
// and is not exact.
const STAGING_ORIGIN = 'https://claritypledge-git-staging.vercel.app';

/** True when this function knows its project address and it is not prod. Outside Deno (the site imports this file)
 *  there is no address, so false; an address that does not parse is false too. Deliberately not link-base.ts's check: importing it here would make every function
 *  reach the mail-link rule and blind P1691's guard. */
function isTestServer(): boolean {
  try {
    const url = (globalThis as { Deno?: { env: { get(k: string): string | undefined } } }).Deno?.env.get('SUPABASE_URL');
    if (!url || isProdProject(url)) return false;
    const { protocol } = new URL(url);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false; // no permission to read the address, or an address that does not parse: unknown, and unknown refuses
  }
}

/** The request's Origin header as sent, or ''. For a function with its own exact allowlist (P1762 demo-login). */
export function requestOrigin(req: Request): string {
  return req.headers.get('Origin') ?? '';
}

/**
 * The request's Origin when it is exactly one of our own addresses (prod; the store app's test host or the staging
 * host, each on a test server only; a generated dev origin); otherwise prod. No name pattern: use this, not
 * resolveAllowedOrigin, wherever the origin becomes an address a person is sent to.
 */
export function resolveExactOrigin(req: Request): string {
  const origin = req.headers.get('Origin') ?? '';
  if (origin === PROD_ORIGIN) return origin;
  if (origin === APP_TEST_ORIGIN && isTestServer()) return origin;
  if (origin === STAGING_ORIGIN && isTestServer()) return origin;
  if (isDevOrigin(origin)) return origin;
  return PROD_ORIGIN;
}

/** The origin to answer in CORS headers: the exact addresses above, plus preview deployments by name pattern. */
export function resolveAllowedOrigin(req: Request): string {
  const origin = req.headers.get('Origin') ?? '';
  if (VERCEL_PREVIEW_RE.test(origin)) return origin;
  return resolveExactOrigin(req);
}

export function buildCorsHeaders(req: Request): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': resolveAllowedOrigin(req),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}
