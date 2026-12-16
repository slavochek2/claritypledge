/**
 * P1632 decision 26: one guess run, from a begin result with kind 'guess' to the stored answer. Complete is `_clarify_complete_run(p_draft, p_result,
 * p_usd, p_run, NULL, NULL)` with one of {decision:'guesses', guesses:[...]} | {decision:'ask'} | {decision:'draft'} (fix15.md section 5).
 *
 *   200 { state: 'guesses' | 'ask', draft_id }                 guesses are showing / the question stands as today
 *   200 { state: 'queued', draft_id, next_state }              the context held the answer: the same draft is now a story run. It runs in this
 *                                                              invocation when time allows (next_state = its outcome), else it stays queued
 *   200 { state: 'gone', draft_id }                            the owner answered meanwhile: the run was cancelled, the result is discarded (normal)
 *   422 TOO_LARGE | 429 capped | 502 failed + code as for a story
 * The guesses themselves are NOT in the answer: the screen reads them from the thread. After begin ANY failure records `_clarify_fail`: a failed guess
 * run reads as the question again (the server's rule), so nothing is lost. Logging: fixed codes and counts only, never a guess or a context text.
 */

import type { GeminiRequest } from '../_shared/mirror-agent.ts';
import { jsonbSafe } from './clarify-parse.ts';
import { CLARIFY_CALL_TIMEOUT_MS } from './clarify-model.ts';
import { buildGuessRequest, contextHolds, parseGuessResponse, type GuessOutcome, type GuessRun } from './guess-model.ts';
import { failRun, failedBody, hasRoomFor, json, modelFailed, outputRejected, type ClarifyDeps, type Reserved, type Target } from './handler-common.ts';
import { storyAfterPress } from './story-run.ts';

/** What _clarify_begin_run returns for a guess run. */
export interface GuessBegin extends GuessRun, Reserved {
  status: 'run';
  kind: 'guess';
  draft_id: string;
  owner_id: string;
}

export const isGuessBegin = (b: { kind?: unknown }): b is GuessBegin => b.kind === 'guess';

type Stored = { status?: string; draft_id?: string; dropped?: number };

/** The story that follows a 'draft' decision: run now when the invocation has room for its call, else leave it queued for the client. */
async function draftNext(d: ClarifyDeps, t: Target): Promise<Record<string, unknown>> {
  if (!hasRoomFor(d, CLARIFY_CALL_TIMEOUT_MS)) return { next_state: 'queued' };
  const next = await storyAfterPress(d, t.id);
  return { next_state: next.state, ...(next.ask ? { next_ask: true } : {}) };
}

async function storeGuess(d: ClarifyDeps, t: Target, begun: GuessBegin, result: Record<string, unknown>, costUsd: number | null, dropped: number): Promise<Response> {
  const usd = costUsd ?? begun.reserved_usd;
  const { data: done, error } = await d.rpc('_clarify_complete_run', { p_draft: t.id, p_result: jsonbSafe(result), p_usd: usd, p_run: begun.run_token, p_topics: null, p_kept: null });
  if (error || !done) {
    console.error('clarify-draft: guess complete failed', { code: error?.code });
    await failRun(d, t, 'complete', usd, begun.run_token);
    return json(failedBody(t, 'MODEL_ERROR'), 502, d.cors);
  }
  const stored = done as Stored;
  // the owner answered while this ran: SQL cancelled the run and settled what was spent. Normal, not an error: no retry, no fail record
  if (stored.status === 'gone') return json({ state: 'gone', draft_id: t.id }, 200, d.cors);
  if (stored.status !== 'guesses' && stored.status !== 'ask' && stored.status !== 'queued') return json(failedBody(t, 'BAD_OUTPUT'), 502, d.cors);
  // the server may drop more (its own 8-word check, speaker labels): its count is logged beside ours
  console.log('clarify-draft: guess answered', { state: stored.status, decision: result.decision, dropped, server_dropped: stored.dropped ?? 0, cost: costUsd });
  const body = { state: stored.status, draft_id: t.id };
  return json(stored.status === 'queued' ? { ...body, ...(await draftNext(d, t)) } : body, 200, d.cors);
}

async function buildGuessOrFail(d: ClarifyDeps, t: Target, begun: GuessBegin): Promise<GeminiRequest | Response> {
  try {
    const built = buildGuessRequest(begun);
    if (built) return built;
    await failRun(d, t, 'too_large', null, begun.run_token);
    return json(failedBody(t, 'TOO_LARGE'), 422, d.cors);
  } catch (e) {
    console.error('clarify-draft: guess build failed', { error: (e as Error).name });
    await failRun(d, t, 'build', null, begun.run_token);
    return json(failedBody(t, 'BUILD'), 500, d.cors);
  }
}

/**
 * The firmer second call. `ran` is true once the call was made, whether or not it gave anything to read: its cost is then charged with the first (unknown cost
 * counts as the reservation). `outcome` is null when it gave nothing to read, and the first answer then stands.
 */
async function retryFirmer(d: ClarifyDeps, begun: GuessBegin): Promise<{ ran: boolean; outcome: GuessOutcome | null }> {
  const request = buildGuessRequest(begun, true);
  if (!request) return { ran: false, outcome: null };
  const { body } = await d.callModel(request);
  if (!body) return { ran: true, outcome: null };
  const outcome = parseGuessResponse(body, begun);
  return { ran: true, outcome: outcome.ok ? outcome : { ...outcome, ok: false } };
}

/** Runs one guess run from its begin result. Never throws: every way out after begin has recorded the outcome. */
export async function runGuess(d: ClarifyDeps, t: Target, begun: GuessBegin): Promise<Response> {
  const request = await buildGuessOrFail(d, t, begun);
  if (request instanceof Response) return request;
  try {
    const { status, body } = await d.callModel(request);
    if (!body) return await modelFailed(d, t, begun, status);
    let outcome = parseGuessResponse(body, begun);
    if (!outcome.ok) return await outputRejected(d, t, begun, outcome);
    let cost = outcome.costUsd;
    // founder, decision 26: with anything in the context "ask" is not an answer. One retry with a firmer instruction, then the question stands
    if (outcome.decision === 'ask' && contextHolds(begun) && hasRoomFor(d, CLARIFY_CALL_TIMEOUT_MS)) {
      const { ran, outcome: again } = await retryFirmer(d, begun);
      // a call that ran with no usage (or no body) makes the run's cost unknown: the reservation is charged, never 0
      if (ran) cost = cost === null || !again || again.costUsd === null ? null : cost + again.costUsd;
      if (again?.ok) outcome = again;
    }
    const result = outcome.decision === 'guesses' ? { decision: 'guesses', guesses: outcome.guesses } : { decision: outcome.decision };
    return await storeGuess(d, t, begun, result, cost, outcome.dropped);
  } catch (e) {
    console.error('clarify-draft: guess run threw', { error: (e as Error).name });
    // the model may have been called: charge the reservation
    await failRun(d, t, 'error', begun.reserved_usd, begun.run_token);
    return json(failedBody(t, 'MODEL_ERROR'), 502, d.cors);
  }
}
