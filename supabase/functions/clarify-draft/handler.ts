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
 * P1632: a begin result with kind 'story' runs story-run.ts: 200 { state: 'done' } | 200 { state: 'refused', ask: true } (the Mirror asks instead).
 * A press answer may also carry found_point, found_story, and, when the plan queued a story first (next_state 'queued'), that story run's state in
 * next_state (and next_ask: true when it ended as a question): one story, run in the same invocation, never a second. A press whose plan says 'ticks' or
 * 'ask' starts no run (next_state says so). A story that fails leaves the press's own 200 untouched.
 * Logging: fixed codes only, never a row, a statement, a label, a story or a key.
 */

import { authUserOrResponse, availabilityOrDisabledResponse, gateRequest, readJsonBody } from '../_shared/user-call-gates.ts';
import { TERMS_NOT_ACCEPTED_BODY, TERMS_NOT_ACCEPTED_STATUS } from '../_shared/terms-gate.ts';
import { inLanguageOf } from '../_shared/answer-language.ts';
import type { GeminiRequest } from '../_shared/mirror-agent.ts';
import { CLARIFY_CALL_TIMEOUT_MS, POINT_PICKED_FIRMER, buildClarifyRequest, parseClarifyResponse, parseTopicsMoreResponse, topicsOnKeptRows, type ClarifyRun } from './clarify-model.ts';
import { handleClarifyFile, isMultipart } from './file-upload.ts';
import { jsonbSafe } from './clarify-parse.ts';
import {
  GONE_BODY, beginAnswer, beginWithRetry, failRun, failedBody, hasRoomFor, idField, json, modelFailed, outputRejected,
  type ClarifyDeps, type Target,
} from './handler-common.ts';
import { isStoryBegin, runStory, storyAfterPress, type StoryBegin } from './story-run.ts';
import { isGuessBegin, runGuess, type GuessBegin } from './guess-run.ts';

export type { ClarifyDeps } from './handler-common.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type DraftOutcome = ReturnType<typeof parseClarifyResponse>;
type GoodDraft = Extract<DraftOutcome, { ok: true }>;

const NOT_AVAILABLE_BODY = { error: 'Draft not available', code: 'NOT_AVAILABLE' };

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

type PressDone = { status: string; code?: string; topics_error?: string; plan_error?: string; found_point?: boolean; found_story?: boolean; next_draft_id?: string; next_state?: string };

/** What the press tells the client beyond its own state: the plan's flags, and how the waiting story went. */
async function planFields(d: ClarifyDeps, result: PressDone): Promise<Record<string, unknown>> {
  if (result.plan_error) console.error('clarify-draft: story plan failed', { code: result.plan_error });
  const out: Record<string, unknown> = {};
  if (typeof result.found_point === 'boolean') out.found_point = result.found_point;
  if (typeof result.found_story === 'boolean') out.found_story = result.found_story;
  if (typeof result.next_draft_id !== 'string') return out;
  out.next_draft_id = result.next_draft_id;
  if (result.next_state !== 'queued') return { ...out, next_state: result.next_state ?? null }; // 'ticks' and 'ask' start no run
  // too little of the invocation is left for a second model call: the story stays queued and the client runs it (its own call, its own invocation)
  if (!hasRoomFor(d, CLARIFY_CALL_TIMEOUT_MS)) return { ...out, next_state: 'queued' };
  const next = await storyAfterPress(d, result.next_draft_id);
  return { ...out, next_state: next.state, ...(next.ask ? { next_ask: true } : {}) };
}

/** P1632 decision 28: the model said nothing more can be offered, so the set is marked exhausted ("Show 5 more" is no longer offered). Never fails the answer. */
async function markNoMore(d: ClarifyDeps, id: string): Promise<void> {
  const { error } = await d.rpc('_clarify_topics_no_more', { p_id: id });
  if (error) console.error('clarify-draft: no-more mark failed', { code: error.code });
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
  const result = done as PressDone;
  // the draft is kept whatever happened to its topics; a failure storing them is logged as its SQLSTATE (P1733 r4)
  if (result.topics_error) console.error('clarify-draft: topics store failed', { code: result.topics_error });
  if (result.status === 'gone') return json(GONE_BODY, 409, d.cors);
  if (result.status === 'failed') return json(failedBody(t, 'BAD_OUTPUT'), 502, d.cors);
  if (press && outcome.moreTopics === false && outcome.topics.length > 0) await markNoMore(d, t.id);
  console.log('clarify-draft: answered', { state: result.status, cost: outcome.costUsd, topics: press ? outcome.topics.length : null });
  return json({ state: result.status, draft_id: t.id, ...(await planFields(d, result)) }, 200, d.cors);
}

/** P1733: store a "Show 5 more" answer. The server adds only new valid topics; none new means the set is exhausted. */
async function storeMore(d: ClarifyDeps, t: Target, begunRun: ClarifyRun, topics: unknown[], costUsd: number | null, moreTopics: boolean | null): Promise<Response> {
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
  if (added > 0 && moreTopics === false) await markNoMore(d, t.id);
  console.log('clarify-draft: more answered', { added, cost: costUsd });
  return json({ state: added > 0 ? 'done' : 'exhausted', ...idField(t), added }, 200, d.cors);
}

/**
 * Decision 29: after a tap the Mirror never refuses. One firmer retry; a second refusal, a retry that gave nothing to read, or no room left for it is a failure the screen shows
 * with Retry. Both calls are charged (an unknown cost on either charges the reservation).
 */
async function retryAfterPickedRefusal(d: ClarifyDeps, t: Target, begunRun: ClarifyRun, request: GeminiRequest, first: GoodDraft, kept: string[]): Promise<Response> {
  const bad = (cost: number | null) => outputRejected(d, t, begunRun, { ok: false, code: 'bad_output', costUsd: cost });
  if (!hasRoomFor(d, CLARIFY_CALL_TIMEOUT_MS)) return await bad(first.costUsd);
  const firmer: GeminiRequest = { ...request, contents: request.contents.map((c) => ({ ...c, parts: c.parts.map((p, i) => (i === 0 ? { ...p, text: `${POINT_PICKED_FIRMER}\n${p.text}` } : p)) })) };
  const { body } = await d.callModel(firmer);
  const again = body ? parseClarifyResponse(body) : null;
  const sum = first.costUsd === null || !again || again.costUsd === null ? null : first.costUsd + again.costUsd;
  if (!again || !again.ok || again.result.decision === 'refuse') return await bad(sum);
  return await storeAnswer(d, t, begunRun, { ...again, costUsd: sum }, kept);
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
      return await storeMore(d, t, begunRun, onKept, more.costUsd, more.moreTopics);
    }
    const outcome = parseClarifyResponse(body);
    if (!outcome.ok) return await outputRejected(d, t, begunRun, outcome);
    // P1632 decision 28: a topic the Mirror offered is always drafted once picked. A refusal of it is not passed on: the run fails and can be retried
    if (begunRun.scope === 'topic' && outcome.result.decision === 'refuse') return await outputRejected(d, t, begunRun, { ok: false, code: 'bad_output', costUsd: outcome.costUsd });
    // P1632 decision 29: a point the owner tapped a guess for is never refused
    if (begunRun.picked === true && outcome.result.decision === 'refuse') return await retryAfterPickedRefusal(d, t, begunRun, request, outcome, kept);
    return await storeAnswer(d, t, begunRun, outcome, kept);
  } catch (e) {
    console.error('clarify-draft: run threw', { error: (e as Error).name });
    // the model may have been called: charge the reservation
    await failRun(d, t, 'error', begunRun.reserved_usd, begunRun.run_token);
    return json(failedBody(t, 'MODEL_ERROR'), 502, d.cors);
  }
}

async function run(deps: ClarifyDeps, t: Target, ownerId: string): Promise<Response> {
  const inLanguage = inLanguageOf(deps.languageNote, ownerId);
  const d: ClarifyDeps = { ...deps, callModel: async (request, signal) => deps.callModel(await inLanguage(request), signal) };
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
  // P1632: a story draft begins as a story: its own lines, no chat rows. It chains nothing after it
  if (isStoryBegin(begun as { kind?: unknown })) return await runStory(d, t, begun as StoryBegin);
  // P1632 decision 26: a guess run (the Mirror's open question, answered from its context when it can be)
  if (isGuessBegin(begun as { kind?: unknown })) return await runGuess(d, t, begun as GuessBegin);
  const begunRun = begun as ClarifyRun;

  // From here the spend is reserved: nothing below may leave without recording the outcome.
  const built = await buildOrFail(d, t, begunRun);
  if ('response' in built) return built.response;
  return await callAndStore(d, t, begunRun, built.request, built.kept);
}

export async function handleClarifyDraft(req: Request, deps: ClarifyDeps): Promise<Response> {
  // P1632: a multipart POST is an uploaded file to read (file-upload.ts); every other POST is JSON
  if (isMultipart(req)) return await handleClarifyFile(req, { ...deps, startedAt: deps.startedAt ?? (deps.now ?? Date.now)() });
  // the invocation's start: the press-then-story step measures its remaining time from here
  const d: ClarifyDeps = { ...deps, startedAt: deps.startedAt ?? (deps.now ?? Date.now)() };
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
