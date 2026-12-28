/**
 * @file call-pass.ts
 * @description P1688: asks the call-pass edge function for a pass to join a chat's call.
 *
 * POST { conversationId } with the signed-in user's session token. Retries only what can heal on its
 * own: a network error or a 5xx, at most CALL_PASS_MAX_ATTEMPTS attempts in all, with exponential
 * backoff plus jitter. 401, 403, 400 and every other 4xx are final on the first answer, and so is a 503 `engine`
 * (P1711: the server recorded a pass and the engine failed; a retry would spend another pass).
 *
 * Hidden page (metered-services rule 3): nothing is sent while the page is hidden. The rule is checked
 * again at the moment of dispatch (after the session token has been read), and a request in flight is
 * aborted when the page becomes hidden. A caller can also abort (leave, unmount, sign-out): the backoff
 * wait ends at once and no later attempt runs. One exception, EVEN_HIDDEN: a call the person just placed or
 * accepted (P1847), and a move between a call's rooms by someone who is in it (P1908).
 *
 * The pass is a credential: it is returned to the caller and never logged, never stored here.
 */
import type { Session } from './call-config';
import { supabase } from '@/lib/supabase';

/** Total attempts, the first included: one try plus at most two retries (spec Cost Budget: 3 x 2 = 6). */
export const CALL_PASS_MAX_ATTEMPTS = 3;
/** Backoff before retry n (1-based) is BASE * 2^(n-1) plus a random 0..JITTER. */
export const CALL_PASS_BACKOFF_BASE_MS = 400;
export const CALL_PASS_BACKOFF_JITTER_MS = 250;

export interface CallPass {
  token: string;
  url: string;
  /** P1711: the call this pass joins, and when it ends (unix seconds). Absent from a step-one pass. */
  callId?: string;
  endsAt?: number;
  /** P1780: the pass may publish a screen share (the call is small enough). */
  share?: boolean;
  /** P1787: an event meeting's latest possible end (unix seconds); absent for every other call. */
  meetingLatestEnd?: number;
  /** P1822 (unix seconds): when this person's grace in a Free host's call ends; absent when none applies. */
  graceUntil?: number;
  /** P1892: whole minutes of the person's own month left, when this call can outlast them; only the host gets it. */
  hostMinutesLeft?: number;
  /** P1908: only while the call's breakout rooms are open. `room`: where this pass goes (null: the main room). `muted`: the
   *  host muted this person on their way. `session` and `seat`: which opening of the rooms, and the number of this person's
   *  pass in it (use-room-watch.ts reads another device's later pass from it). */
  breakout?: { room: string | null; muted: boolean; until: number | null; session: string; seat: number };
}

/**
 * Why a 403 refused the pass (P1711 D3): the server's own reason. `refused` covers access, blocks and the chat's
 * switch, and any reason this client does not know.
 */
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
  // P1711 D18 (CC012, CC013): a direct call not answered yet, or answered on another device of this person.
  | 'not_answered'
  | 'answered_elsewhere'
  // P1746: online event meeting room refusals.
  | 'meeting_cancelled'
  | 'meeting_not_open'
  // P1822 (CC030): the host's free plan holds two people; this person's grace has run out.
  | 'upgrade_needed'
  // P1892 (CC031): the host has no meeting hours left. The host's own refusal is `share_used` (CC006).
  | 'host_hours_used'
  // P1865: the host removed this person from this call; only the host can let them back in.
  | 'removed'
  // P1908: the breakout rooms are closed (CC040); or they are open and this one is not for this person (CC042: deleted, or the
  // host's switch is off).
  | 'room_closed'
  | 'room_not_yours';

export const PASS_REFUSALS: readonly PassRefusal[] = [
  'refused', 'not_open', 'month_used', 'sweep_down', 'call_full', 'busy', 'share_used', 'too_many', 'call_over',
  'not_answered', 'answered_elsewhere', 'meeting_cancelled', 'meeting_not_open',
  'upgrade_needed', 'host_hours_used', 'removed', 'room_closed', 'room_not_yours',
];

/** signed_out: 401 or no session. A PassRefusal: 403. unavailable: 503, a hidden page or an abort. failed: anything else. */
export type CallPassFailure = 'signed_out' | PassRefusal | 'unavailable' | 'failed';

export type CallPassResult = { ok: true; pass: CallPass } | { ok: false; reason: CallPassFailure };

/** What one call to the function came back with. */
export interface InvokeOutcome {
  data: unknown;
  error: { context?: unknown } | null;
}

export interface CallPassDeps {
  /** The signed-in user's access token, or null when signed out. */
  getToken: () => Promise<string | null>;
  invoke: (conversationId: string, token: string, signal: AbortSignal, room?: string, missed?: boolean) => Promise<InvokeOutcome>;
  /** Resolves after `ms`, or at once when `signal` aborts. */
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  random: () => number;
  isHidden: () => boolean;
  /** Calls `cb` when the page becomes hidden; returns the unsubscribe. */
  onHidden: (cb: () => void) => () => void;
  /** Aborts the whole request: no further attempt, no backoff wait. */
  signal?: AbortSignal;
  /** P1908: a breakout room, or the running call's own id for its main room; absent for an ordinary join. */
  room?: string;
  /** P1908: back to the main room from a breakout room that could not be entered: the server keeps the person's place in it. */
  missed?: boolean;
  /** P1908: a move between rooms asks once per try, as its own steps try again (call-move.ts). */
  attempts: number;
}

const defaultDeps: CallPassDeps = {
  getToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? null,
  invoke: (conversationId, token, signal, room, missed) =>
    supabase.functions.invoke('call-pass', { body: { conversationId, ...(room && { room }), ...(missed && { missed }) }, headers: { Authorization: `Bearer ${token}` }, signal }),
  sleep: (ms, signal) =>
    new Promise<void>((resolve) => {
      if (signal?.aborted) {
        resolve();
        return;
      }
      const timer: { id?: ReturnType<typeof setTimeout> } = {};
      const done = () => {
        clearTimeout(timer.id);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      timer.id = setTimeout(done, ms);
      signal?.addEventListener('abort', done);
    }),
  random: Math.random,
  attempts: CALL_PASS_MAX_ATTEMPTS,
  isHidden: () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  onHidden: (cb) => {
    const on = () => {
      if (document.visibilityState === 'hidden') cb();
    };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  },
};

/** HTTP status of a failed invoke, or null when there was no response (network error). */
function statusOf(error: { context?: unknown }): number | null {
  const ctx = error.context;
  return ctx instanceof Response ? ctx.status : null;
}

function isPass(data: unknown): data is CallPass {
  const d = data as Partial<CallPass> | null;
  return typeof d?.token === 'string' && d.token !== '' && typeof d?.url === 'string' && d.url !== '';
}

/** What the pass said that this connection goes by until it ends: P1780, whether it may share a screen; P1892, when this
 *  person's own time in a Free host's call is over. */
export function keepPassTerms(mine: Pick<Session, 'shareAllowed' | 'ownTimeEndsMs'>, pass: CallPass): void {
  mine.shareAllowed = pass.share === true;
  mine.ownTimeEndsMs = pass.graceUntil ? pass.graceUntil * 1000 : null;
}

/** P1892: what the host is told on joining, or null when the pass says nothing of it. */
export function hostHoursLeftOf(pass: CallPass): { callId: string; minutes: number } | null {
  return pass.callId && pass.hostMinutesLeft !== undefined ? { callId: pass.callId, minutes: pass.hostMinutesLeft } : null;
}

/** Delay before the retry that follows `failedAttempts` failed attempts. */
export function callPassBackoffMs(failedAttempts: number, random: () => number): number {
  return CALL_PASS_BACKOFF_BASE_MS * 2 ** (failedAttempts - 1) + Math.floor(random() * CALL_PASS_BACKOFF_JITTER_MS);
}

/**
 * P1847 (metered-services rule 3, fourth exception): the pass for a one-on-one call the person just placed or accepted is
 * asked for even while the page is hidden, and is not dropped when it becomes hidden. The attempts stay bounded and
 * `signal` still ends them. P1908 (seventh exception): so is the pass of a move between the call's rooms.
 */
export const EVEN_HIDDEN: Pick<CallPassDeps, 'isHidden' | 'onHidden'> = { isHidden: () => false, onHidden: () => () => undefined };

const UNAVAILABLE: CallPassResult = { ok: false, reason: 'unavailable' };

/** True when the caller gave up or the page is hidden: nothing may be sent or waited for. */
function givenUp(deps: CallPassDeps): boolean {
  return !!deps.signal?.aborted || deps.isHidden();
}

/** An inner controller that aborts when the caller's signal aborts or the page becomes hidden; `unlink` removes both listeners. */
function linkAbort(deps: CallPassDeps): { ctl: AbortController; unlink: () => void } {
  const outer = deps.signal;
  const ctl = new AbortController();
  const onOuterAbort = () => ctl.abort();
  outer?.addEventListener('abort', onOuterAbort);
  const stopHidden = deps.onHidden(() => ctl.abort());
  return {
    ctl,
    unlink: () => {
      stopHidden();
      outer?.removeEventListener('abort', onOuterAbort);
    },
  };
}

/** The `error` field of a failed answer's body, or null when there is none or it cannot be read. */
async function bodyError(error: { context?: unknown }): Promise<unknown> {
  const ctx = error.context;
  if (!(ctx instanceof Response)) return null;
  try {
    return ((await ctx.clone().json()) as { error?: unknown } | null)?.error ?? null;
  } catch {
    return null;
  }
}

/** The server's reason on a 403 body; `refused` when the body is unreadable or names a reason this client does not know. */
export async function refusalOf(error: { context?: unknown }): Promise<PassRefusal> {
  const ctx = error.context;
  if (!(ctx instanceof Response)) return 'refused';
  try {
    const reason = ((await ctx.clone().json()) as { reason?: unknown } | null)?.reason;
    return PASS_REFUSALS.includes(reason as PassRefusal) ? (reason as PassRefusal) : 'refused';
  } catch {
    return 'refused';
  }
}

/** What one answered attempt means: a final result, or null `done` when the attempt may be retried (with its status). */
async function classify(outcome: InvokeOutcome): Promise<{ done: CallPassResult | null; status: number | null }> {
  if (!outcome.error) {
    return { done: isPass(outcome.data) ? { ok: true, pass: outcome.data } : { ok: false, reason: 'failed' }, status: null };
  }
  const status = statusOf(outcome.error);
  if (status === 401) return { done: { ok: false, reason: 'signed_out' }, status };
  if (status === 403) return { done: { ok: false, reason: await refusalOf(outcome.error) }, status };
  // Final: a 4xx other than the two above cannot change on a second try.
  if (status !== null && status < 500) return { done: { ok: false, reason: 'failed' }, status };
  if (status === 503 && (await bodyError(outcome.error)) === 'engine') return { done: UNAVAILABLE, status };
  return { done: null, status };
}

/** The backoff before the next attempt. True when the wait was cut short or the caller gave up. */
async function backoffEnded(deps: CallPassDeps, attempt: number): Promise<boolean> {
  const wait = new AbortController();
  const onOuter = () => wait.abort();
  deps.signal?.addEventListener('abort', onOuter);
  const stopHidden = deps.onHidden(() => wait.abort());
  try {
    await deps.sleep(callPassBackoffMs(attempt, deps.random), wait.signal);
  } finally {
    stopHidden();
    deps.signal?.removeEventListener('abort', onOuter);
  }
  return wait.signal.aborted || givenUp(deps);
}

export async function requestCallPass(conversationId: string, overrides: Partial<CallPassDeps> = {}): Promise<CallPassResult> {
  const deps = { ...defaultDeps, ...overrides };
  let lastStatus: number | null = null;
  for (let attempt = 1; attempt <= deps.attempts; attempt++) {
    if (givenUp(deps)) return UNAVAILABLE;
    let token: string | null;
    try {
      token = await deps.getToken();
    } catch {
      token = null;
    }
    // The page can go hidden, or the caller can give up, while the token is being read: check again at dispatch.
    if (givenUp(deps)) return UNAVAILABLE;
    if (!token) return { ok: false, reason: 'signed_out' };

    const { ctl, unlink } = linkAbort(deps);
    let outcome: InvokeOutcome;
    try {
      outcome = await deps.invoke(conversationId, token, ctl.signal, deps.room, deps.missed);
    } catch {
      outcome = { data: null, error: {} };
    } finally {
      unlink();
    }
    if (ctl.signal.aborted) return UNAVAILABLE;

    const verdict = await classify(outcome);
    if (verdict.done) return verdict.done;
    lastStatus = verdict.status;
    if (attempt < deps.attempts) {
      // An abort that landed between the attempt settling and now is seen here; one that lands during the
      // wait ends it at once (the wait is given the signal), and so does the page being hidden.
      if (givenUp(deps)) return UNAVAILABLE;
      if (await backoffEnded(deps, attempt)) return UNAVAILABLE;
    }
  }
  return { ok: false, reason: lastStatus === 503 ? 'unavailable' : 'failed' };
}
