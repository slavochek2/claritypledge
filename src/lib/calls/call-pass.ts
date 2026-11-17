/**
 * @file call-pass.ts
 * @description P1688: asks the call-pass edge function for a pass to join a chat's call.
 *
 * POST { conversationId } with the signed-in user's session token. Retries only what can heal on its
 * own: a network error or a 5xx, at most CALL_PASS_MAX_ATTEMPTS attempts in all, with exponential
 * backoff plus jitter. 401, 403, 400 and every other 4xx are final on the first answer.
 *
 * Hidden page (metered-services rule 3): nothing is sent while the page is hidden. The rule is checked
 * again at the moment of dispatch (after the session token has been read), and a request in flight is
 * aborted when the page becomes hidden. A caller can also abort (leave, unmount, sign-out): the backoff
 * wait ends at once and no later attempt runs.
 *
 * The pass is a credential: it is returned to the caller and never logged, never stored here.
 */
import { supabase } from '@/lib/supabase';

/** Total attempts, the first included: one try plus at most two retries (spec Cost Budget: 3 x 2 = 6). */
export const CALL_PASS_MAX_ATTEMPTS = 3;
/** Backoff before retry n (1-based) is BASE * 2^(n-1) plus a random 0..JITTER. */
export const CALL_PASS_BACKOFF_BASE_MS = 400;
export const CALL_PASS_BACKOFF_JITTER_MS = 250;

export interface CallPass {
  token: string;
  url: string;
}

/** signed_out: 401 or no session. refused: 403. unavailable: 503, a hidden page or an abort. failed: anything else. */
export type CallPassFailure = 'signed_out' | 'refused' | 'unavailable' | 'failed';

export type CallPassResult = { ok: true; pass: CallPass } | { ok: false; reason: CallPassFailure };

/** What one call to the function came back with. */
export interface InvokeOutcome {
  data: unknown;
  error: { context?: unknown } | null;
}

export interface CallPassDeps {
  /** The signed-in user's access token, or null when signed out. */
  getToken: () => Promise<string | null>;
  invoke: (conversationId: string, token: string, signal: AbortSignal) => Promise<InvokeOutcome>;
  /** Resolves after `ms`, or at once when `signal` aborts. */
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  random: () => number;
  isHidden: () => boolean;
  /** Calls `cb` when the page becomes hidden; returns the unsubscribe. */
  onHidden: (cb: () => void) => () => void;
  /** Aborts the whole request: no further attempt, no backoff wait. */
  signal?: AbortSignal;
}

const defaultDeps: CallPassDeps = {
  getToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? null,
  invoke: (conversationId, token, signal) =>
    supabase.functions.invoke('call-pass', { body: { conversationId }, headers: { Authorization: `Bearer ${token}` }, signal }),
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

/** Delay before the retry that follows `failedAttempts` failed attempts. */
export function callPassBackoffMs(failedAttempts: number, random: () => number): number {
  return CALL_PASS_BACKOFF_BASE_MS * 2 ** (failedAttempts - 1) + Math.floor(random() * CALL_PASS_BACKOFF_JITTER_MS);
}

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

/** What one answered attempt means: a final result, or null `done` when the attempt may be retried (with its status). */
function classify(outcome: InvokeOutcome): { done: CallPassResult | null; status: number | null } {
  if (!outcome.error) {
    return { done: isPass(outcome.data) ? { ok: true, pass: outcome.data } : { ok: false, reason: 'failed' }, status: null };
  }
  const status = statusOf(outcome.error);
  if (status === 401) return { done: { ok: false, reason: 'signed_out' }, status };
  if (status === 403) return { done: { ok: false, reason: 'refused' }, status };
  // Final: a 4xx other than the two above cannot change on a second try.
  if (status !== null && status < 500) return { done: { ok: false, reason: 'failed' }, status };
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
  for (let attempt = 1; attempt <= CALL_PASS_MAX_ATTEMPTS; attempt++) {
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
      outcome = await deps.invoke(conversationId, token, ctl.signal);
    } catch {
      outcome = { data: null, error: {} };
    } finally {
      unlink();
    }
    if (ctl.signal.aborted) return UNAVAILABLE;

    const verdict = classify(outcome);
    if (verdict.done) return verdict.done;
    lastStatus = verdict.status;
    if (attempt < CALL_PASS_MAX_ATTEMPTS) {
      // An abort that landed between the attempt settling and now is seen here; one that lands during the
      // wait ends it at once (the wait is given the signal), and so does the page being hidden.
      if (givenUp(deps)) return UNAVAILABLE;
      if (await backoffEnded(deps, attempt)) return UNAVAILABLE;
    }
  }
  return { ok: false, reason: lastStatus === 503 ? 'unavailable' : 'failed' };
}
