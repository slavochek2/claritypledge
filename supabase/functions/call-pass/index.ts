import { createClient } from '@supabase/supabase-js';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { handleCallPass, named, refusalFromError, type CallConfig, type CallEnv, type IssuedPass } from './handler.ts';
import { makeEngine } from './engine.ts';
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

/** The engine's cap per room (D3), matching the database's 8-person rule; the empty timeout is the engine's default. */
const ROOM_CAP = 8;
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
    issuePass: async (userId, conversationId, sessionId): Promise<IssuedPass> => {
      const { data, error } = await service().rpc('chat_call_issue_pass', {
        p_uid: userId,
        p_conversation: conversationId,
        p_session: sessionId,
      });
      if (error) return { kind: 'refused', reason: refusalFromError(error) };
      const callId = (data as { call_id?: unknown } | null)?.call_id;
      const passId = Number((data as { pass_id?: unknown } | null)?.pass_id);
      const endsAt = Date.parse(String((data as { ends_at?: unknown } | null)?.ends_at ?? ''));
      if (typeof callId !== 'string' || !Number.isFinite(endsAt) || !Number.isSafeInteger(passId)) {
        throw named('PassShapeError');
      }
      const rawRoomCap = (data as { room_cap?: unknown } | null)?.room_cap;
      const roomCap = typeof rawRoomCap === 'number' && Number.isSafeInteger(rawRoomCap) && rawRoomCap > 0
        ? rawRoomCap
        : undefined;
      // P1787: an event meeting's latest possible end; absent (null) for every other call.
      const latest = Date.parse(String((data as { meeting_latest_end?: unknown } | null)?.meeting_latest_end ?? ''));
      const meetingLatestEnd = Number.isFinite(latest) ? Math.floor(latest / 1000) : undefined;
      // P1822: the end of this person's grace in a Free host's call; null for everyone else.
      const grace = Date.parse(String((data as { grace_until?: unknown } | null)?.grace_until ?? ''));
      const graceUntil = Number.isFinite(grace) ? Math.floor(grace / 1000) : undefined;
      return { kind: 'ok', passId, callId, endsAt: Math.floor(endsAt / 1000), roomCap, meetingLatestEnd, graceUntil };
    },

    refundPass: async (passId, userId) => {
      const { error } = await service().rpc('chat_call_refund_pass', { p_pass: passId, p_uid: userId });
      if (error) throw named('RefundError');
    },

    ensureRoom: async (room, roomCap) => {
      if (!engine) throw named('EngineMissing');
      await engine.createRoom(room, roomCap ?? ROOM_CAP, ROOM_EMPTY_TIMEOUT_SECONDS);
    },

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
