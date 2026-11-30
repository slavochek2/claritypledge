/**
 * @file clarify-thread-read.ts
 * @description The read of one Clarify thread's drafts. Its own module since P1744 gave it a cancel signal (a poll read past its deadline is
 * aborted, because withDeadline alone stops the wait, never the request). Re-exported from clarify-service, which callers and mocks use.
 */
import { supabase } from '@/lib/supabase';
import type { ClarifyDraft } from './clarify-service';
import { mapDraft, type Row } from './clarify-draft-map';

/** The drafts of one Clarify thread, oldest first. Owner only: anyone else gets none. `signal` cancels the request. */
export async function getClarifyThread(threadRoot: string, signal?: AbortSignal): Promise<ClarifyDraft[]> {
  const ask = supabase.rpc('get_clarify_thread', { p_thread_root: threadRoot });
  // with no signal the query is sent as before (test doubles of rpc are plain promises)
  const { data, error } = await (signal ? ask.abortSignal(signal) : ask);
  if (error) {
    throw new Error(`get_clarify_thread failed: ${error.message}`);
  }
  const list = Array.isArray(data) ? data : Array.isArray((data as Row | null)?.drafts) ? ((data as Row).drafts as unknown[]) : [];
  return list.map(mapDraft).filter((d): d is ClarifyDraft => d !== null);
}
