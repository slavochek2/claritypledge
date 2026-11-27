/**
 * P1631/P1733: what comes back from the model, reduced to what the server stores (D6). Split out of clarify-model.ts (file size); clarify-model.ts
 * re-exports everything here, so callers import from either.
 */

import { costUsd, type GeminiUsage } from '../_shared/mirror-agent.ts';
import type { RawGeminiResponse } from '../_shared/raw-gemini-response.ts';

/** What the server stores (D6): never a model free-text field. */
export type ClarifyResult =
  | { decision: 'draft'; statement: string; cited: { a: string[]; b: string[] }; target: unknown }
  | { decision: 'refuse'; suggestions: string[] };

/**
 * P1733: one topic as the model gave it, bounded in size only. The server (`_clarify_topics_add`) does the real validation: row ids must be
 * in the stored read set, the label is cut to 80 characters with '#' removed, the quote is kept only if it occurs exactly in a cited row.
 */
export interface ModelTopic { label: string; row_ids: string[]; quote: string | null; drafted: boolean }

export type ClarifyOutcome =
  | { ok: true; result: ClarifyResult; topics: ModelTopic[]; costUsd: number | null }
  | { ok: false; code: 'blocked' | 'empty' | 'bad_output'; costUsd: number | null };

export type TopicsMoreOutcome =
  | { ok: true; topics: ModelTopic[]; costUsd: number | null }
  | { ok: false; code: 'blocked' | 'empty' | 'bad_output'; costUsd: number | null };

const strings = (v: unknown, max: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, max) : [];

/** The model's `topics` reduced to what the server validates: at most 20 entries, a label of at most 200 characters (the server keeps 80). */
export function topicsOf(v: unknown): ModelTopic[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 20).flatMap((t): ModelTopic[] => {
    if (!t || typeof t !== 'object' || Array.isArray(t)) return [];
    const o = t as Record<string, unknown>;
    if (typeof o.label !== 'string') return [];
    return [{ label: o.label.slice(0, 200), row_ids: strings(o.row_ids, 20), quote: typeof o.quote === 'string' ? o.quote.slice(0, 400) : null, drafted: o.drafted === true }];
  });
}

/**
 * "Show 5 more": only the rows the model was actually sent can back a new topic. `shown_topics` names earlier topics' row ids, and the input trim can drop
 * a row from `transcript_rows` while its id stays visible there, so a new topic citing it would rest on text this run never read. Such ids are removed,
 * and a topic left with none is dropped. (A press already binds its set to the kept rows on the server: `_clarify_topics_store`'s p_kept.)
 */
export function topicsOnKeptRows(topics: ModelTopic[], kept: readonly string[]): ModelTopic[] {
  const sent = new Set(kept);
  return topics.flatMap((t) => {
    const rowIds = t.row_ids.filter((id) => sent.has(id));
    return rowIds.length > 0 ? [{ ...t, row_ids: rowIds }] : [];
  });
}

/** The reply text of a Gemini response: thought parts dropped, a stray code fence removed. */
function replyText(r: RawGeminiResponse): string {
  const text = (r.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => p && p.thought !== true && typeof p.text === 'string').map((p) => p.text as string).join('').trim();
  return text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
}

type Reply = { obj: Record<string, unknown>; cost: number | null } | { code: 'blocked' | 'empty' | 'bad_output'; cost: number | null };

/** The JSON object a Gemini response carries, or why there is none. */
function readReply(response: unknown): Reply {
  const r = (response ?? {}) as RawGeminiResponse;
  const cost = costUsd(r.usageMetadata as GeminiUsage | undefined);
  if (r.promptFeedback?.blockReason) return { code: 'blocked', cost };
  const finish = r.candidates?.[0]?.finishReason;
  if (finish && ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION'].includes(finish)) return { code: 'blocked', cost };
  const text = replyText(r);
  if (!text) return { code: 'empty', cost };
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return { obj: parsed as Record<string, unknown>, cost };
  } catch {
    return { code: 'bad_output', cost };
  }
}

export function parseClarifyResponse(response: unknown): ClarifyOutcome {
  const reply = readReply(response);
  if ('code' in reply) return { ok: false, code: reply.code, costUsd: reply.cost };
  const { obj, cost } = reply;
  const topics = topicsOf(obj.topics);
  if (obj.decision === 'refuse') {
    return { ok: true, costUsd: cost, topics, result: { decision: 'refuse', suggestions: strings(obj.suggestions, 3).map((s) => s.trim()).filter(Boolean) } };
  }
  const point = obj.point as Record<string, unknown> | null | undefined;
  if (obj.decision !== 'draft' || !point || typeof point !== 'object' || typeof point.statement !== 'string') {
    return { ok: false, code: 'bad_output', costUsd: cost };
  }
  const side = (k: 'side_a' | 'side_b') => strings((point[k] as { row_ids?: unknown } | undefined)?.row_ids, 20);
  return { ok: true, costUsd: cost, topics, result: { decision: 'draft', statement: point.statement.trim(), cited: { a: side('side_a'), b: side('side_b') }, target: obj.target ?? null } };
}

/** P1733: a "Show 5 more" answer is `{"topics": [...]}`; an empty array means no new topic. Anything else is bad output. */
export function parseTopicsMoreResponse(response: unknown): TopicsMoreOutcome {
  const reply = readReply(response);
  if ('code' in reply) return { ok: false, code: reply.code, costUsd: reply.cost };
  if (!Array.isArray(reply.obj.topics)) return { ok: false, code: 'bad_output', costUsd: reply.cost };
  return { ok: true, topics: topicsOf(reply.obj.topics), costUsd: reply.cost };
}
