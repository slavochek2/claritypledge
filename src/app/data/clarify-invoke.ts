/**
 * @file clarify-invoke.ts
 * @description The calls of the `clarify-draft` edge function: whether drafting is on, and one model run.
 */
import { supabase } from '@/lib/supabase';
import { clearListReturnCache } from '@/lib/list-return-cache';
import { str, type Row } from './clarify-draft-map';

/** `pending`: the function answered that the draft is still being made (another call has it, or its context was locked): ask again. */
/** P1632 `next`: the story the press chained; `found`: what the press found (counted once, no text). */
export type InvokeResult = { ok: true; pending?: true; next?: { draftId: string; state: string }; found?: { point: boolean; story: boolean } } | { ok: false; reason: 'capped' | 'failed' };

/**
 * Whether Clarify drafting is on for this project: true or false when the server said so, null when the request failed or the answer is unknown (the caller may
 * ask again; unknown is never "on"). The same probe the canvas uses, against the clarify-draft function.
 */
export async function getClarifyAvailability(): Promise<boolean | null> {
  try {
    const { data, error } = await supabase.functions.invoke('clarify-draft', { body: { availability: true } });
    // The probe writes nothing, but the cache-drift guard (P1364) counts any call of this function as a writer; one clear per session is cheap.
    clearListReturnCache();
    if (error) return null;
    const enabled = (data as Row | null)?.enabled;
    return typeof enabled === 'boolean' ? enabled : null;
  } catch {
    return null;
  }
}

/** Starts the model run for a queued draft. Anything but a clean answer is a value: capped, or failed (the draft itself holds the error). */
export async function invokeClarifyDraft(draftId: string): Promise<InvokeResult> {
  try {
    const { data, error } = await supabase.functions.invoke('clarify-draft', { body: { draft_id: draftId } });
    // The run may have written a private point row, a table the list-return cache holds (P1364).
    clearListReturnCache();
    if (error) return { ok: false, reason: 'failed' };
    const state = (data as Row | null)?.state;
    if (state === 'capped') return { ok: false, reason: 'capped' };
    if (state === 'failed') return { ok: false, reason: 'failed' };
    if (state === 'running' || state === 'queued') return { ok: true, pending: true };
    const nextId = str((data as Row | null)?.next_draft_id);
    const nextState = str((data as Row | null)?.next_state);
    const { found_point: fp, found_story: fs } = (data ?? {}) as Row;
    return {
      ok: true,
      ...(nextId && nextState ? { next: { draftId: nextId, state: nextState } } : {}),
      ...(typeof fp === 'boolean' || typeof fs === 'boolean' ? { found: { point: fp === true, story: fs === true } } : {}),
    };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}
