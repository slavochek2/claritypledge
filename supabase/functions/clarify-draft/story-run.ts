/**
 * P1632: one story run, from a begin result with kind 'story' to the stored answer. The model sees only the owner's lines, the owner's correction and
 * the draft being corrected (clarify-story.ts). The answer is stored through _clarify_complete_run, which hands a story draft to _clarify_story_complete:
 *
 *   200 { state: 'done', draft_id }                      the story is stored
 *   200 { state: 'refused', draft_id, ask: true }        the Mirror asks instead: the model said "ask", or a sentence cited nothing / a line it was not given
 *   409 GONE                                             the draft is no longer running under this run's token
 *   422 TOO_LARGE | 429 capped | 502 failed + code       as for a point: the reservation is released or charged by what ran
 *
 * After begin ANY failure records `_clarify_fail`: the model never ran -> released; it may have run -> charged in full (spec Cost Budget).
 */

import type { GeminiRequest } from '../_shared/mirror-agent.ts';
import { buildStoryRequest, parseStoryResponse, type StoryFirmer, type StoryOutcome, type StoryRun } from './clarify-story.ts';
import { jsonbSafe } from './clarify-parse.ts';
import { CLARIFY_CALL_TIMEOUT_MS } from './clarify-model.ts';
import { GONE_BODY, beginAnswer, beginWithRetry, failRun, failedBody, hasRoomFor, json, modelFailed, outputRejected, type ClarifyDeps, type Reserved, type Target } from './handler-common.ts';

/** What _clarify_story_begin returns for a run. */
export interface StoryBegin extends StoryRun, Reserved {
  status: 'run';
  kind: 'story';
  draft_id: string;
  owner_id: string;
}

export const isStoryBegin = (b: { kind?: unknown }): b is StoryBegin => b.kind === 'story';

/** Store the answer and say what state the draft ended in. */
async function storeStory(d: ClarifyDeps, t: Target, begun: StoryBegin, result: Record<string, unknown>, costUsd: number | null, why: string): Promise<Response> {
  const usd = costUsd ?? begun.reserved_usd;
  const { data: done, error } = await d.rpc('_clarify_complete_run', { p_draft: t.id, p_result: jsonbSafe(result), p_usd: usd, p_run: begun.run_token, p_topics: null, p_kept: null });
  if (error || !done) {
    console.error('clarify-draft: story complete failed', { code: error?.code });
    await failRun(d, t, 'complete', usd, begun.run_token);
    return json(failedBody(t, 'MODEL_ERROR'), 502, d.cors);
  }
  const status = (done as { status?: string }).status;
  if (status === 'gone') return json(GONE_BODY, 409, d.cors);
  if (status === 'failed') {
    console.log('clarify-draft: story rejected by the database', { code: (done as { code?: string }).code, cited: Array.isArray(result.cited) ? result.cited.length : null });
    return json(failedBody(t, 'BAD_OUTPUT'), 502, d.cors);
  }
  console.log('clarify-draft: story answered', { state: status, why, cost: costUsd });
  if (status === 'refused') return json({ state: 'refused', draft_id: t.id, ask: true }, 200, d.cors);
  return json({ state: 'done', draft_id: t.id }, 200, d.cors);
}

/** The model's body as the story it is, or the ask a thrown-away draft turns into. */
async function answerStory(d: ClarifyDeps, t: Target, begun: StoryBegin, body: unknown, extraCost: number | null = 0): Promise<Response> {
  const parsed = parseStoryResponse(body, begun, true); // violations never fail a picked story; they are counted below
  // an unknown cost on the other call charges the reservation (costUsd null), never only the kept call
  const outcome = extraCost === null ? { ...parsed, costUsd: null } : extraCost > 0 && parsed.costUsd !== null ? { ...parsed, costUsd: parsed.costUsd + extraCost } : parsed;
  // spec section 6: a sentence that cites nothing, or a line outside the given set, throws the draft away and the Mirror asks. That is an answer, not a failure.
  if (!outcome.ok) console.log('clarify-draft: story rejected', { code: outcome.code, cost: outcome.costUsd }); // the reason only, never the text
  // after a pick the Mirror never asks: an uncited story was retried once and now fails (shown with Retry); a typed answer's uncited story is the question
  if (!outcome.ok && outcome.code === 'uncited' && !begun.owner_topic) return await storeStory(d, t, begun, { decision: 'ask' }, outcome.costUsd, 'uncited');
  if (!outcome.ok) return await outputRejected(d, t, begun, outcome.code === 'asked' || outcome.code === 'rewrite' || outcome.code === 'uncited' ? { ...outcome, code: 'bad_output' } : outcome);
  if (outcome.decision === 'ask') return await storeStory(d, t, begun, { decision: 'ask' }, outcome.costUsd, 'ask');
  if (outcome.violations) console.log('clarify-draft: story voice check', { violations: outcome.violations }); // counts only, never text
  if (outcome.trimmed) console.log('clarify-draft: story cut to two sentences', { trimmed: outcome.trimmed }); // the intention alone supports at most two; count only
  return await storeStory(d, t, begun, { decision: 'story', text: outcome.text, cited: outcome.cited }, outcome.costUsd, 'story');
}

/** Build the request; a failure here releases the reservation (the model never ran). */
async function buildStoryOrFail(d: ClarifyDeps, t: Target, begun: StoryBegin): Promise<GeminiRequest | Response> {
  try {
    const built = buildStoryRequest(begun);
    if (built) return built;
    await failRun(d, t, 'too_large', null, begun.run_token);
    return json(failedBody(t, 'TOO_LARGE'), 422, d.cors);
  } catch (e) {
    console.error('clarify-draft: story build failed', { error: (e as Error).name });
    await failRun(d, t, 'build', null, begun.run_token);
    return json(failedBody(t, 'BUILD'), 500, d.cors);
  }
}

/** Which firmer retry a first answer earns, or null when it earns none: "ask" and an uncited story after a pick, a story that reused the owner's lines or spoke to the partner. */
function firmerFor(first: StoryOutcome, begun: StoryBegin): StoryFirmer {
  if (first.ok) return false;
  if (first.code === 'asked') return 'ask';
  if (first.code === 'uncited' && begun.owner_topic) return 'uncited';
  return first.code === 'rewrite' ? 'rewrite' : false;
}

/**
 * After a pick "ask" is not an answer (founder: a tap drafts at once), and a story that reuses the owner's lines, speaks to the partner or cites a line it was not given is written
 * again once. The first call's cost is charged with the retry. A retry that is no story keeps the first one when that was a story; two stories keep the one with fewer violations
 * (a tie keeps the retry's). When neither is a story the run fails (answerStory), shown with Retry.
 */
async function retryOnce(d: ClarifyDeps, begun: StoryBegin, body: unknown): Promise<{ answer: unknown; extra: number | null }> {
  const first = parseStoryResponse(body, begun);
  const firmer = firmerFor(first, begun);
  // no room left in the invocation for a second call: the first answer stands (read leniently), as a guess run's retry does
  if (!firmer || !hasRoomFor(d, CLARIFY_CALL_TIMEOUT_MS)) return { answer: body, extra: 0 };
  const firm = buildStoryRequest(begun, firmer);
  const again = firm ? await d.callModel(firm) : null;
  // the retry was called but gave nothing to read: its cost is unknown, so the reservation is charged
  if (!again?.body) return { answer: body, extra: again ? null : 0 };
  const a = parseStoryResponse(body, begun, true);
  const b = parseStoryResponse(again.body, begun, true);
  const aViolations = a.ok && a.decision === 'story' ? (a.violations ?? 0) : null;
  const bViolations = b.ok && b.decision === 'story' ? (b.violations ?? 0) : null;
  const keepFirst = aViolations !== null && (bViolations === null || aViolations < bViolations);
  // both calls are paid: the kept call's cost is read from its own answer, the other one's is added here
  return keepFirst ? { answer: body, extra: b.costUsd } : { answer: again.body, extra: first.costUsd };
}

/** Runs one story from its begin result. Never throws: every way out after begin has recorded the outcome. */
export async function runStory(d: ClarifyDeps, t: Target, begun: StoryBegin): Promise<Response> {
  const request = await buildStoryOrFail(d, t, begun);
  if (request instanceof Response) return request;
  try {
    const { status, body } = await d.callModel(request);
    if (!body) return await modelFailed(d, t, begun, status);
    const { answer, extra } = await retryOnce(d, begun, body);
    return await answerStory(d, t, begun, answer, extra);
  } catch (e) {
    console.error('clarify-draft: story run threw', { error: (e as Error).name, m: (e as Error).message });
    // the model may have been called: charge the reservation
    await failRun(d, t, 'error', begun.reserved_usd, begun.run_token);
    return json(failedBody(t, 'MODEL_ERROR'), 502, d.cors);
  }
}

/** The state a story run's answer carries, for the press (or guess run) that started it. */
export async function stateOf(res: Response): Promise<{ state: string; ask?: true }> {
  const body = await res.json() as { state?: string; code?: string; ask?: boolean };
  if (body.state) return body.ask ? { state: body.state, ask: true } : { state: body.state };
  return { state: body.code === 'GONE' ? 'gone' : 'failed' };
}

/**
 * Spec section 1: when the story comes first, "the same press runs two calls in a row". The press's completion names the waiting story draft and says
 * `queued`; this runs that one draft, once, and never another after it. A guess run that decided to draft does the same for its own draft. Whatever
 * happens here the first call's answer stands: nothing below throws.
 */
export async function storyAfterPress(d: ClarifyDeps, storyId: string): Promise<{ state: string; ask?: true }> {
  const t: Target = { kind: 'draft', id: storyId };
  try {
    const { data, error } = await beginWithRetry(d, '_clarify_begin_run', { p_draft: storyId });
    const b = data as { status?: string; kind?: string; run_token?: string; reserved_usd?: number } | null;
    // the story stays queued: the client reads the thread and the draft is retried from there
    if (error || !b || typeof b.status !== 'string') return { state: 'queued' };
    if (b.status === 'run' && !isStoryBegin(b)) {
      await failRun(d, t, 'not_story', null, b.run_token ?? null); // a plan that queued a non-story draft: release what begin reserved
      return { state: 'failed' };
    }
    const early = beginAnswer(d, t, b.status);
    if (early) return await stateOf(early);
    return await stateOf(await runStory(d, t, data as StoryBegin));
  } catch (e) {
    console.error('clarify-draft: story after press threw', { error: (e as Error).name });
    return { state: 'failed' };
  }
}
