# Edge Functions

Supabase edge functions live in `supabase/functions/`. Each function has its own `index.ts` entry point.

## CORS

All edge functions must use the shared CORS helper. Never declare a local `corsHeaders` constant:

```ts
// ✅ Correct
import { buildCorsHeaders } from '../_shared/cors.ts';

Deno.serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  // ...
});

// ❌ Wrong — breaks on any worktree that isn't on the env var port
const ALLOWED_ORIGIN = Deno.env.get('ALLOWED_ORIGIN') ?? 'https://claritypledge.com';
const corsHeaders = { 'Access-Control-Allow-Origin': ALLOWED_ORIGIN, ... };
```

The helper (`supabase/functions/_shared/cors.ts`) accepts any recognized origin per-request: the dev ports of every worktree slot (generated into `_shared/dev-origins.ts`), Vercel preview URLs, and prod. The pre-commit check enforces this pattern — a function that declares a local `corsHeaders` object without importing `buildCorsHeaders` will be blocked.

**An origin that becomes a link is a different question from CORS.** `resolveAllowedOrigin` is for CORS headers. Where the origin becomes an address a person is sent to (a return URL, a redirect), use `resolveExactOrigin` from the same file: prod, the test app host or the staging host on a test server, or a generated dev origin, otherwise prod. Other preview deployments are matched by name only and get prod. Links in mail take their base from `_shared/link-base.ts`.

**A request value is compared with a configured secret only through `secretMatches`** (`_shared/secret-matches.ts`): equal-time, and an unset secret matches nothing. `src/tests/p1914-edge-secret-compare.test.ts` fails on a plain `===`/`!==` against a secret-named value.

## Shared modules

Place shared utilities in `supabase/functions/_shared/`. Import via relative path:

```ts
import { buildCorsHeaders } from '../_shared/cors.ts';
```

## Rate-limiting anonymous mail / account creation (P1225)

A function an anonymous caller can make send mail, or create an auth user, uses
`_shared/mail-rate-limit.ts`: `reserveMailSlot(..., 'ip', ipLimitKey(...))` before its first
lookup, every check that can reject the request without an account lookup, then
`reserveMailSlot(..., 'target', targetLimitKey(...))`, and only then the account lookup,
`createUser`, `generateLink` or send. Return `mailLimitResponse(result, cors)` when it is non-null
(429 + `Retry-After`, or a generic 500 — the limiter fails closed). Keys are salted hashes
(`IP_HASH_SECRET`); the decision is made on database time by the service-role-only
`reserve_mail_rate_slot` over `mail_rate_limits`. Limits: `SIGNIN_MAIL_LIMITS` (founder decision
2026-10-14). Both buckets return the same body, so a refusal says nothing about whether the address
has an account. Wired today: `request-letter-response-signin`.

## Imports

Use `https://esm.sh/<pkg>@<version>` for npm packages or `https://deno.land/...` for Deno-native libs. `npm:` specifiers fail the local `deno check` in pre-commit (no deno.json/node_modules in this repo), even though they deploy fine.
