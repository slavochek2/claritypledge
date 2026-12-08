// P1738 Part B: the push sender. The database's chat_calls trigger posts { kind, call } here (pg_net, after commit).
// 'ring': mint the call's ring token, store only its hash, and send a high-priority data message to every live phone of
// the person called. 'stop': send the same phones a stop message, so the call screen gives way to a visible notice.
// Who may ring, and every outcome, is P1711's (D9); this file adds delivery only. A failed send never fails the ring.
//
// Everything here is testable with fakes; index.ts holds env, the database client and Firebase.
import { secretMatches } from '../_shared/secret-matches.ts';

export interface PushConfig {
  /** The shared secret the database trigger sends as x-push-secret (vault chat_call_push_secret). */
  secret: string;
  /** This project's own origin (SUPABASE_URL): its public avatars bucket is the one storage host a photo may come from. */
  ownOrigin?: string;
}

export type SendOutcome = 'sent' | 'unregistered' | 'failed';

export interface PushDeps {
  config: PushConfig | null;
  /** Service-role RPC. Throws on error. */
  rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown>;
  /** One Firebase message to one phone. Never throws. */
  send: (token: string, data: Record<string, string>, ttlSeconds: number) => Promise<SendOutcome>;
  /** 32 random bytes. */
  randomBytes: () => Uint8Array;
  sha256: (text: string) => Promise<Uint8Array>;
  log: (line: string) => void;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** How long Firebase keeps an undelivered stop: a phone that comes back online still learns the call was missed. */
export const STOP_TTL_SECONDS = 600;

export function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Display name: trimmed, at most 60 characters, never empty. */
export function displayName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  return s ? s.slice(0, 60) : 'Someone';
}

/**
 * Exactly where profile photos come from: Google sign-in, our public media bucket, and this project's avatars bucket.
 * The phone fetches the photo unasked, so a broader rule (any `*.supabase.co`, any bucket) would let a caller point it at
 * a server they run and learn the callee's IP address when the phone rings (security review).
 */
function photoSourceAllowed(u: URL, ownOrigin: string): boolean {
  if (u.hostname === 'lh3.googleusercontent.com') return true;
  if (u.hostname === 'storage.googleapis.com') return u.pathname.startsWith('/claritypledge-story-images/');
  return !!ownOrigin && u.origin === ownOrigin && u.pathname.startsWith('/storage/v1/object/public/avatars/');
}

export function photoUrl(raw: unknown, ownOrigin = ''): string {
  if (typeof raw !== 'string' || raw.length > 500) return '';
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && photoSourceAllowed(u, ownOrigin) ? u.toString() : '';
  } catch {
    return '';
  }
}

function tokensOf(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === 'string' && t.length > 0) : [];
}

interface RingRow {
  call_id: string;
  conversation_id: string;
  callee: string;
  caller_name: unknown;
  caller_photo: unknown;
  video: unknown;
  ring_until: string;
  server_now: string;
  tokens: unknown;
}

interface StopRow {
  call_id: string;
  conversation_id: string;
  callee: string;
  caller_name: unknown;
  reason: string;
  tokens: unknown;
}

async function fanOut(deps: PushDeps, tokens: string[], data: Record<string, string>, ttl: number) {
  let sent = 0;
  let failed = 0;
  let dropped = 0;
  for (const token of tokens) {
    const out = await deps.send(token, data, ttl);
    if (out === 'sent') sent++;
    else if (out === 'unregistered') {
      dropped++;
      try {
        await deps.rpc('chat_call_push_drop', { p_token: token });
      } catch {
        // the next send finds it unregistered again
      }
    } else failed++;
  }
  return { sent, failed, dropped };
}

export async function ring(deps: PushDeps, callId: string): Promise<{ phones: number; sent: number } | null> {
  const token = base64url(deps.randomBytes());
  const hash = await deps.sha256(token);
  const row = (await deps.rpc('chat_call_push_ring', { p_call: callId, p_token_hash: '\\x' + hex(hash) })) as RingRow | null;
  if (!row) return null; // no longer ringing, not a direct call, or already rung
  const tokens = tokensOf(row.tokens);
  const until = Date.parse(row.ring_until);
  const now = Date.parse(row.server_now);
  const ttl = Math.max(1, Math.floor((until - now) / 1000));
  const data: Record<string, string> = {
    type: 'ring',
    call: row.call_id,
    conv: row.conversation_id,
    for: row.callee,
    caller: displayName(row.caller_name),
    photo: photoUrl(row.caller_photo, deps.config?.ownOrigin ?? ''),
    video: row.video === true ? '1' : '0',
    until: String(until),
    now: String(now),
    token,
  };
  const r = await fanOut(deps, tokens, data, ttl);
  // One line per ring; refusals and ids of people are never logged, tokens never.
  deps.log(`call-push ring: phones=${tokens.length} sent=${r.sent} failed=${r.failed} dropped=${r.dropped}`);
  return { phones: tokens.length, sent: r.sent };
}

export async function stop(deps: PushDeps, callId: string): Promise<{ phones: number; sent: number } | null> {
  const row = (await deps.rpc('chat_call_push_stop', { p_call: callId })) as StopRow | null;
  if (!row) return null;
  const tokens = tokensOf(row.tokens);
  const data: Record<string, string> = {
    type: 'stop',
    call: row.call_id,
    conv: row.conversation_id,
    for: row.callee,
    caller: displayName(row.caller_name),
    reason: row.reason === 'answered' || row.reason === 'declined' ? row.reason : 'missed',
  };
  const r = await fanOut(deps, tokens, data, STOP_TTL_SECONDS);
  if (r.failed > 0 || r.dropped > 0) {
    deps.log(`call-push stop: phones=${tokens.length} sent=${r.sent} failed=${r.failed} dropped=${r.dropped}`);
  }
  return { phones: tokens.length, sent: r.sent };
}

export async function handlePush(req: Request, deps: PushDeps): Promise<Response> {
  const reply = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (req.method !== 'POST') return reply(405, { error: 'method' });
  if (!deps.config) return reply(503, { error: 'not_configured' });
  if (!secretMatches(req.headers.get('x-push-secret') ?? '', deps.config.secret)) return reply(401, { error: 'secret' });
  let body: { kind?: unknown; call?: unknown };
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'body' });
  }
  const { kind, call } = body;
  if ((kind !== 'ring' && kind !== 'stop') || typeof call !== 'string' || !UUID.test(call)) return reply(400, { error: 'body' });
  try {
    const out = kind === 'ring' ? await ring(deps, call) : await stop(deps, call);
    return reply(200, out ? { ok: true, ...out } : { ok: true, skipped: true });
  } catch (err) {
    // Only the error's type: a message can carry an id or a key.
    deps.log(`call-push ${kind}: failed (${err instanceof Error ? err.name : typeof err})`);
    return reply(500, { error: 'failed' });
  }
}
