/**
 * P1631/P1632: what handler.ts (points and topics) and story-run.ts (stories) share: the dependencies, the answer helpers, and the three ways a
 * reserved run ends without an answer (fail record, model failure, rejected output). Split out of handler.ts so the two do not import each other.
 * Logging: fixed codes only, never a row, a statement, a label, a story or a key.
 */

import type { LanguageNote } from '../_shared/answer-language.ts';
import type { ClarifyCaller } from './clarify-model.ts';
import { jsonbSafe } from './clarify-parse.ts';

export type Cors = Record<string, string>;
export type RpcResult = { data: unknown; error: { code?: string } | null };

export interface ClarifyDeps {
  cors: Cors;
  envReady: boolean;
  enabled: boolean;
  /** The user's id for a Bearer token, or null. */
  authUser(token: string): Promise<string | null>;
  hasTerms(userId: string): Promise<boolean>;
  /** The draft row (service role): who owns it. */
  loadDraft(draftId: string): Promise<{ owner_id: string } | null>;
  /** P1733: the topic set row (service role): who owns it. */
  loadTopicSet(setId: string): Promise<{ owner_id: string } | null>;
  /** The service-role worker functions. */
  rpc(name: string, args: Record<string, unknown>): Promise<RpcResult>;
  callModel: ClarifyCaller;
  /** P1945: what the model is told about the owner's language; absent or null: nothing. */
  languageNote?: LanguageNote;
  /** Waits between begin attempts that met lock contention (tests pass a spy; the default is a real timer). */
  sleep?: (ms: number) => Promise<void>;
  /** Jitter source for the begin backoff, in [0, 1) (tests pass a fixed value; the default is Math.random). */
  random?: () => number;
  /** Overrides for the request builder (tests). */
  system?: string;
  inputLimit?: number;
  /** P1632: the extraction call for an uploaded PDF, image, Word or PowerPoint file (the canvas's own model, or its stub). Absent: such files answer 503. */
  extract?: RawExtract;
  /** P1632: the clock (tests); the default is Date.now. */
  now?: () => number;
  /** P1632: when this invocation began. Set by handleClarifyDraft; every later time check measures from it. */
  startedAt?: number;
}

/** One extraction call: `response` is null when it failed, `status` is the HTTP status or 0 for a network error. */
export type RawExtract = (request: Record<string, unknown>, signal: AbortSignal) => Promise<{ response: unknown | null; status: number }>;

/**
 * The edge function's wall clock: 150 s (stated in _shared/canvas-deadline.ts, whose canvas runs stop at 120 s under it). A press and the story after it
 * share one invocation, so the story starts only when its own call (CLARIFY_CALL_TIMEOUT_MS, 90 s) and its begin and store steps (10 s) still fit.
 */
export const EDGE_WALL_MS = 150_000;
export const STORY_STEPS_MS = 10_000;

/** Whether an invocation that began at `d.startedAt` still has room for one more model call of `callMs`. */
export function hasRoomFor(d: ClarifyDeps, callMs: number): boolean {
  if (d.startedAt === undefined) return true;
  return (d.now ?? Date.now)() - d.startedAt <= EDGE_WALL_MS - callMs - STORY_STEPS_MS;
}

/** What a run belongs to: a draft, or (P1733) a topic set's "Show 5 more". The two differ only in their fail record and their answer's id field. */
export type Target = { kind: 'draft' | 'set'; id: string };

/** What a begun run holds that every ending needs: its spend identity and the reservation. */
export type Reserved = { run_token: string; reserved_usd: number };

export type BadOutcome = { ok: false; code: 'blocked' | 'empty' | 'bad_output' | 'uncited' | 'asked' | 'rewrite'; costUsd: number | null };

export function json(body: unknown, status: number, cors: Cors): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors } });
}

export const idField = (t: Target) => (t.kind === 'draft' ? { draft_id: t.id } : { topic_set_id: t.id });
export const failedBody = (t: Target, code: string) => ({ state: 'failed', ...idField(t), code });
export const GONE_BODY = { error: 'Draft not available', code: 'GONE' };

/** Record a failure: p_usd null releases the reservation (the model never ran), a number charges it. */
export async function failRun(d: ClarifyDeps, t: Target, code: string, usd: number | null, token: string | null): Promise<void> {
  const [name, args] = t.kind === 'draft'
    ? ['_clarify_fail', { p_draft: t.id, p_code: code, p_usd: usd, p_run: token }]
    : ['_clarify_more_fail', { p_set: t.id, p_run: token, p_code: code, p_usd: usd }];
  try {
    const { error } = await d.rpc(name, args);
    if (error) console.error('clarify-draft: fail record failed', { code: error.code, kind: t.kind });
  } catch (e) {
    console.error('clarify-draft: fail record threw', { error: (e as Error).name, kind: t.kind });
  }
}

/** Store a model answer through _clarify_complete_run. Returns the stored row, or the failure response to send (the run is then charged). */
export async function completeRun(d: ClarifyDeps, t: Target, begun: Reserved, result: Record<string, unknown>, costUsd: number | null, label: string): Promise<{ done: unknown } | { response: Response }> {
  const usd = costUsd ?? begun.reserved_usd;
  const { data: done, error } = await d.rpc('_clarify_complete_run', { p_draft: t.id, p_result: jsonbSafe(result), p_usd: usd, p_run: begun.run_token, p_topics: null, p_kept: null });
  if (error || !done) {
    console.error(`clarify-draft: ${label} complete failed`, { code: error?.code });
    await failRun(d, t, 'complete', usd, begun.run_token);
    return { response: json(failedBody(t, 'MODEL_ERROR'), 502, d.cors) };
  }
  return { done };
}

/** The model answered with no body. */
export async function modelFailed(d: ClarifyDeps, t: Target, begunRun: Reserved, httpStatus: number): Promise<Response> {
  // 429 (quota or the key's spend cap) and 403 (key refused) are the provider's cap. Any other 4xx was refused before generating and costs nothing;
  // a network error or a 5xx leaves the usage unknown, so the full reservation is charged.
  const capped = httpStatus === 429 || httpStatus === 403;
  const refusedUpfront = httpStatus >= 400 && httpStatus < 500;
  if (httpStatus) console.error('clarify-draft: model error', { status: httpStatus });
  await failRun(d, t, capped ? 'cap' : httpStatus ? `http_${httpStatus}` : 'network', refusedUpfront ? 0 : begunRun.reserved_usd, begunRun.run_token);
  return json({ state: capped ? 'capped' : 'failed', ...idField(t), code: capped ? 'CAPPED' : 'MODEL_ERROR' }, capped ? 429 : 502, d.cors);
}

/** The body came back but is not a usable answer. */
export async function outputRejected(d: ClarifyDeps, t: Target, begunRun: Reserved, outcome: BadOutcome): Promise<Response> {
  await failRun(d, t, outcome.code, outcome.costUsd ?? begunRun.reserved_usd, begunRun.run_token);
  const codes: Record<string, string> = { blocked: 'BLOCKED', empty: 'EMPTY' };
  return json(failedBody(t, codes[outcome.code] ?? 'BAD_OUTPUT'), 502, d.cors);
}

/** begin makes up to this many attempts when it meets lock contention (an erase or an edit holds a row it needs), pausing between them. */
const BEGIN_ATTEMPTS = 3;
const BEGIN_BACKOFF_MS = [250, 750];

export async function beginWithRetry(d: ClarifyDeps, name: string, args: Record<string, unknown>): Promise<RpcResult> {
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((go) => setTimeout(go, ms)));
  let result = await d.rpc(name, args);
  for (let attempt = 1; attempt < BEGIN_ATTEMPTS; attempt += 1) {
    const b = result.data as { status?: string; reason?: string } | null;
    if (result.error || b?.status !== 'busy' || b.reason !== 'locked') break;
    // jitter: each wait is the base scaled by 0.5..1.5, so callers that collided do not retry in step
    await sleep(Math.round((BEGIN_BACKOFF_MS[attempt - 1] ?? 750) * (0.5 + (d.random ?? Math.random)())));
    result = await d.rpc(name, args);
  }
  return result;
}

/** The answer for a begin status that makes no model call, or null when this call should run the model. */
export function beginAnswer(d: ClarifyDeps, t: Target, status: string): Response | null {
  if (status === 'run') return null;
  const fixed: Record<string, [unknown, number]> = {
    done: [{ state: status, ...idField(t) }, 200],
    refused: [{ state: status, ...idField(t) }, 200],
    exhausted: [{ state: status, ...idField(t) }, 200],
    guesses: [{ state: status, ...idField(t) }, 200], // P1632: a guess run that already finished (a repeat call makes no second model call)
    ask: [{ state: status, ...idField(t) }, 200],
    cap_reached: [{ state: status, ...idField(t) }, 200],
    capped: [{ state: 'capped', ...idField(t), code: 'CAPPED' }, 429],
    busy: [{ state: 'running', ...idField(t) }, 202],
    gone: [GONE_BODY, 409],
    failed: [failedBody(t, 'ABANDONED'), 502],
  };
  const [body, code] = fixed[status] ?? [{ state: status, ...idField(t) }, 409];
  return json(body, code, d.cors);
}
