/**
 * @file chat-calls.ts
 * @description P1711 D1, D15-D20: a chat's call, as the client sees it. One row per call in `chat_calls`, written only by
 * the server; members read it under row-level security. The row reaches the tab three ways: the chat's realtime channel
 * (`subscribeToChat` hands every chat_calls INSERT/UPDATE to `emitChatCall`), a read when a chat is opened, and
 * `chat_calls_mine()` (D20), read on subscribe, on each resync and for a call event the tab does not know. No client polls.
 *
 * A direct call (D15) has a `ringUntil`: it rings until answered, declined, cancelled or past that deadline, and nobody
 * connects to the engine before the answer. A group or event call has none.
 */
import { supabase } from '@/lib/supabase';
import { readBreakout, type Breakout } from '@/lib/calls/breakout';

/** Why the server ended a call. The first four are D4's; the rest are a direct call's (D15). */
export type ChatCallEndReason =
  | 'hour' | 'alone' | 'empty' | 'budget'
  | 'declined' | 'cancelled' | 'missed' | 'busy' | 'hung_up';

export interface ChatCall {
  id: string;
  conversationId: string;
  startedAt: string;
  endsAt: string;
  endedAt: string | null;
  endReason: ChatCallEndReason | null;
  /** The caller (direct) or the starter (group); null once that account is erased. */
  startedBy: string | null;
  video: boolean;
  /** The server's deadline for an answer; null for group and event calls, so "is this a direct call" reads it. */
  ringUntil: string | null;
  /** The first time a device of the person called reported ringing ("Ringing…" for the caller). */
  rangAt: string | null;
  answeredAt: string | null;
  /** Connected people, as the sweep last counted them (D25); null before its first count. */
  people: number | null;
  /** P1908: the call's breakout rooms, open or closed; null when it never had any. */
  breakout?: Breakout | null;
}

export interface ChatCallRow {
  id: string;
  /** Null once the chat was deleted (P1711 r3); members can no longer read such a row, but a late event still ends it. */
  conversation_id: string | null;
  started_at: string;
  ends_at: string;
  ended_at: string | null;
  end_reason: string | null;
  // D15. Optional so a row from before the migration (or a test fixture) still maps.
  started_by?: string | null;
  video?: boolean | null;
  ring_until?: string | null;
  rang_at?: string | null;
  answered_at?: string | null;
  people?: number | null;
  breakout?: unknown;
}

const REASONS: readonly ChatCallEndReason[] = [
  'hour', 'alone', 'empty', 'budget', 'declined', 'cancelled', 'missed', 'busy', 'hung_up',
];

export function mapChatCallRow(r: ChatCallRow & { conversation_id: string }): ChatCall {
  const reason = REASONS.includes(r.end_reason as ChatCallEndReason) ? (r.end_reason as ChatCallEndReason) : null;
  return {
    id: r.id,
    conversationId: r.conversation_id,
    startedAt: r.started_at,
    endsAt: r.ends_at,
    endedAt: r.ended_at,
    endReason: r.ended_at ? reason : null,
    startedBy: r.started_by ?? null,
    video: r.video === true,
    ringUntil: r.ring_until ?? null,
    rangAt: r.rang_at ?? null,
    answeredAt: r.answered_at ?? null,
    people: typeof r.people === 'number' ? r.people : null,
    ...(r.breakout ? { breakout: readBreakout(r.breakout) } : {}),
  };
}

/** A direct call that is still ringing: not ended, not answered. (The deadline is the caller's to measure, D19.) */
export function isRinging(call: ChatCall): boolean {
  return call.ringUntil !== null && call.endedAt === null && call.answeredAt === null;
}

const COLUMNS = 'id, conversation_id, started_at, ends_at, ended_at, end_reason, started_by, video, ring_until, rang_at, answered_at, people, breakout';

/** The chat's running call, or null (none, no access, or the read failed: no call control is the safe answer). */
/** The chat's running call, null when there is none, undefined when the read failed (unknown: callers keep what they had;
 *  P1777 review, Codex 2: a failed read must not read as "the call ended"). */
export async function getRunningCall(conversationId: string): Promise<ChatCall | null | undefined> {
  const { data, error } = await supabase
    .from('chat_calls')
    .select(COLUMNS)
    .eq('conversation_id', conversationId)
    .is('ended_at', null)
    .maybeSingle();
  if (error) {
    console.warn('[calls] running call read failed:', error.message);
    return undefined;
  }
  const row = data as ChatCallRow | null;
  return row?.conversation_id ? mapChatCallRow({ ...row, conversation_id: row.conversation_id }) : null;
}

/** One call by id (the end reason after the engine says the room was deleted, or after a read no longer returns it). Null
 *  when it cannot be read, including a request that throws, and quiet when this tab cancelled it. `signal` cancels it
 *  (P1711 review round 66, Codex 1; round 67, Gemini 1, as `getMyCalls`). */
export async function getCall(callId: string, signal?: AbortSignal): Promise<ChatCall | null> {
  try {
    const query = supabase.from('chat_calls').select(COLUMNS).eq('id', callId);
    const { data, error } = await (signal ? query.abortSignal(signal) : query).maybeSingle();
    if (error) {
      if (!signal?.aborted) console.warn('[calls] call read failed:', error.message);
      return null;
    }
    // A cancelled read returns nothing, even when its answer arrived (review round 68, Codex 3).
    if (signal?.aborted) return null;
    const row = data as ChatCallRow | null;
    return row?.conversation_id ? mapChatCallRow({ ...row, conversation_id: row.conversation_id }) : null;
  } catch (e) {
    if (!signal?.aborted) console.warn('[calls] call read failed:', e instanceof Error ? e.message : e);
    return null;
  }
}

/** May the signed-in person call in this chat (access, blocks, the chat's switch, the founder-only period)? Null when it
 *  could not be read, so the caller can try again (review round 15, Gemini 3). `signal` cancels it (round 19: a read
 *  past its deadline is not left open). */
export async function callOffered(conversationId: string, signal?: AbortSignal): Promise<boolean | null> {
  try {
    const query = supabase.rpc('chat_call_offered', { p_conversation: conversationId });
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    if (error) {
      console.warn('[calls] call offered read failed:', error.message);
      return null;
    }
    return data === true;
  } catch (e) {
    console.warn('[calls] call offered read failed:', e instanceof Error ? e.message : e);
    return null;
  }
}

// ── D16, D17, D20: the ring, the response and the person's calls ────────────────────────────────────────────────────

/** A call as the ring, respond and mine functions return it: the row plus the server's clock (D19). */
export interface CallState {
  call: ChatCall;
  /** server time minus this tab's time, in ms, measured when the answer arrived. */
  clockOffsetMs: number;
}

/** An incoming ringing call also carries who is calling (D20). */
export interface MineCall extends CallState {
  callerName: string | null;
  callerAvatarUrl: string | null;
}

/** What the ring returned: the call's status after it. `answered` is "both pressed Call" (D17); `busy` and `ended` arrive
 *  with the ended row. */
export type RingStatus = 'ringing' | 'answered' | 'busy' | 'ended';
export type RespondStatus = 'ringing' | 'answered' | 'ended';
export type RespondAction = 'ringing' | 'accept' | 'decline' | 'cancel' | 'expire' | 'hang_up';

/**
 * Why the server refused a ring or a response. The pass refusals keep their D8 names; the rest are D16/D17's:
 * `signed_out` (CC009, the session is gone), `refused` (CC010, not a direct chat member; 42501/55000), `not_offered`
 * (CC011, the other person is not offered calls), `not_yours` (CC020, a response this person may not make now).
 * `failed` is anything else, a network error included.
 */
export type RingRefusal =
  | 'signed_out' | 'refused' | 'not_offered' | 'not_yours' | 'not_open' | 'month_used' | 'sweep_down' | 'share_used'
  | 'too_many' | 'failed';

const RING_REFUSALS: Record<string, RingRefusal> = {
  CC001: 'not_open',
  CC002: 'month_used',
  CC003: 'sweep_down',
  CC006: 'share_used',
  CC007: 'too_many',
  CC009: 'signed_out',
  CC010: 'refused',
  CC011: 'not_offered',
  CC020: 'not_yours',
  '42501': 'refused',
  '55000': 'refused',
};

export function ringRefusalFrom(code: string | undefined): RingRefusal {
  return (code && RING_REFUSALS[code]) || 'failed';
}

interface StateJson {
  call_id?: unknown; conversation_id?: unknown; started_at?: unknown; ends_at?: unknown; ended_at?: unknown;
  end_reason?: unknown; started_by?: unknown; video?: unknown; ring_until?: unknown; rang_at?: unknown;
  answered_at?: unknown; people?: unknown; server_now?: unknown; status?: unknown;
  caller_name?: unknown; caller_avatar_url?: unknown;
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** Maps one state object; null when it is not a call this tab can place (no id, or the chat is gone). */
export function mapCallState(j: StateJson, receivedAt: number = Date.now()): CallState | null {
  const id = str(j.call_id);
  const conversationId = str(j.conversation_id);
  const startedAt = str(j.started_at);
  const endsAt = str(j.ends_at);
  if (!id || !conversationId || !startedAt || !endsAt) return null;
  const serverNow = Date.parse(str(j.server_now) ?? '');
  return {
    call: mapChatCallRow({
      id, conversation_id: conversationId, started_at: startedAt, ends_at: endsAt, ended_at: str(j.ended_at),
      end_reason: str(j.end_reason), started_by: str(j.started_by), video: j.video === true,
      ring_until: str(j.ring_until), rang_at: str(j.rang_at), answered_at: str(j.answered_at),
      people: typeof j.people === 'number' ? j.people : null,
    }),
    clockOffsetMs: Number.isFinite(serverNow) ? serverNow - receivedAt : 0,
  };
}

export type RingResult =
  | { ok: true; status: RingStatus; state: CallState; answeredHere?: boolean }
  /** P1805 S3: `retryAfterS` only on `too_many`, when the server said how long until a ring is let through again. */
  | { ok: false; reason: RingRefusal; retryAfterS?: number };

/** P1805 S3: the longest wait the server can name (the 15-minute unanswered-ring window, plus its one second), rounded
 *  up to an hour so a later widening of the windows still reads. Anything longer is treated as no time given. */
const MAX_RETRY_S = 3600;

/** P1805 S3: the CC007 detail is a whole number of seconds, at least 1. Anything else (an older server sends none) is
 *  undefined, and the screen falls back to today's message with Close. */
export function retrySecondsFrom(detail: unknown): number | undefined {
  if (typeof detail !== 'string' || !/^[1-9]\d{0,6}$/.test(detail)) return undefined;
  const s = Number(detail);
  return s <= MAX_RETRY_S ? s : undefined;
}

function ringRefused(error: { code?: string; details?: unknown }): RingResult {
  const reason = ringRefusalFrom(error.code);
  const retryAfterS = reason === 'too_many' ? retrySecondsFrom(error.details) : undefined;
  return retryAfterS === undefined ? { ok: false, reason } : { ok: false, reason, retryAfterS };
}

/** Review round 5j (Opus N3, Codex 2): an "answered" ring reply was answered BY that request (both pressed Call, D17)
 *  exactly when its `answered_at` equals its `server_now`: the server stamps both from the one transaction's now().
 *  A call answered before (on another device of mine, D8) has an earlier stamp, from another transaction. */
function answeredByRequest(j: StateJson): boolean {
  const at = str(j.answered_at);
  return !!at && at === str(j.server_now);
}

/** D17: rings the other person of a direct chat. Creates no room and no pass. */
export async function ringCall(conversationId: string, video: boolean): Promise<RingResult> {
  try {
    const { data, error } = await supabase.rpc('chat_call_ring', { p_conversation: conversationId, p_video: video });
    if (error) return ringRefused(error);
    const j = (data ?? {}) as StateJson;
    const state = mapCallState(j);
    const status = str(j.status) as RingStatus | null;
    if (!state || !status) return { ok: false, reason: 'failed' };
    return { ok: true, status, state, answeredHere: status === 'answered' && answeredByRequest(j) };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

export type RespondResult =
  | { ok: true; status: RespondStatus; state: CallState }
  | { ok: false; reason: RingRefusal };

/** P1787: Stay pressed in the alone check of an event meeting. False when there is no running call of mine there. */
export async function stillHere(conversationId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('chat_call_still_here', { p_conversation: conversationId });
  if (error) throw error;
  return data === true;
}

/** D16: one response to a direct call. A request that lost a race still gets the winning state back. */
export async function respondCall(callId: string, action: RespondAction): Promise<RespondResult> {
  try {
    const { data, error } = await supabase.rpc('chat_call_respond', { p_call: callId, p_action: action });
    if (error) return { ok: false, reason: ringRefusalFrom(error.code) };
    const j = (data ?? {}) as StateJson;
    const state = mapCallState(j);
    const status = str(j.status) as RespondStatus | null;
    if (!state || !status) return { ok: false, reason: 'failed' };
    return { ok: true, status, state };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/**
 * D22: a response sent while the page closes (`cancel` from a caller still ringing). supabase-js cannot set `keepalive`,
 * so this is the plain REST call with the token the tab already holds; it is fire-and-forget, and the deadline ends the
 * call if it never arrives.
 */
export function respondCallOnUnload(callId: string, action: RespondAction, accessToken: string): Promise<unknown> {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!url || !key) return Promise.resolve();
  try {
    // Review round 5h (Opus F3): the request is returned, so a sign-out can wait for it (bounded) before the server
    // deletes the login session it is sent from. A page close never waits.
    return fetch(`${url}/rest/v1/rpc/chat_call_respond`, {
      method: 'POST',
      keepalive: true,
      headers: { apikey: key, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_call: callId, p_action: action }),
    }).catch(() => undefined);
  } catch {
    // The page is going away; the server's deadline ends the call.
    return Promise.resolve();
  }
}

/** D20: every unended call in my chats that I may see; null when the read failed (kept as "unknown", not "none"). */
export async function getMyCalls(signal?: AbortSignal): Promise<MineCall[] | null> {
  try {
    // `signal` cancels it, so a read past its deadline is not left open (review round 57, Codex 3).
    const query = supabase.rpc('chat_calls_mine');
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    // A read this tab cancelled is not a failure worth a warning (review round 58, Codex 3, Gemini 2).
    if (error) {
      if (!signal?.aborted) console.warn('[calls] my calls read failed:', error.message);
      return null;
    }
    // A cancelled read returns nothing, even when its answer arrived, as `getCall` (review round 69, Gemini 2).
    if (signal?.aborted) return null;
    const receivedAt = Date.now();
    const j = (data ?? {}) as { calls?: unknown; server_now?: unknown };
    if (!Array.isArray(j.calls)) return null;
    const out: MineCall[] = [];
    for (const raw of j.calls as StateJson[]) {
      const state = mapCallState({ ...raw, server_now: raw.server_now ?? j.server_now }, receivedAt);
      if (state) out.push({ ...state, callerName: str(raw.caller_name), callerAvatarUrl: str(raw.caller_avatar_url) });
    }
    return out;
  } catch (e) {
    if (!signal?.aborted) console.warn('[calls] my calls read failed:', e instanceof Error ? e.message : e);
    return null;
  }
}

// The chat channel's call events, for whoever listens (the call provider). Module-level, because the chat provider
// owns the channel and is at its size limit: it does not need to know calls exist.
const listeners = new Set<(call: ChatCall) => void>();
const goneListeners = new Set<(callId: string) => void>();
const resyncListeners = new Set<() => void>();

export function onChatCall(listener: (call: ChatCall) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** D20: a call whose chat was deleted (its row's chat is null). It ends locally: a ringing card must not ring on. */
export function onChatCallGone(listener: (callId: string) => void): () => void {
  goneListeners.add(listener);
  return () => {
    goneListeners.delete(listener);
  };
}

/** D20: the chat channel (re)subscribed, so events may have been missed: re-read. */
export function onChatResync(listener: () => void): () => void {
  resyncListeners.add(listener);
  return () => {
    resyncListeners.delete(listener);
  };
}

/** Called by the chat channel for every chat_calls INSERT or UPDATE it delivers. */
export function emitChatCall(row: ChatCallRow): void {
  if (!row.conversation_id) {
    goneListeners.forEach((l) => l(row.id));
    return;
  }
  const call = mapChatCallRow({ ...row, conversation_id: row.conversation_id });
  listeners.forEach((l) => l(call));
}

/** Called by the chat channel each time it subscribes (first time and every reconnect). */
export function emitChatResync(): void {
  resyncListeners.forEach((l) => l());
}
