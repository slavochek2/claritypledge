/**
 * @file clarify-topics-service.ts
 * @description P1733: the client calls for the topic list of a Clarify press (read the sets, pick a topic, "Show 5 more"). Every rule lives in the
 * database functions and the `clarify-draft` edge function; busy, capped and failed are values the screen shows. A call that cannot be made throws.
 */
import { supabase } from '@/lib/supabase';
import { clearListReturnCache } from '@/lib/list-return-cache';
import type { ClarifyDraftState } from './clarify-service';
import { str, type Row } from './clarify-draft-map';

export type ClarifyTopicScope = 'message' | 'thread' | 'chat' | 'recording' | 'file';
export type ClarifyMoreState = 'idle' | 'running' | 'failed' | 'capped' | 'exhausted';

export interface ClarifyTopic {
  id: string;
  /** Model text: drawn as plain text only. */
  label: string;
  /** A short verbatim quote (model-adjacent text): plain text only. */
  quote: string | null;
  anchorMinute: number | null;
  run: number;
  /** The draft a pick made, or null (never picked, or that draft was deleted). */
  draftId: string | null;
  draftState: ClarifyDraftState | null;
}

export interface ClarifyTopicSet {
  id: string;
  pressDraftId: string | null;
  scope: ClarifyTopicScope;
  createdAt: string;
  partialMinutes: number | null;
  partialMessages: number | null;
  moreRuns: number;
  moreState: ClarifyMoreState;
  topics: ClarifyTopic[];
  /** P1632 decision 34: the press found several points, so its own draft waits until the owner taps its topic. That topic then reads as not drafted. */
  pressHidden?: boolean;
}

export type PickTopicResult = { status: 'started'; draftId: string } | { status: 'open'; draftId: string } | { status: 'busy' };
export type MoreTopicsResult = 'done' | 'exhausted' | 'cap_reached' | 'running' | 'capped' | 'failed';

const SCOPES: ClarifyTopicScope[] = ['message', 'thread', 'chat', 'recording', 'file'];
const MORE_STATES: ClarifyMoreState[] = ['idle', 'running', 'failed', 'capped', 'exhausted'];
const DRAFT_STATES: ClarifyDraftState[] = ['queued', 'running', 'done', 'refused', 'failed', 'capped'];
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null);

function mapTopic(raw: unknown): ClarifyTopic | null {
  const t = (raw ?? {}) as Row;
  const id = str(t.id);
  if (!id || typeof t.label !== 'string') return null;
  return {
    id, label: t.label, quote: str(t.quote), anchorMinute: int(t.anchor_minute), run: int(t.run) ?? 0,
    draftId: str(t.draft_id), draftState: DRAFT_STATES.find((s) => s === t.draft_state) ?? null,
  };
}

export function mapTopicSet(raw: unknown): ClarifyTopicSet | null {
  const s = (raw ?? {}) as Row;
  const id = str(s.id);
  const scope = SCOPES.find((x) => x === s.scope);
  if (!id || !scope) return null;
  const pressDraftId = str(s.press_draft_id);
  const pressHidden = s.press_hidden === true && pressDraftId !== null;
  const read = Array.isArray(s.topics) ? s.topics.map(mapTopic).filter((t): t is ClarifyTopic => t !== null) : [];
  // the hidden press draft's topic is a choice like the others: a tap on it shows that draft (the server answers `open`, no model call)
  const topics = pressHidden ? read.map((t) => (t.draftId === pressDraftId ? { ...t, draftId: null, draftState: null } : t)) : read;
  return {
    id, scope, topics, pressDraftId, pressHidden, createdAt: str(s.created_at) ?? '',
    partialMinutes: int(s.partial_minutes), partialMessages: int(s.partial_messages), moreRuns: int(s.more_runs) ?? 0,
    moreState: MORE_STATES.find((x) => x === s.more_state) ?? 'idle',
  };
}

/** The topic sets of one Clarify thread. Owner only: anyone else gets none. */
export async function getClarifyTopics(threadRoot: string): Promise<ClarifyTopicSet[]> {
  const { data, error } = await supabase.rpc('get_clarify_topics', { p_thread_root: threadRoot });
  if (error) throw new Error(`get_clarify_topics failed: ${error.message}`);
  return (Array.isArray(data) ? data : []).map(mapTopicSet).filter((s): s is ClarifyTopicSet => s !== null);
}

/** Picking a topic: `started` means a new draft was queued (the caller runs it), `open` means one already exists. */
export async function pickClarifyTopic(topicId: string): Promise<PickTopicResult> {
  const { data, error } = await supabase.rpc('clarify_topic_pick', { p_topic: topicId });
  clearListReturnCache(); // a pick writes a clarify_drafts row, a table the list-return cache holds (P1364)
  if (error) throw new Error(`clarify_topic_pick failed: ${error.message}`);
  const r = (data ?? {}) as Row;
  const draftId = str(r.draft_id);
  if (r.status === 'started' && draftId) return { status: 'started', draftId };
  if (r.status === 'open' && draftId) return { status: 'open', draftId };
  if (r.status === 'busy') return { status: 'busy' };
  throw new Error('clarify_topic_pick: unexpected answer');
}

const MORE_ANSWERS: MoreTopicsResult[] = ['done', 'exhausted', 'cap_reached', 'running', 'capped'];

/** "Show 5 more": synchronous, so when it returns the new topics are stored. A non-2xx answer is read for its state when the body allows. */
export async function invokeClarifyTopicsMore(setId: string): Promise<MoreTopicsResult> {
  try {
    const { data, error } = await supabase.functions.invoke('clarify-draft', { body: { topic_set_id: setId } });
    clearListReturnCache(); // the run wrote topic rows (P1364)
    if (error) {
      const ctx = (error as { context?: Response }).context;
      if (ctx?.status === 429) return 'capped';
      return 'failed';
    }
    const state = (data as Row | null)?.state;
    return MORE_ANSWERS.find((s) => s === state) ?? 'failed';
  } catch {
    return 'failed';
  }
}
