/**
 * P1631/P1733: what comes back from the model, reduced to what the server stores (D6). Split out of clarify-model.ts (file size); clarify-model.ts
 * re-exports everything here, so callers import from either.
 */

import { costUsd, type GeminiUsage } from '../_shared/mirror-agent.ts';
import type { RawGeminiResponse } from '../_shared/raw-gemini-response.ts';

/** What the server stores (D6): never a model free-text field. */
export type ClarifyResult =
  | { decision: 'draft'; statement: string; cited: { a: string[]; b: string[] }; target: string | null }
  | { decision: 'refuse'; suggestions: string[] };

/**
 * P1733: one topic as the model gave it, bounded in size only. The server (`_clarify_topics_add`) does the real validation: row ids must be
 * in the stored read set, the label is cut to 80 characters with '#' removed, the quote is kept only if it occurs exactly in a cited row.
 */
export interface ModelTopic { label: string; row_ids: string[]; quote: string | null; drafted: boolean; /** P1632: rows holding a reason; absent unless the run asked (want_reasons). */ reason_row_ids?: string[] }

export type ClarifyOutcome =
  | { ok: true; result: ClarifyResult; topics: ModelTopic[]; moreTopics: boolean | null; costUsd: number | null }
  | { ok: false; code: 'blocked' | 'empty' | 'bad_output'; costUsd: number | null };

export type TopicsMoreOutcome =
  | { ok: true; topics: ModelTopic[]; moreTopics: boolean | null; costUsd: number | null }
  | { ok: false; code: 'blocked' | 'empty' | 'bad_output'; costUsd: number | null };

export const strings = (v: unknown, max: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, max) : [];

/**
 * Text PostgreSQL's jsonb accepts: a NUL is dropped and a lone surrogate becomes U+FFFD. jsonb refuses both (22P05, 22P02), and the model's answer and
 * its topics travel in one call, so one such character anywhere would fail the whole press (Opus r14 F5, Codex r14b #4, Opus r14b F1).
 */
const jsonbText = (s: string): string =>
  s.split('\u0000').join('').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');

/**
 * The model's `target` as the server reads it: a string, or null when absent. Anything else becomes 'invalid', which the server refuses as bad output,
 * as it refused the object's text before; nothing nested reaches jsonbSafe, so a deeply nested value cannot overflow it (Opus r15 F3).
 */
const targetOf = (t: unknown): string | null => (typeof t === 'string' ? t : t === undefined || t === null ? null : 'invalid');

/** At most n characters, counted by code point, as jsonb-safe text: a cut never splits a surrogate pair. */
export const cutText = (s: string, n: number): string => Array.from(jsonbText(s)).slice(0, n).join('');

/** Every string inside a value made jsonb-safe, at any depth: what the handler sends to the database from the model's answer (parsed JSON: plain objects, arrays and primitives only). */
export function jsonbSafe<T>(v: T): T {
  if (typeof v === 'string') return jsonbText(v) as T;
  if (Array.isArray(v)) return v.map((e) => jsonbSafe(e)) as T;
  // a key that is not jsonb-safe is dropped rather than rewritten, so it can never overwrite a real key (Codex r15 #6)
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => jsonbText(k) === k).map(([k, e]) => [k, jsonbSafe(e)])) as T;
  return v;
}

/** The model's `topics` reduced to what the server validates: at most 20 entries, each label in the exact form the server stores (at most 80 characters). */
export function topicsOf(v: unknown): ModelTopic[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 20).flatMap((t): ModelTopic[] => {
    if (!t || typeof t !== 'object' || Array.isArray(t)) return [];
    const o = t as Record<string, unknown>;
    if (typeof o.label !== 'string') return [];
    if (o.disagreement === false) return []; // P1632 decision 28: a topic the model itself rates as having no disagreement is never offered
    // The server's label rule (_clarify_topics_add) removes '#', collapses [[:space:]], trims and keeps 80 characters, and its [[:space:]] depends on the
    // database locale. So the label is sent already in a form that rule leaves unchanged under ICU and standard glibc locales of a UTF-8 database:
    // '#' removed, every control character and U+180E made a space (U+0000 is already gone: jsonbText), whitespace collapsed to one U+0020, trimmed,
    // cut to 80 code points (as left() counts) and trimmed again. Every character those locales count as space is \s, \p{Cc} or U+180E (older ICU
    // and glibc tables), so the only one left is U+0020, single and inside. What is sent is what is stored, and the
    // empty check runs on it: a label empty here is no topic, so an answer of only such labels is bad output and never "no more topics", which would
    // mark the set exhausted for good (Opus r16, Codex r17 #4, Codex r18 #2). Sanitized first: a NUL-only label is empty (Codex r15 #1)
    const label = cutText(jsonbText(o.label).replace(/#/g, '').replace(/[\p{Cc}\u180E]/gu, ' ').replace(/\s+/g, ' ').trim(), 80).trim();
    if (label === '') return [];
    return [{ label, row_ids: strings(o.row_ids, 20), quote: typeof o.quote === 'string' ? cutText(o.quote, 400) : null, drafted: o.drafted === true, ...(Array.isArray(o.reason_row_ids) ? { reason_row_ids: strings(o.reason_row_ids, 8) } : {}) }];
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
    return rowIds.length > 0 ? [{ ...t, row_ids: rowIds, ...(t.reason_row_ids ? { reason_row_ids: t.reason_row_ids.filter((id) => sent.has(id)) } : {}) }] : [];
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
export function readReply(response: unknown): Reply {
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

/** P1632 decision 28: whether the model says more topics exist; null when it did not say (then "Show 5 more" stays offered as before). */
const moreOf = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

export function parseClarifyResponse(response: unknown): ClarifyOutcome {
  const reply = readReply(response);
  if ('code' in reply) return { ok: false, code: reply.code, costUsd: reply.cost };
  const { obj, cost } = reply;
  const topics = topicsOf(obj.topics);
  if (obj.decision === 'refuse') {
    return { ok: true, costUsd: cost, topics, moreTopics: moreOf(obj.more_topics), result: { decision: 'refuse', suggestions: strings(obj.suggestions, 3).map((s) => s.trim()).filter(Boolean) } };
  }
  const point = obj.point as Record<string, unknown> | null | undefined;
  if (obj.decision !== 'draft' || !point || typeof point !== 'object' || typeof point.statement !== 'string') {
    return { ok: false, code: 'bad_output', costUsd: cost };
  }
  const side = (k: 'side_a' | 'side_b') => strings((point[k] as { row_ids?: unknown } | undefined)?.row_ids, 20);
  return { ok: true, costUsd: cost, topics, moreTopics: moreOf(obj.more_topics), result: { decision: 'draft', statement: point.statement.trim(), cited: { a: side('side_a'), b: side('side_b') }, target: targetOf(obj.target) } };
}

/** P1733: a "Show 5 more" answer is `{"topics": [...]}`; an empty array means no new topic. Anything else is bad output. */
export function parseTopicsMoreResponse(response: unknown): TopicsMoreOutcome {
  const reply = readReply(response);
  if ('code' in reply) return { ok: false, code: reply.code, costUsd: reply.cost };
  if (!Array.isArray(reply.obj.topics)) return { ok: false, code: 'bad_output', costUsd: reply.cost };
  const topics = topicsOf(reply.obj.topics);
  // P1733 r12: entries that were all invalid (no label) are bad output, not "no more": storing nothing would mark the set exhausted for good. Entries
  // whose row ids are all unusable are the handler's check, after topicsOnKeptRows (handler.ts)
  if (reply.obj.topics.length > 0 && topics.length === 0) return { ok: false, code: 'bad_output', costUsd: reply.cost };
  return { ok: true, topics, moreTopics: moreOf(reply.obj.more_topics), costUsd: reply.cost };
}
