/**
 * P1762: the demo login Google's reviewers use. An email and a password in, a session out.
 *
 * The password is not an account password (accounts have none, private ruling 2026-10-17). It is a long
 * random secret, and only its keyed hash is stored, in public.demo_accounts. Order:
 *   origin check → per-IP limit (counts every try, before any lookup) → lookup → keyed hash compare
 *   (also for an unknown email, against a dummy) → switch on? → per-account limit → make a one-time token
 *   for the account's CURRENT email → redeem it here → same account? switch still on? → session out.
 * The one-time token never leaves this function. No sign-in email is sent to the account; ops gets an alert after a sign-in succeeds.
 *
 * Reachable without a caller identity, like check-login-email: the visitor has no session yet. The per-IP
 * limit and a 128-bit password stand in for the identity check.
 */
import { type BucketLimit, type RpcClient, ipLimitKey, reserveMailSlot, targetLimitKey } from '../_shared/mail-rate-limit.ts';
import { isDevOrigin } from '../_shared/dev-origins.ts';
import { requestOrigin } from '../_shared/cors.ts';

export const FUNCTION_NAME = 'demo-login';
/** Spec P1762: 10 tries in 15 minutes per address; 30 sign-ins an hour per account. */
export const DEMO_IP_LIMIT: BucketLimit = { limit: 10, windowSeconds: 15 * 60 };
export const DEMO_ACCOUNT_LIMIT: BucketLimit = { limit: 30, windowSeconds: 60 * 60 };

/** The site and the address the Android app loads (prod, then TEST). Nothing else may call it. */
export const ALLOWED_ORIGINS = ['https://claritypledge.com', 'https://app-test.claritypledge.com'];

export interface Session { access_token: string; refresh_token: string; expires_in?: number; user?: { id: string } }

export interface DemoLoginDeps {
  db: RpcClient;
  ipHashSecret: string;
  /** Keyed-hash secret. Missing means every sign-in is refused, after the same work. */
  demoKey: string | undefined;
  /** Makes a one-time sign-in token for an email; returns its hash, never sent anywhere. */
  makeToken: (email: string) => Promise<string | null>;
  /** Redeems it, returning the session. */
  redeem: (tokenHash: string) => Promise<Session | null>;
  /** Signs a session out everywhere. */
  signOut: (accessToken: string) => Promise<void>;
  /** Reads the account's current email by id from the sign-in system. */
  currentEmail: (userId: string) => Promise<string | null>;
  /** Tells the founder a demo sign-in happened (founder, 2026-12-05). A failure never blocks the sign-in. */
  notify?: (userId: string) => Promise<void>;
  /** Also accept localhost origins. Only for local runs; the deployed function leaves it off. */
  allowDevOrigins?: boolean;
}

/** How long a sign-in waits for the ops alert. */
export const ALERT_WAIT_MS = 3000;

const DUMMY_HASH = '0'.repeat(64);
const MAX = 254;

export function corsFor(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

export function originAllowed(origin: string, allowDev = false): boolean {
  return ALLOWED_ORIGINS.includes(origin) || (allowDev && isDevOrigin(origin));
}

export async function keyedHash(key: string, value: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Same time whatever the strings hold. */
export function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

interface Row { user_id: string; email: string; pw_hash: string; enabled: boolean }
type Reply = (status: number, body: unknown, extra?: Record<string, string>) => Response;

const REFUSED = { error: 'Wrong email or password.' };
const LATER = { error: 'Try again later.' };

async function readBody(req: Request): Promise<{ email: string; password: string } | null> {
  try {
    const { email, password } = (await req.json()) as { email?: unknown; password?: unknown };
    if (typeof email !== 'string' || typeof password !== 'string' || email.length > MAX || password.length > 200) return null;
    return { email: email.trim(), password: password.trim() };
  } catch {
    return null;
  }
}

async function lookup(deps: DemoLoginDeps, email: string): Promise<Row | null> {
  const { data, error } = await deps.db.rpc('demo_login_lookup', { p_email: email });
  if (error) throw new Error(`lookup failed: ${error.message}`); // an outage answers 503, never "wrong password"
  return Array.isArray(data) && data.length === 1 ? (data[0] as Row) : null;
}

/** The listed account whose password this is, or null. The same hash work for every case. */
async function checkPassword(deps: DemoLoginDeps, email: string, password: string): Promise<Row | null> {
  const row = await lookup(deps, email);
  const typed = await keyedHash(deps.demoKey ?? 'missing', password);
  const match = sameHash(typed, row?.pw_hash ?? DUMMY_HASH);
  return row && deps.demoKey && match && row.enabled ? row : null;
}

/** After the session exists: still the same listed account, and the switch still on? */
async function stillAllowed(deps: DemoLoginDeps, row: Row, current: string, session: Session): Promise<boolean> {
  if (session.user?.id !== row.user_id) return false;
  const again = await lookup(deps, current);
  const on = await deps.db.rpc('demo_login_enabled', {});
  // Same password hash too: a password changed during this sign-in must not let the old one through.
  return again?.user_id === row.user_id && again.pw_hash === row.pw_hash && !on.error && on.data === true;
}

/** Makes the session and returns it only if it may live; otherwise it is signed out before returning. */
async function issue(deps: DemoLoginDeps, row: Row, reply: Reply): Promise<Response> {
  const acct = await reserveMailSlot(deps.db, FUNCTION_NAME, 'target', await targetLimitKey(row.user_id, deps.ipHashSecret), DEMO_ACCOUNT_LIMIT);
  if (!acct.allowed) return 'unavailable' in acct ? reply(503, LATER) : reply(401, REFUSED);
  // The account's email as it is now, by id; never the typed one.
  const current = await deps.currentEmail(row.user_id);
  if (!current) return reply(401, REFUSED);
  const tokenHash = await deps.makeToken(current);
  if (!tokenHash) return reply(503, LATER);
  const session = await deps.redeem(tokenHash);
  if (!session?.access_token) return reply(503, LATER);
  let keep = false;
  try {
    keep = await stillAllowed(deps, row, current, session);
  } finally {
    // Switched off or taken off the list while this sign-in was under way, or any error: it must not survive.
    // A failed sign-out throws, and the caller answers 503.
    if (!keep) await deps.signOut(session.access_token);
  }
  if (!keep) return reply(401, REFUSED);
  console.log(`[${FUNCTION_NAME}] sign-in ${row.user_id}`);
  // At most ALERT_WAIT_MS: a slow mail server must not hold the reviewer's sign-in.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const sending = Promise.resolve(deps.notify?.(row.user_id));
    // A failure after the wait is still caught, so it cannot surface as an unhandled rejection.
    sending.catch((e) => console.error(`[${FUNCTION_NAME}] alert failed late:`, e instanceof Error ? e.message : 'unknown'));
    await Promise.race([sending, new Promise((_, no) => { timer = setTimeout(() => no(new Error('alert timed out')), ALERT_WAIT_MS); })]);
  } catch (e) {
    console.error(`[${FUNCTION_NAME}] alert failed:`, e instanceof Error ? e.message : 'unknown');
  }
  clearTimeout(timer);
  return reply(200, { access_token: session.access_token, refresh_token: session.refresh_token, expires_in: session.expires_in });
}

export function createHandler(deps: DemoLoginDeps) {
  return async (req: Request): Promise<Response> => {
    const origin = requestOrigin(req);
    if (!originAllowed(origin, deps.allowDevOrigins)) return new Response(null, { status: 403 });
    const cors = corsFor(origin);
    const reply: Reply = (status, body, extra = {}) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return reply(405, { error: 'Invalid request.' });
    const input = await readBody(req);
    if (!input) return reply(400, { error: 'Invalid request.' });

    try {
      // Counted before anything is looked up, so many tries at once cannot slip past.
      const slot = await reserveMailSlot(deps.db, FUNCTION_NAME, 'ip', await ipLimitKey(req, deps.ipHashSecret), DEMO_IP_LIMIT);
      if (!slot.allowed) {
        if ('unavailable' in slot) return reply(503, LATER);
        return reply(429, { error: 'Too many tries. Try again later.' }, { 'Retry-After': String(slot.retryAfterSeconds) });
      }
      const row = await checkPassword(deps, input.email, input.password);
      return row ? await issue(deps, row, reply) : reply(401, REFUSED);
    } catch (e) {
      console.error(`[${FUNCTION_NAME}] failed:`, e instanceof Error ? e.message : 'unknown');
      return reply(503, LATER);
    }
  };
}
