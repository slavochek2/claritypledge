/**
 * P1631: request handler for clarify-draft, separated from the Deno.serve wiring so every gate can be exercised with fakes
 * (src/tests/p1631-clarify-draft-handler.test.ts). index.ts owns env, clients and the model.
 *
 *   POST { availability: true }   -> 200 { enabled }
 *   POST { draft_id }             with the owner's JWT -> the draft is made synchronously and the answer carries its state:
 *     200 { state: 'done' | 'refused', draft_id }        the point is stored / the suggestions are stored
 *     200 { state: 'done' }                              already finished (a repeat call makes no second model call)
 *     202 { state: 'running' | 'queued' }                 another call is making it, or the context was locked: ask again
 *     429 { state: 'capped' }                             a spend cap or the provider's cap
 *     502 { state: 'failed', code }                       the draft is failed and says why; Retry makes a new run
 *     404 NOT_AVAILABLE | 409 TERMS_NOT_ACCEPTED | 503 DISABLED | 401 | 400
 *   POST { topic_set_id }         P1733 "Show 5 more", with the owner's JWT -> one run over the topic set's stored rows:
 *     200 { state: 'done', added }                      new topics were stored
 *     200 { state: 'exhausted' }                         nothing new was found (now, or on an earlier run): the list says so
 *     200 { state: 'cap_reached' }                       the set had its 3 runs
 *     202 { state: 'running' } | 429 { state: 'capped' } | 502 { state: 'failed', code } | 404 NOT_AVAILABLE | 409 GONE, as for a draft
 *     503 { state: 'failed', code: 'LOCKED' }           still locked after the retries: nothing runs, so ask again (a draft answers 202 here)
 *
 * Gate order: method, env, auth, body, availability, enabled, terms (P1544), the draft (or set) is the caller's, begin (reserves the spend),
 * model, complete. After begin, ANY failure records `_clarify_fail` (`_clarify_more_fail` for a set): the model never ran -> the
 * reservation is released; it may have run -> charged in full.
 * P1733: a draft begins through `_clarify_begin_run` and completes through `_clarify_complete_run`, which wrap the P1631 functions: a press
 * also stores its topics, a picked topic reads its set's rows.
 * Logging: fixed codes only, never a row, a statement, a label or a key.
 */

import { authUserOrResponse, availabilityOrDisabledResponse, gateRequest, readJsonBody } from '../_shared/user-call-gates.ts';
import { TERMS_NOT_ACCEPTED_BODY, TERMS_NOT_ACCEPTED_STATUS } from '../_shared/terms-gate.ts';
import type { GeminiRequest } from '../_shared/mirror-agent.ts';
import { buildClarifyRequest, parseClarifyResponse, parseTopicsMoreResponse, topicsOnKeptRows, type ClarifyCaller, type ClarifyRun } from './clarify-model.ts';
import { jsonbSafe } from './clarify-parse.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Cors = Record<string, string>;
type RpcResult = { data: unknown; error: { code?: string } | null };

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
  /** Waits between begin attempts that met lock contention (tests pass a spy; the default is a real timer). */
  sleep?: (ms: number) => Promise<void>;
  /** Jitter source for the begin backoff, in [0, 1) (tests pass a fixed value; the default is Math.random). */
  random?: () => number;
  /** Overrides for the request builder (tests). */
  system?: string;
  inputLimit?: number;
}

/** What a run belongs to: a draft, or (P1733) a topic set's "Show 5 more". The two differ only in their fail record and their answer's id field. */
type Target = { kind: 'draft' | 'set'; id: string };

function json(body: unknown, status: number, cors: Cors): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors } });
}

const idField = (t: Target) => (t.kind === 'draft' ? { draft_id: t.id } : { topic_set_id: t.id });

/** Record a failure: p_usd null releases the reservation (the model never ran), a number charges it. */
async function failRun(d: ClarifyDeps, t: Target, code: string, usd: number | null, token: string | null): Promise<void> {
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

type DraftOutcome = ReturnType<typeof parseClarifyResponse>;
type GoodDraft = Extract<DraftOutcome, { ok: true }>;
type BadOutcome = { ok: false; code: 'blocked' | 'empty' | 'bad_output'; costUsd: number | null };

const failedBody = (t: Target, code: string) => ({ state: 'failed', ...idField(t), code });
const GONE_BODY = { error: 'Draft not available', code: 'GONE' };
const NOT_AVAILABLE_BODY = { error: 'Draft not available', code: 'NOT_AVAILABLE' };

/** The answer for a begin status that makes no model call, or null when this call should run the model. */
function beginAnswer(d: ClarifyDeps, t: Target, status: string): Response | null {
  if (status === 'run') return null;
  const fixed: Record<string, [unknown, number]> = {
    done: [{ state: status, ...idField(t) }, 200],
    refused: [{ state: status, ...idField(t) }, 200],
    exhausted: [{ state: status, ...idField(t) }, 200],
    cap_reached: [{ state: status, ...idField(t) }, 200],
    capped: [{ state: 'capped', ...idField(t), code: 'CAPPED' }, 429],
    busy: [{ state: 'running', ...idField(t) }, 202],
    gone: [GONE_BODY, 409],
    failed: [failedBody(t, 'ABANDONED'), 502],
  };
  const [body, code] = fixed[status] ?? [{ state: status, ...idField(t) }, 409];
  return json(body, code, d.cors);
}

/** Build the model request; a failure here releases the reservation (the model never ran). */
async function buildOrFail(d: ClarifyDeps, t: Target, begunRun: ClarifyRun): Promise<{ request: GeminiRequest; kept: string[] } | { response: Response }> {
  try {
    const built = buildClarifyRequest(begunRun, { system: d.system, limit: d.inputLimit });
    if (built) return { request: built.request, kept: built.kept };
    await failRun(d, t, 'too_large', null, begunRun.run_token);
    return { response: json(failedBody(t, 'TOO_LARGE'), 422, d.cors) };
  } catch (e) {
    console.error('clarify-draft: build failed', { error: (e as Error).name });
    await failRun(d, t, 'build', null, begunRun.run_token);
    return { response: json(failedBody(t, 'BUILD'), 500, d.cors) };
  }
}

/** The model answered with no body. */
async function modelFailed(d: ClarifyDeps, t: Target, begunRun: ClarifyRun, httpStatus: number): Promise<Response> {
  // 429 (quota or the key's spend cap) and 403 (key refused) are the provider's cap. Any other 4xx was refused before generating and costs nothing;
  // a network error or a 5xx leaves the usage unknown, so the full reservation is charged.
  const capped = httpStatus === 429 || httpStatus === 403;
  const refusedUpfront = httpStatus >= 400 && httpStatus < 500;
  if (httpStatus) console.error('clarify-draft: model error', { status: httpStatus });
  await failRun(d, t, capped ? 'cap' : httpStatus ? `http_${httpStatus}` : 'network', refusedUpfront ? 0 : begunRun.reserved_usd, begunRun.run_token);
  return json({ state: capped ? 'capped' : 'failed', ...idField(t), code: capped ? 'CAPPED' : 'MODEL_ERROR' }, capped ? 429 : 502, d.cors);
}

/** The body came back but is not a usable answer. */
async function outputRejected(d: ClarifyDeps, t: Target, begunRun: ClarifyRun, outcome: BadOutcome): Promise<Response> {
  await failRun(d, t, outcome.code, outcome.costUsd ?? begunRun.reserved_usd, begunRun.run_token);
  const codes: Record<string, string> = { blocked: 'BLOCKED', empty: 'EMPTY' };
  return json(failedBody(t, codes[outcome.code] ?? 'BAD_OUTPUT'), 502, d.cors);
}

/** Store the answer and say what state the draft ended in. A press's topics go in the same call, bound to the rows actually sent. */
async function storeAnswer(d: ClarifyDeps, t: Target, begunRun: ClarifyRun, outcome: GoodDraft, kept: string[]): Promise<Response> {
  const usd = outcome.costUsd ?? begunRun.reserved_usd;
  const press = begunRun.want_topics === true;
  const { data: done, error: completeError } = await d.rpc('_clarify_complete_run', {
    p_draft: t.id, p_result: jsonbSafe(outcome.result), p_usd: usd, p_run: begunRun.run_token,
    p_topics: press ? jsonbSafe(outcome.topics) : null, p_kept: press ? kept : null,
  });
  if (completeError || !done) {
    console.error('clarify-draft: complete failed', { code: completeError?.code });
    await failRun(d, t, 'complete', usd, begunRun.run_token);
    return json(failedBody(t, 'MODEL_ERROR'), 502, d.cors);
  }
  const result = done as { status: string; code?: string; topics_error?: string };
  // the draft is kept whatever happened to its topics; a failure storing them is logged as its SQLSTATE (P1733 r4)
  if (result.topics_error) console.error('clarify-draft: topics store failed', { code: result.topics_error });
  if (result.status === 'gone') return json(GONE_BODY, 409, d.cors);
  if (result.status === 'failed') return json(failedBody(t, 'BAD_OUTPUT'), 502, d.cors);
  console.log('clarify-draft: answered', { state: result.status, cost: outcome.costUsd, topics: press ? outcome.topics.length : null });
  return json({ state: result.status, draft_id: t.id }, 200, d.cors);
}

/** P1733: store a "Show 5 more" answer. The server adds only new valid topics; none new means the set is exhausted. */
async function storeMore(d: ClarifyDeps, t: Target, begunRun: ClarifyRun, topics: unknown[], costUsd: number | null): Promise<Response> {
  const usd = costUsd ?? begunRun.reserved_usd;
  const { data: done, error } = await d.rpc('_clarify_more_complete', { p_set: t.id, p_run: begunRun.run_token, p_topics: jsonbSafe(topics), p_usd: usd });
  if (error || !done) {
    console.error('clarify-draft: more complete failed', { code: error?.code });
    await failRun(d, t, 'complete', usd, begunRun.run_token);
    return json(failedBody(t, 'MODEL_ERROR'), 502, d.cors);
  }
  const result = done as { status: string; added?: number };
  if (result.status !== 'done') return json(GONE_BODY, 409, d.cors);
  const added = result.added ?? 0;
  console.log('clarify-draft: more answered', { added, cost: costUsd });
  return json({ state: added > 0 ? 'done' : 'exhausted', ...idField(t), added }, 200, d.cors);
}

async function callAndStore(d: ClarifyDeps, t: Target, begunRun: ClarifyRun, request: GeminiRequest, kept: string[]): Promise<Response> {
  try {
    const { status: httpStatus, body } = await d.callModel(request);
    if (!body) return await modelFailed(d, t, begunRun, httpStatus);
    if (t.kind === 'set') {
      const more = parseTopicsMoreResponse(body);
      if (!more.ok) return await outputRejected(d, t, begunRun, more);
      const onKept = topicsOnKeptRows(more.topics, kept);
      // P1733 r9: topics that all cite rows this run never sent are bad output, not "nothing left": failing it keeps "Show 5 more" offered, where
      // storing nothing would mark the set exhausted for good. A reply with no topics at all is the real "no more"
      if (more.topics.length > 0 && onKept.length === 0) return await outputRejected(d, t, begunRun, { ok: false, code: 'bad_output', costUsd: more.costUsd });
      return await storeMore(d, t, begunRun, onKept, more.costUsd);
    }
    const outcome = parseClarifyResponse(body);
    if (!outcome.ok) return await outputRejected(d, t, begunRun, outcome);
    return await storeAnswer(d, t, begunRun, outcome, kept);
  } catch (e) {
    console.error('clarify-draft: run threw', { error: (e as Error).name });
    // the model may have been called: charge the reservation
    await failRun(d, t, 'error', begunRun.reserved_usd, begunRun.run_token);
    return json(failedBody(t, 'MODEL_ERROR'), 502, d.cors);
  }
}

/** begin makes up to this many attempts when it meets lock contention (an erase or an edit holds a row it needs), pausing between them. */
const BEGIN_ATTEMPTS = 3;
const BEGIN_BACKOFF_MS = [250, 750];

async function beginWithRetry(d: ClarifyDeps, name: string, args: Record<string, unknown>): Promise<RpcResult> {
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

async function run(d: ClarifyDeps, t: Target, ownerId: string): Promise<Response> {
  const { data: begun, error: beginError } = t.kind === 'draft'
    ? await beginWithRetry(d, '_clarify_begin_run', { p_draft: t.id })
    : await beginWithRetry(d, '_clarify_more_begin', { p_set: t.id, p_owner: ownerId });
  if (beginError || !begun) {
    console.error('clarify-draft: begin failed', { code: beginError?.code, kind: t.kind });
    return json({ error: 'Service temporarily unavailable' }, 503, d.cors);
  }
  const b = begun as { status: string; reason?: string };
  // a "Show 5 more" still locked after the retries is a failure to retry, not "running": nothing is running, and the list would silently stay as it was
  if (t.kind !== 'draft' && b.status === 'busy' && b.reason === 'locked') return json(failedBody(t, 'LOCKED'), 503, d.cors);
  const early = beginAnswer(d, t, b.status);
  if (early) return early;
  const begunRun = begun as ClarifyRun;

  // From here the spend is reserved: nothing below may leave without recording the outcome.
  const built = await buildOrFail(d, t, begunRun);
  if ('response' in built) return built.response;
  return await callAndStore(d, t, begunRun, built.request, built.kept);
}

export async function handleClarifyDraft(req: Request, d: ClarifyDeps): Promise<Response> {
  const gate = gateRequest(req, d);
  if (gate) return gate;
  const auth = await authUserOrResponse(req, d);
  if (auth instanceof Response) return auth;
  const { userId } = auth;

  const body = await readJsonBody<{ draft_id?: unknown; topic_set_id?: unknown; availability?: unknown }>(req, d.cors);
  if (body instanceof Response) return body;
  const stopped = availabilityOrDisabledResponse(body, d, 'Drafting is not available yet');
  if (stopped) return stopped;
  // P1544: no reservation and no model call for a caller who has not accepted the current terms.
  if (!(await d.hasTerms(userId))) return json(TERMS_NOT_ACCEPTED_BODY, TERMS_NOT_ACCEPTED_STATUS, d.cors);
  const uuid = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v : null);
  const draftId = uuid(body.draft_id);
  const setId = draftId ? null : uuid(body.topic_set_id);
  if (!draftId && !setId) return json({ error: 'draft_id is required', code: 'BAD_REQUEST' }, 400, d.cors);
  const owner = draftId ? await d.loadDraft(draftId) : await d.loadTopicSet(setId as string);
  // one answer for "no such draft (or set)" and "not yours", so ids cannot be probed
  if (!owner || owner.owner_id !== userId) return json(NOT_AVAILABLE_BODY, 404, d.cors);
  return await run(d, draftId ? { kind: 'draft', id: draftId } : { kind: 'set', id: setId as string }, userId);
}
