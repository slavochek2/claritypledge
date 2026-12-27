import { createClient } from '@supabase/supabase-js';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { handleCallPass, named, refusalFromError, type CallConfig, type CallEnv, type HostActResult, type IssuedPass } from './handler.ts';
import { makeEngine } from './engine.ts';
import { passFrom } from './pass-row.ts';
import type { SweepBegin, SweepCallOutcome } from './sweep.ts';

// ── Entry point ──────────────────────────────────────────────────────────────
// P1688, P1711: hands out a call pass and runs the scheduled sweep. Everything testable lives in handler.ts, sweep.ts,
// engine.ts and token.ts; this file is env, clients and the database calls. Who may join, and every limit, is decided
// by the DATABASE (chat_call_issue_pass, which calls chat_call_check_join); no copy of those rules lives here.
//
// Secrets (registered per P834): LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_URL, CALL_ENV (`test` or `live`),
// CALL_CRON_SECRET (the scheduler's header; the same value is in the database vault as chat_call_cron_secret).

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const LIVEKIT_API_KEY = Deno.env.get('LIVEKIT_API_KEY') ?? '';
const LIVEKIT_API_SECRET = Deno.env.get('LIVEKIT_API_SECRET') ?? '';
const LIVEKIT_URL = Deno.env.get('LIVEKIT_URL') ?? '';
const CALL_ENV = Deno.env.get('CALL_ENV') ?? '';
const CALL_CRON_SECRET = Deno.env.get('CALL_CRON_SECRET') ?? '';

/** The engine's cap per room (D3), used only when the database names none, matching its 14 (P1892); the empty timeout is the engine's default. */
const ROOM_CAP = 14;
const ROOM_EMPTY_TIMEOUT_SECONDS = 300;

const config: CallConfig | null =
  SUPABASE_URL && SUPABASE_ANON_KEY && SUPABASE_SERVICE_ROLE_KEY && LIVEKIT_API_KEY && LIVEKIT_API_SECRET && LIVEKIT_URL &&
  CALL_CRON_SECRET.length >= 32 && (CALL_ENV === 'test' || CALL_ENV === 'live')
    ? { apiKey: LIVEKIT_API_KEY, apiSecret: LIVEKIT_API_SECRET, url: LIVEKIT_URL, callEnv: CALL_ENV as CallEnv, cronSecret: CALL_CRON_SECRET }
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

const now = () => Math.floor(Date.now() / 1000);
const engine = config ? makeEngine({ apiKey: config.apiKey, apiSecret: config.apiSecret, url: config.url }, now) : null;

async function rpc<T>(fn: string, args: Record<string, unknown>, errName: string): Promise<T> {
  const { data, error } = await service().rpc(fn, args);
  if (error) throw named(errName);
  return data as T;
}

Deno.serve((req: Request) =>
  handleCallPass(req, {
    corsHeaders: buildCorsHeaders(req),
    config,
    now,

    getUserId: async (token) => {
      const { data: { user }, error } = await anon().auth.getUser(token);
      return error || !user ? null : user.id;
    },

    // A known refusal code is an answer; anything else (transport, unknown error) throws, and the handler answers 500.
    issuePass: async (userId, conversationId, sessionId, room, missed): Promise<IssuedPass> => {
      const { data, error } = await service().rpc(missed ? 'chat_call_issue_pass_missed' : 'chat_call_issue_pass', {
        p_uid: userId,
        p_conversation: conversationId,
        p_session: sessionId,
        // P1908: left out for the main call, so this function also runs before that migration.
        ...(room ? { p_room: room } : {}),
      });
      if (error) return { kind: 'refused', reason: refusalFromError(error) };
      return passFrom(data);
    },

    refundPass: async (passId, userId) => {
      const { error } = await service().rpc('chat_call_refund_pass', { p_pass: passId, p_uid: userId });
      if (error) throw named('RefundError');
    },

    ensureRoom: async (room, roomCap) => {
      if (!engine) throw named('EngineMissing');
      await engine.createRoom(room, roomCap ?? ROOM_CAP, ROOM_EMPTY_TIMEOUT_SECONDS);
    },

    // P1865: the database decides who is the host and writes a removal. 42501 and 22023 are answers; anything else throws.
    hostAct: async (userId, callId, action, target): Promise<HostActResult> => {
      const { data, error } = await service().rpc('chat_call_host_act', {
        p_uid: userId,
        p_call: callId,
        p_action: action,
        p_target: target,
      });
      if (error) {
        if (error.code === '42501') return { kind: 'refused' };
        if (error.code === '22023') return { kind: 'malformed' };
        throw named('HostActError');
      }
      const row = data as { guest?: unknown; rooms?: unknown } | null;
      return { kind: 'ok', guest: row?.guest === true, rooms: Array.isArray(row?.rooms) ? row.rooms.filter((r) => typeof r === 'string') : [] };
    },

    hostEngine: engine ?? undefined,

    shareAllowed: async (callId, userId) =>
      (await rpc<boolean | null>('chat_call_share_allowed', { p_call: callId, p_uid: userId }, 'ShareCheckError')) === true,

    getDisplayName: async (userId) => {
      const { data, error } = await service().from('profiles').select('name').eq('id', userId).maybeSingle();
      if (error) throw named('ProfileReadError');
      return (data?.name as string | null | undefined) ?? null;
    },

    sweep: engine
      ? {
        engine,
        begin: () => rpc<SweepBegin>('chat_call_sweep_begin', {}, 'SweepBeginError'),
        running: async (lease, ids) =>
          (await rpc<string[] | null>('chat_call_sweep_running', { p_lease: lease, p_ids: ids }, 'SweepRunningError')) ?? [],
        // Review round 19 (Codex 1): every running call of the run in one request (metered-services rule 1).
        sweepCalls: async (lease, calls) =>
          (await rpc<Record<string, SweepCallOutcome> | null>('chat_call_sweep_calls', { p_lease: lease, p_calls: calls }, 'SweepCallsError')) ?? {},
        // Round 19 (Codex 4): the success time the database wrote, or null when it recorded none.
        finish: async (lease, ok) =>
          (await rpc<string | null>('chat_call_sweep_complete', { p_lease: lease, p_ok: ok }, 'SweepFinishError')) !== null,
      }
      : undefined,
  })
);
