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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

    let body: unknown;
    try {
      body = await req.json();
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
  } catch {
    // Nothing from the error is logged or returned: it can carry a chat id or a secret-bearing message.
    return reply(500, { error: 'failed' });
  }
}
