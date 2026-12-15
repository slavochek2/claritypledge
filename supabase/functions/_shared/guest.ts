/**
 * P1809: a held account (a guest in a meeting) is a real signed-in user with `is_anonymous === true`. Edge functions work with the
 * service role after checking the token, so database rules do not protect them: every function that accepts a user token calls this
 * guard right after the caller is verified and before any work, cost or write, unless the meeting itself needs the guest
 * (supabase/functions/_shared/guest-allow-list.ts says which, and why). Two forms: members-only-serve.ts refuses before the function
 * runs, from the token's own claim; isHeldAccount / denyHeldAccount decide from the user the auth server returned.
 * Pure of Deno and esm.sh imports, so vitest loads it.
 */

type Cors = Record<string, string>;

/** The hint the database puts on every refusal of a held account (`_held_gate` and the table rules). */
export const GUEST_HINT = 'p1809_guest';

/** True when the VERIFIED user object is a held account. Missing user is not a held account (the caller's own 401 path handles it). */
export function isHeldAccount(user: { is_anonymous?: boolean | null } | null | undefined): boolean {
  return user?.is_anonymous === true;
}

/** 403 { error: 'guest_not_allowed' }. */
export function guestNotAllowed(cors: Cors): Response {
  return new Response(JSON.stringify({ error: 'guest_not_allowed' }), {
    status: 403,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors },
  });
}

/**
 * Wrapper step for a function entry point: reads the Bearer token, asks the auth server who it belongs to (`getUser`), and answers
 * 403 guest_not_allowed when that user is a held account. Returns null for everything else (no token, an invalid token, a normal
 * account), so the function's own 401 and its own work go on unchanged.
 */
export async function denyHeldAccount(
  req: Request,
  cors: Cors,
  getUser: (token: string) => Promise<{ is_anonymous?: boolean | null } | null>,
): Promise<Response | null> {
  const header = req.headers.get('Authorization');
  if (!header?.startsWith('Bearer ')) return null;
  const user = await getUser(header.slice('Bearer '.length));
  return isHeldAccount(user) ? guestNotAllowed(cors) : null;
}

/**
 * Does the request's token SAY it belongs to a held account? Read without checking the signature, so it may only ever be used to
 * REFUSE: a forged "guest" claim refuses the forger, and a real guest's token cannot drop the claim without breaking its signature,
 * which the function's own `auth.getUser` then rejects.
 */
export function claimsHeldAccount(req: Request): boolean {
  const payload = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').split('.')[1];
  if (!payload) return false;
  try {
    const b64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '='))) as { is_anonymous?: unknown } | null;
    return claims?.is_anonymous === true;
  } catch {
    return false;
  }
}
