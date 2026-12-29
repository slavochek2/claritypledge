// P1738 Part B: the push sender. The database's chat_calls trigger posts { kind, call } here (pg_net, after commit).
// 'ring': mint the call's ring token, store only its hash, and send a high-priority data message to every live phone of
// the person called. 'stop': send the same phones a stop message, so the call screen gives way to a visible notice.
// Who may ring, and every outcome, is P1711's (D9); this file adds delivery only. A failed send never fails the ring.
//
// P1812 adds the same two for browsers (Web Push), and a third kind, 'messages': claim what is due and push it.
// P1930 sends those to the Android app's phones too, when the app says it shows them.
// A browser never gets the lock-screen ring token. Browser pushes run beside the phones' and never delay or fail them.
//
// Everything here is testable with fakes; index.ts holds env, the database client, Firebase and the VAPID keys.
import { secretMatches } from '../_shared/secret-matches.ts';
import { shownName } from '../_shared/message-alert-email.ts';
import { fill, languagesOf, pushWords } from '../_shared/push-words.ts';
import { devicesOf, messages, noDashes, type WebDeps, type WebDevice, webFanOut, type WebSendOpts } from './web.ts';

export { messageCopy, type SendOutcome, type WebDevice, type WebSendOpts } from './web.ts';

export interface PushConfig {
  /** The shared secret the database trigger sends as x-push-secret (vault chat_call_push_secret). */
  secret: string;
  /** This project's own origin (SUPABASE_URL): its public avatars bucket is the one storage host a photo may come from. */
  ownOrigin?: string;
}

export interface PushDeps extends WebDeps {
  config: PushConfig | null;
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

/** A name: trimmed, at most 60 characters; empty when there is none, and then the phone says "Someone" in its own language. */
export function nameGiven(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
}

const wordsFor = async (deps: PushDeps, person: string) => pushWords((await languagesOf(deps.rpc, [person]))[person]);

/** Only browsers wait for the reader's language: a phone writes its own words. */
async function toBrowsers(deps: PushDeps, devices: WebDevice[], payload: () => Promise<object>, opts: WebSendOpts) {
  if (!devices.length) return webFanOut(deps, []);
  const made = await payload();
  return webFanOut(deps, devices.map((device) => ({ device, payload: made, opts })));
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
  web?: unknown; // absent on an old database
}

interface StopRow {
  call_id: string;
  conversation_id: string;
  callee: string;
  caller_name: unknown;
  reason: string;
  tokens: unknown;
  web?: unknown;
  web_unnamed?: unknown;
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

/** The answer to a ring or a stop: web counts only when browsers were asked. */
function pushSummary(phones: number, sent: number, web: number, webSent: number) {
  return web ? { phones, sent, web, webSent } : { phones, sent };
}

export async function ring(deps: PushDeps, callId: string): Promise<{ phones: number; sent: number; web?: number; webSent?: number } | null> {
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
    caller: nameGiven(row.caller_name),
    photo: photoUrl(row.caller_photo, deps.config?.ownOrigin ?? ''),
    video: row.video === true ? '1' : '0',
    until: String(until),
    now: String(now),
    token,
  };
  // Browsers get their own payload: no ring token (it unlocks answering from a lock screen, for the app only).
  const devices = deps.web ? devicesOf(row.web) : [];
  const webPayload = async () => {
    const words = await wordsFor(deps, row.callee);
    return {
      type: 'ring',
      call: row.call_id,
      conv: row.conversation_id,
      title: fill(words.ringTitle, { name: shownName(nameGiven(row.caller_name), words) }), // a brand-like name never speaks as us
      body: words.ringBody,
      url: `/chats/c/${row.conversation_id}`,
    };
  };
  const [r, w] = await Promise.all([
    fanOut(deps, tokens, data, ttl),
    toBrowsers(deps, devices, webPayload, { ttlSeconds: ttl, urgency: 'high', topic: noDashes(row.call_id) }),
  ]);
  // One line per ring; refusals and ids of people are never logged, tokens never.
  deps.log(`call-push ring: phones=${tokens.length} sent=${r.sent} failed=${r.failed} dropped=${r.dropped}` +
    (devices.length ? ` web=${devices.length} webSent=${w.sent} webFailed=${w.failed} webDropped=${w.dropped}` : ''));
  return pushSummary(tokens.length, r.sent, devices.length, w.sent);
}

export async function stop(deps: PushDeps, callId: string): Promise<{ phones: number; sent: number; web?: number; webSent?: number } | null> {
  const row = (await deps.rpc('chat_call_push_stop', { p_call: callId })) as StopRow | null;
  if (!row) return null;
  const tokens = tokensOf(row.tokens);
  const data: Record<string, string> = {
    type: 'stop',
    call: row.call_id,
    conv: row.conversation_id,
    for: row.callee,
    caller: nameGiven(row.caller_name),
    reason: row.reason === 'answered' || row.reason === 'declined' ? row.reason : 'missed',
  };
  const devices = deps.web ? devicesOf(row.web) : [];
  const unnamed = row.web_unnamed === true; // blocked since it rang: the ending names nobody
  const webPayload = async () => {
    const words = await wordsFor(deps, row.callee);
    return {
      type: 'stop',
      call: row.call_id,
      conv: row.conversation_id,
      reason: unnamed ? 'ended' : data.reason,
      title: unnamed ? words.endedTitle
        : data.reason === 'answered' ? words.answeredTitle
        : data.reason === 'declined' ? words.declinedTitle
        : fill(words.missedTitle, { name: shownName(nameGiven(row.caller_name), words) }),
      body: '',
      url: `/chats/c/${row.conversation_id}`,
    };
  };
  const [r, w] = await Promise.all([
    fanOut(deps, tokens, data, STOP_TTL_SECONDS),
    toBrowsers(deps, devices, webPayload, { ttlSeconds: STOP_TTL_SECONDS, urgency: 'high', topic: noDashes(row.call_id) }),
  ]);
  if (r.failed > 0 || r.dropped > 0 || w.failed > 0 || w.dropped > 0) {
    deps.log(`call-push stop: phones=${tokens.length} sent=${r.sent} failed=${r.failed} dropped=${r.dropped}` +
      (devices.length ? ` web=${devices.length} webSent=${w.sent} webFailed=${w.failed} webDropped=${w.dropped}` : ''));
  }
  return pushSummary(tokens.length, r.sent, devices.length, w.sent);
}

const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function answerMessages(deps: PushDeps): Promise<Response> {
  // Before any database call: message_push_claim marks messages as pushed, so claiming with no sender would lose them.
  if (!deps.web) return reply(503, { error: 'web_not_configured' });
  if (deps.web.ready && !(await deps.web.ready())) {
    deps.log('call-push messages: VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not one pair, nothing claimed');
    return reply(503, { error: 'web_keys' });
  }
  try {
    return reply(200, { ok: true, ...(await messages(deps)) });
  } catch (err) {
    deps.log(`call-push messages: failed (${err instanceof Error ? err.name : typeof err})`);
    return reply(500, { error: 'failed' });
  }
}

export async function handlePush(req: Request, deps: PushDeps): Promise<Response> {
  if (req.method !== 'POST') return reply(405, { error: 'method' });
  if (!deps.config) return reply(503, { error: 'not_configured' });
  if (!secretMatches(req.headers.get('x-push-secret') ?? '', deps.config.secret)) return reply(401, { error: 'secret' });
  let body: { kind?: unknown; call?: unknown } | null;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'body' });
  }
  const { kind, call } = body ?? {};
  if (kind === 'messages') return await answerMessages(deps);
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
