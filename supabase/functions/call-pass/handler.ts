/**
 * P1688: request handler for call-pass, separated from the Deno.serve wiring so every gate can be exercised with fakes
 * (handler.test.ts). index.ts owns env, clients and the database calls.
 *
 * Body: { conversationId }. Nothing else is read: a room name or display name in the body is ignored.
 * Order of gates, every one failing closed:
 *   method → env (503) → Bearer JWT resolves to a user (401) → body is a conversation id (400) →
 *   the DATABASE says this user may join that chat's call (403) → profile name read (500 on error) → token.
 * Any thrown error from a dependency is a 500 with no detail; a refusal never says whether the chat exists.
 * The pass is never logged.
 */
import { bearerUserId } from '../_shared/bearer.ts';
import { mintCallToken } from './token.ts';

export type CallEnv = 'test' | 'live';

export interface CallConfig {
  apiKey: string;
  apiSecret: string;
  url: string;
  callEnv: CallEnv;
}

export type JoinCheck = 'ok' | 'refused';

export interface HandlerDeps {
  corsHeaders: Record<string, string>;
  /** null when any secret is missing or CALL_ENV is not `test` or `live`. */
  config: CallConfig | null;
  getUserId: (token: string) => Promise<string | null>;
  /** Database: may this user join this chat's call. 'refused' for any refusal; THROW for anything else (fail closed). */
  checkJoin: (userId: string, conversationId: string) => Promise<JoinCheck>;
  /** The display name held in the database for this user; null when there is none. Throws on error. */
  getDisplayName: (userId: string) => Promise<string | null>;
  /** Unix seconds. */
  now: () => number;
}

/**
 * Turns the database check's error into the handler's answer. Only an absent error is a yes, and only the two
 * known refusal codes are a refusal (42501: not a member, blocked or no such chat; 55000: the chat's switch is
 * off). Everything else, an error with no code included, throws, so the handler fails closed with a 500.
 */
export function joinCheckFromError(error: { code?: string } | null | undefined): JoinCheck {
  if (error === null || error === undefined) return 'ok';
  if (error.code === '42501' || error.code === '55000') return 'refused';
  throw named('JoinCheckError');
}

/** An error whose NAME says which step failed. The name is the only part the handler logs. */
export function named(name: string): Error {
  return Object.assign(new Error(name), { name });
}

/**
 * Reads at most `limit` bytes of a request body. Returns null when the body is larger, whether or
 * not it declared a length: a streamed body carries no Content-Length to check.
 */
export async function readCapped(req: Request, limit: number): Promise<string | null> {
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(all);
}

const MAX_BODY_BYTES = 1024;
const UUID_RE =/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function callRoomName(env: CallEnv, conversationId: string): string {
  return `${env}-chat-${conversationId.toLowerCase()}`;
}

export async function handleCallPass(req: Request, deps: HandlerDeps): Promise<Response> {
  const headers = { ...deps.corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers });

  if (req.method === 'OPTIONS') return new Response('ok', { status: 200, headers: deps.corsHeaders });
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });

  const config = deps.config;
  if (!config) return reply(503, { error: 'unavailable' });

  try {
    const userId = await bearerUserId(req, deps.getUserId);
    if (!userId) return reply(401, { error: 'signed_out' });

    // A valid body is about 60 bytes. A declared large one is refused unread; an undeclared
    // (streamed) one is read only up to the cap.
    if (Number(req.headers.get('content-length') ?? '0') > MAX_BODY_BYTES) return reply(400, { error: 'bad_request' });
    const raw = await readCapped(req, MAX_BODY_BYTES);
    if (raw === null) return reply(400, { error: 'bad_request' });
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return reply(400, { error: 'bad_request' });
    }
    const conversationId = (body as { conversationId?: unknown } | null)?.conversationId;
    if (typeof conversationId !== 'string' || !UUID_RE.test(conversationId)) return reply(400, { error: 'bad_request' });

    if ((await deps.checkJoin(userId, conversationId)) !== 'ok') return reply(403, { error: 'refused' });

    const name = await deps.getDisplayName(userId);
    const token = await mintCallToken({
      apiKey: config.apiKey,
      apiSecret: config.apiSecret,
      identity: userId,
      name,
      room: callRoomName(config.callEnv, conversationId),
      now: deps.now(),
    });
    return reply(200, { token, url: config.url });
  } catch (err) {
    // Only the error's type is logged, so an outage can be told from a code bug. Its message is
    // never logged or returned: it can carry a chat id or a secret-bearing string.
    console.error('[call-pass] failed:', err instanceof Error ? err.name : typeof err);
    return reply(500, { error: 'failed' });
  }
}
