import { createClient } from '@supabase/supabase-js';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { handleCallPass, joinCheckFromError, named, type CallConfig, type CallEnv, type JoinCheck } from './handler.ts';

// ── Entry point ──────────────────────────────────────────────────────────────
// P1688: hands out a LiveKit call pass. Everything testable lives in handler.ts / token.ts; this file is env, clients
// and the database calls. Who may join is decided by the DATABASE (chat_call_check_join: the post rule plus the chat's
// switch); no copy of that rule lives here.
//
// Secrets (registered per P834): LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_URL, CALL_ENV (`test` or `live`).

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const LIVEKIT_API_KEY = Deno.env.get('LIVEKIT_API_KEY') ?? '';
const LIVEKIT_API_SECRET = Deno.env.get('LIVEKIT_API_SECRET') ?? '';
const LIVEKIT_URL = Deno.env.get('LIVEKIT_URL') ?? '';
const CALL_ENV = Deno.env.get('CALL_ENV') ?? '';

const config: CallConfig | null =
  SUPABASE_URL && SUPABASE_ANON_KEY && SUPABASE_SERVICE_ROLE_KEY && LIVEKIT_API_KEY && LIVEKIT_API_SECRET && LIVEKIT_URL &&
  (CALL_ENV === 'test' || CALL_ENV === 'live')
    ? { apiKey: LIVEKIT_API_KEY, apiSecret: LIVEKIT_API_SECRET, url: LIVEKIT_URL, callEnv: CALL_ENV as CallEnv }
    : null;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ServiceClient = ReturnType<typeof createClient<any>>;
let serviceClient: ServiceClient | null = null;
// Built on first use, never at load: createClient throws on an empty key, and a server with a
// missing setting must still answer OPTIONS and the 503 instead of failing to start.
const service = (): ServiceClient =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (serviceClient ??= createClient<any>(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } }));

let anonClient: ReturnType<typeof createClient> | null = null;
// One client for every request, holding no session and running no refresh timer.
const anon = (): ReturnType<typeof createClient> =>
  (anonClient ??= createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } }));

Deno.serve((req: Request) =>
  handleCallPass(req, {
    corsHeaders: buildCorsHeaders(req),
    config,
    now: () => Math.floor(Date.now() / 1000),

    getUserId: async (token) => {
      const { data: { user }, error } = await anon().auth.getUser(token);
      return error || !user ? null : user.id;
    },

    // 42501: not a member, blocked, or no such chat (one message for all three). 55000: the chat's switch is off.
    // Anything else (transport, unknown error) throws, and the handler answers 500.
    checkJoin: async (userId, conversationId): Promise<JoinCheck> => {
      const { error } = await service().rpc('chat_call_check_join', { p_uid: userId, p_conversation: conversationId });
      return joinCheckFromError(error);
    },

    getDisplayName: async (userId) => {
      const { data, error } = await service().from('profiles').select('name').eq('id', userId).maybeSingle();
      if (error) throw named('ProfileReadError');
      return (data?.name as string | null | undefined) ?? null;
    },
  })
);
