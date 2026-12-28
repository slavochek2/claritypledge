/**
 * P1688, P1711: request handler for call-pass, separated from the Deno.serve wiring so every gate can be exercised with
 * fakes (handler.test.ts, sweep.test.ts). index.ts owns env, clients and the database calls.
 *
 * Two modes, told apart by the body:
 *   { conversationId, room? }  a pass (P1908: `room` names a breakout room of the running call; without it, the main call). Gates, every one failing closed:
 *     method → env (503) → Bearer JWT resolves to a user and carries a login session (401) → body is a conversation id
 *     (400) → the DATABASE issues the pass or refuses with its own reason (403) → the engine room exists (500 on error)
 *     → profile name read (500 on error) → token for THIS call's room, valid 5 minutes or until the call's end.
 *   { mode: 'sweep' }   the scheduled sweep (sweep.ts). Only with the x-cron-secret header; anything else is a 401.
 * Any thrown error from a dependency is a 500 with no detail; a refusal never says whether the chat exists.
 * The pass is never logged.
 */
import { mintCallToken } from './token.ts';
import { runSweep, type SweepDeps } from './sweep.ts';
import { secretMatches } from '../_shared/secret-matches.ts';
import { isHostBody, parseHostRequest, runHostAction, type HostActFn, type HostEngineDeps } from './host-actions.ts';
export type { HostActResult, HostAction } from './host-actions.ts';
export { secretMatches };   // the equal-time check lives in _shared; kept here for this function's callers and tests

export type CallEnv = 'test' | 'live';

export interface CallConfig {
  apiKey: string;
  apiSecret: string;
  url: string;
  callEnv: CallEnv;
  /** The shared secret the scheduler sends; the sweep is refused without it. */
  cronSecret: string;
}

/** Why the database refused a pass. `refused` covers access, blocks and the chat's switch (one answer for all). */
export type PassRefusal =
  | 'refused'
  | 'not_open'
  | 'month_used'
  | 'sweep_down'
  | 'call_full'
  | 'busy'
  | 'share_used'
  | 'too_many'
  | 'call_over'
  // P1711 D18: a direct call's pass needs the call answered (CC012), and the first one from the answering session (CC013).
  | 'not_answered'
  | 'answered_elsewhere'
  // P1746: online_cp event meeting rooms.
  | 'meeting_cancelled'
  | 'meeting_not_open'
  // P1822: a Free host's call holds two; the third person's grace has run out.
  | 'upgrade_needed'
  // P1892: the host has no meeting hours left. `share_used` is the same limit told to the host.
  | 'host_hours_used'
  // P1865: the host removed this person from the call.
  | 'removed'
  // P1908: the breakout rooms are closed; or they are open and this one is not for this person (deleted, or the host's switch is off).
  | 'room_closed'
  | 'room_not_yours';

/** P1908: `room` is where this pass goes (null: the main call); `muted`: the host muted this person on their way here;
 *  `until` (unix seconds): when the rooms close, as set at this moment. `seat`: the number of this person's pass in this
 *  opening of the rooms (`session`), so a browser can tell its own pass from one another device took later. */
export interface PassBreakout { room: string | null; muted: boolean; until: number | null; session: string; seat: number }

export type IssuedPass =
  /** `meetingLatestEnd` (P1787, unix seconds): an event meeting's latest possible end; absent for any other call. */
  | { kind: 'ok'; passId: number; callId: string; endsAt: number; roomCap?: number; meetingLatestEnd?: number;
      /** P1822 (unix seconds): the end of this person's 5-minute grace in a Free host's call; absent when none applies. */
      graceUntil?: number;
      /** P1892: whole minutes of the host's own month left, when the call can outlast them; only ever sent to the host. */
      hostMinutesLeft?: number;
      /** P1908: present only while the call's breakout rooms are open. */
      breakout?: PassBreakout }
  | { kind: 'refused'; reason: PassRefusal };

export interface HandlerDeps {
  corsHeaders: Record<string, string>;
  /** null when any secret is missing or CALL_ENV is not `test` or `live`. */
  config: CallConfig | null;
  getUserId: (token: string) => Promise<string | null>;
  /** Database: issue a pass (starting the call if none runs) or refuse with a reason. THROW for anything else.
   *  `missed` (P1908): the main room, by its call's id, after a breakout room that could not be entered. */
  issuePass: (userId: string, conversationId: string, sessionId: string, room: string | null, missed: boolean) => Promise<IssuedPass>;
  /** Database: report a pass whose room, name or token failed; ends a call made only for it. The pass stays counted
   *  by the rate rule (P1711 r4). */
  refundPass: (passId: number, userId: string) => Promise<void>;
  /** Engine: make sure the call's room exists, with the call's cap. Throws on error. */
  ensureRoom: (room: string, roomCap?: number) => Promise<void>;
  /** P1780: may this person share their screen in this call (D3's size limit)? Throws on error; the pass is then
   *  issued without sharing. */
  shareAllowed?: (callId: string, userId: string) => Promise<boolean>;
  /** The display name held in the database for this user; null when there is none. Throws on error. */
  getDisplayName: (userId: string) => Promise<string | null>;
  /** Unix seconds. */
  now: () => number;
  /** The sweep's database and engine calls. Absent: the sweep mode answers 503. */
  sweep?: Omit<SweepDeps, 'roomPrefix'>;
  /** P1865: the database decides whether this user is the host of that running call, and writes a removal. THROW for
   *  anything but a refusal (42501) or a malformed request (22023). */
  hostAct?: HostActFn;
  /** P1865: the engine steps of the host controls. */
  hostEngine?: HostEngineDeps;
}

const REFUSALS: Record<string, PassRefusal> = {
  '42501': 'refused',
  '55000': 'refused',
  CC001: 'not_open',
  CC002: 'month_used',
  CC003: 'sweep_down',
  CC004: 'call_full',
  CC005: 'busy',
  CC006: 'share_used',
  CC007: 'too_many',
  CC008: 'call_over',
  CC012: 'not_answered',
  CC013: 'answered_elsewhere',
  CC014: 'meeting_cancelled',
  CC015: 'meeting_not_open',
  CC030: 'upgrade_needed',
  CC031: 'host_hours_used',
  CC040: 'room_closed',
  CC042: 'room_not_yours',
};

/**
 * Turns the pass function's error into a refusal. Only the known codes are refusals; everything else, an error with no
 * code included, throws, so the handler fails closed with a 500.
 */
export function refusalFromError(error: { code?: string; hint?: string | null }): PassRefusal {
  if (error.code === '42501' && error.hint === 'p1865_removed') return 'removed';
  const reason = error.code ? REFUSALS[error.code] : undefined;
  if (!reason) throw named('PassIssueError');
  return reason;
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
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One engine room per call (P1711): ending the room ends that call's passes, and the chat's id never reaches the vendor. */
export function callRoomName(env: CallEnv, callId: string): string {
  return `${env}-call-${callId.toLowerCase()}`;
}

export function callRoomPrefix(env: CallEnv): string {
  return `${env}-call-`;
}

/** The login session id in a Supabase access token, read only after the token has been verified. null when absent. */
export function sessionIdFromJwt(token: string): string | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    const sid = json?.session_id;
    return typeof sid === 'string' && UUID_RE.test(sid) ? sid.toLowerCase() : null;
  } catch {
    return null;
  }
}


type Reply = (status: number, body: Record<string, unknown>) => Response;

/** The sweep request: the caller already proved the scheduler's secret. Only `{ mode: 'sweep' }` runs it. */
async function handleSweep(req: Request, deps: HandlerDeps, config: CallConfig, reply: Reply): Promise<Response> {
  const raw = await readCapped(req, MAX_BODY_BYTES);
  let mode: unknown;
  try {
    mode = (JSON.parse(raw ?? '') as { mode?: unknown } | null)?.mode;
  } catch {
    mode = undefined;
  }
  if (mode !== 'sweep') return reply(400, { error: 'bad_request' });
  if (!deps.sweep) return reply(503, { error: 'unavailable' });
  const result = await runSweep({ ...deps.sweep, roomPrefix: callRoomPrefix(config.callEnv) });
  return reply(200, result as unknown as Record<string, unknown>);
}

/** The request body as JSON; undefined when it is too large or not JSON. */
async function readJsonBody(req: Request): Promise<unknown> {
  const raw = await readCapped(req, MAX_BODY_BYTES);
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** P1865: a host control from the verified user; the body must be exactly that shape. */
async function handleHost(body: unknown, userId: string, deps: HandlerDeps, config: CallConfig, reply: Reply): Promise<Response> {
  const hostReq = parseHostRequest(body);
  if (!hostReq) return reply(400, { error: 'bad_request' });
  if (!deps.hostAct || !deps.hostEngine) return reply(503, { error: 'unavailable' });
  const out = await runHostAction(userId, hostReq, deps.hostAct, deps.hostEngine, (id) => callRoomName(config.callEnv, id));
  return reply(out.status, out.body);
}

/** The conversation id from a pass body, lowercased; null for any body that is not exactly that shape. */
function readConversationId(body: unknown): string | null {
  const conversationId = (body as { conversationId?: unknown } | null | undefined)?.conversationId;
  return typeof conversationId === 'string' && UUID_RE.test(conversationId) ? conversationId.toLowerCase() : null;
}

/** P1908: the breakout room a pass is asked for; null for the main call, undefined for anything that is not a room id. */
function readRoom(body: unknown): string | null | undefined {
  const room = (body as { room?: unknown } | null | undefined)?.room;
  if (room === undefined || room === null) return null;
  return typeof room === 'string' && UUID_RE.test(room) ? room.toLowerCase() : undefined;
}

/** P1908: the page came back from a room it could not enter; only the exact value counts, and only with a room named. */
const readMissed = (body: unknown, room: string | null): boolean =>
  room !== null && (body as { missed?: unknown }).missed === true;

/** The last second a pass may be used: the call's end, this person's own time (P1822), and a room's closing (P1908). */
function lastSecond(pass: Extract<IssuedPass, { kind: 'ok' }>): number {
  const roomUntil = pass.breakout?.room ? pass.breakout.until : null;
  return Math.min(pass.endsAt, pass.graceUntil ?? Infinity, roomUntil ?? Infinity);
}

/** The parts of the answer that only some passes have; an absent one is left out, never sent as null. */
function onlyWhenSet({ meetingLatestEnd, graceUntil, hostMinutesLeft, breakout }: Extract<IssuedPass, { kind: 'ok' }>): Record<string, unknown> {
  return {
    ...(meetingLatestEnd !== undefined ? { meetingLatestEnd } : {}),
    ...(graceUntil !== undefined ? { graceUntil } : {}),
    ...(hostMinutesLeft !== undefined ? { hostMinutesLeft } : {}),
    ...(breakout ? { breakout } : {}),
  };
}

/** The verified user and their login session, or null (401). The session is read only after the token is verified; the
 *  sweep removes a connection whose login session is gone (D4). */
async function signedIn(req: Request, deps: HandlerDeps): Promise<{ userId: string; sessionId: string } | null> {
  const auth = req.headers.get('Authorization');
  const jwt = auth?.startsWith('Bearer ') ? auth.slice('Bearer '.length) : null;
  const userId = jwt ? await deps.getUserId(jwt) : null;
  const sessionId = userId && jwt ? sessionIdFromJwt(jwt) : null;
  return userId && sessionId ? { userId, sessionId } : null;
}

/** A pass request: signed in with a login session, a conversation id, then the database decides. */
async function handlePass(req: Request, deps: HandlerDeps, config: CallConfig, reply: Reply): Promise<Response> {
  const who = await signedIn(req, deps);
  if (!who) return reply(401, { error: 'signed_out' });
  const { userId, sessionId } = who;

  const body = await readJsonBody(req);
  // P1865: a body with `action` is a host control, never a pass. The person acting is only the verified user.
  if (isHostBody(body)) return await handleHost(body, userId, deps, config, reply);

  const conversationId = readConversationId(body);
  const breakoutRoom = readRoom(body);
  if (!conversationId || breakoutRoom === undefined) return reply(400, { error: 'bad_request' });

  let pass: IssuedPass;
  try {
    pass = await deps.issuePass(userId, conversationId, sessionId, breakoutRoom, readMissed(body, breakoutRoom));
  } catch (err) {
    // A malformed answer means the database already counted the pass but no pass id came back to refund it. Answering 500
    // would make the client retry and spend more of the person's 6 passes (review round 6, Opus L2), so it is final.
    // Any other error may have failed before the pass was recorded, and stays 500 (retried).
    if (err instanceof Error && err.name === 'PassShapeError') {
      console.error('[call-pass] pass answer malformed');
      return reply(503, { error: 'engine' });
    }
    throw err;
  }
  if (pass.kind === 'refused') return reply(403, { error: 'refused', reason: pass.reason });

  // P1908: a breakout room is an engine room of its own, named by its id, which the sweep resolves to its call.
  const room = callRoomName(config.callEnv, breakoutRoom ?? pass.callId);
  let token: string;
  let share = false;
  try {
    await deps.ensureRoom(room, pass.roomCap);
    const name = await deps.getDisplayName(userId);
    // P1780: a failed check only withholds sharing; the call itself goes on (fail closed for the share alone).
    share = deps.shareAllowed
      ? await deps.shareAllowed(pass.callId, userId).catch((e) => {
        console.error('[call-pass] share check failed:', e instanceof Error ? e.name : typeof e);
        return false;
      })
      : false;
    token = await mintCallToken({
      apiKey: config.apiKey,
      apiSecret: config.apiSecret,
      identity: userId,
      name,
      room,
      now: deps.now(),
      notAfter: lastSecond(pass),
      attributes: { session: sessionId },
      share,
    });
  } catch (err) {
    // The pass was recorded but the person gets no engine pass (no room, no name, no token): a call made only for it
    // ends at once (P1711 r3/r4). The pass stays counted, so this answers 503 `engine`, which the client does not
    // retry: an automatic retry would spend another of the person's 6 passes (review round 5). Logged by type only.
    console.error('[call-pass] engine step failed:', err instanceof Error ? err.name : typeof err);
    await deps.refundPass(pass.passId, userId).catch((e) =>
      console.error('[call-pass] refund failed:', e instanceof Error ? e.name : typeof e)
    );
    return reply(503, { error: 'engine' });
  }
  return reply(200, {
    token, url: config.url, callId: pass.callId, endsAt: pass.endsAt, share,
    ...onlyWhenSet(pass),
  });
}

export async function handleCallPass(req: Request, deps: HandlerDeps): Promise<Response> {
  const headers = { ...deps.corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  const reply: Reply = (status, body) => new Response(JSON.stringify(body), { status, headers });

  if (req.method === 'OPTIONS') return new Response('ok', { status: 200, headers: deps.corsHeaders });
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' });

  const config = deps.config;
  if (!config) return reply(503, { error: 'unavailable' });

  try {
    // A valid body is about 60 bytes. A declared large one is refused unread; an undeclared
    // (streamed) one is read only up to the cap.
    if (Number(req.headers.get('content-length') ?? '0') > MAX_BODY_BYTES) return reply(400, { error: 'bad_request' });

    // The sweep is decided by the header alone, before the body is read, so an unauthenticated caller learns nothing.
    const cronHeader = req.headers.get('x-cron-secret');
    if (cronHeader === null) return await handlePass(req, deps, config, reply);
    if (!secretMatches(cronHeader, config.cronSecret)) return reply(401, { error: 'signed_out' });
    return await handleSweep(req, deps, config, reply);
  } catch (err) {
    // Only the error's type is logged, so an outage can be told from a code bug. Its message is
    // never logged or returned: it can carry a chat id or a secret-bearing string.
    console.error('[call-pass] failed:', err instanceof Error ? err.name : typeof err);
    return reply(500, { error: 'failed' });
  }
}
