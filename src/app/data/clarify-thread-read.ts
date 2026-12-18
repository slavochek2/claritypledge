/**
 * @file clarify-thread-read.ts
 * @description The read of one Clarify thread's drafts, and which thread has a draft being made. Its own module since P1744 gave it a cancel signal (a poll read past its deadline is
 * aborted, because withDeadline alone stops the wait, never the request). Re-exported from clarify-service, which callers and mocks use.
 */
import { supabase } from '@/lib/supabase';
import type { ClarifyDraft } from './clarify-service';
import type { ClarifyStartKind, ClarifyThreadMode, ClarifyThreadStart } from './clarify-story-types';
import { mapDraft, str, type Row } from './clarify-draft-map';

const START_KINDS: ClarifyStartKind[] = ['story', 'for_point', 'for_story', 'for_doc'];

/** P1632: the drafts, plus what the next typed message will do (`mode`) and how long it may be. Both absent on an old answer. */
export type ClarifyThread = ClarifyDraft[] & { mode?: ClarifyThreadMode; messageLimit?: number; start?: ClarifyThreadStart };

/** The drafts of one Clarify thread, oldest first. Owner only: anyone else gets none. `signal` cancels the request. */
export async function getClarifyThread(threadRoot: string, signal?: AbortSignal): Promise<ClarifyThread> {
  const ask = supabase.rpc('get_clarify_thread', { p_thread_root: threadRoot });
  // with no signal the query is sent as before (test doubles of rpc are plain promises)
  const { data, error } = await (signal ? ask.abortSignal(signal) : ask);
  if (error) {
    throw new Error(`get_clarify_thread failed: ${error.message}`);
  }
  const list = Array.isArray(data) ? data : Array.isArray((data as Row | null)?.drafts) ? ((data as Row).drafts as unknown[]) : [];
  const drafts: ClarifyThread = list.map(mapDraft).filter((d): d is ClarifyDraft => d !== null);
  const r = (Array.isArray(data) ? {} : data ?? {}) as Row;
  const mode = str(r.mode);
  if (mode) drafts.mode = mode as ClarifyThreadMode;
  if (typeof r.message_limit === 'number') drafts.messageLimit = r.message_limit;
  const start = r.start as Row | null | undefined;
  if (start) {
    const kind = START_KINDS.find((k) => k === start.kind);
    drafts.start = { ...(kind ? { kind } : {}), pointId: str(start.point_id), storyId: str(start.story_id), docId: str(start.doc_id), existingStoryId: str(start.existing_story_id) };
  }
  return drafts;
}

/**
 * P1846: the thread of the caller's own draft being made (one at most), or null when there is none. A start call answers `busy` without
 * naming it; the owner may read these rows themselves (policy clarify_drafts_select), so a second press can open that draft.
 */
export async function getActiveClarifyThread(): Promise<string | null> {
  const { data, error } = await supabase.from('clarify_drafts').select('thread_root_id').in('state', ['queued', 'running']).limit(1).maybeSingle();
  if (error) throw new Error(`clarify_drafts read failed: ${error.message}`);
  return str((data as Row | null)?.thread_root_id);
}

/** P1857 D70: how many Clarifies a conversation (the Mirror) holds from before a moment. */
export async function countClarifiesBefore(conversationId: string, before: string): Promise<number> {
  const { count, error } = await supabase
    .from('chat_messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)
    .eq('kind', 'clarify')
    .is('thread_root_id', null)
    .is('deleted_at', null)
    .lt('created_at', before);
  if (error) throw new Error(`countClarifiesBefore failed: ${error.message}`);
  return count ?? 0;
}
