/**
 * @file room-transcription-state.ts
 * @description P1604 (founder live test, 2026-11-04): where is my transcript? Three reads, all member-scoped on the server (a room
 * the caller was not in is never returned): the state of each of my rooms for session history, and the sessions of one chat whose
 * text is still coming. The state is derived from the jobs that already exist; nothing here is stored or guessed on the client.
 * A failed read is "nothing known", never an error: history and the chat must load without it.
 */
import { supabase } from '@/lib/supabase';

export type TranscriptionState = 'preparing' | 'processing' | 'ready' | 'failed' | 'none';

export { isTranscriptPending } from '@/app/data/transcript-pending';

export interface RoomStateInfo {
  state: TranscriptionState;
  /** The chat's name for me (the other person of a DM, the group, the event); null for a plain /transcribe room. */
  chatName: string | null;
}

const STATES: readonly TranscriptionState[] = ['preparing', 'processing', 'ready', 'failed', 'none'];
/** `preparing` is a flag on a 'processing' row; a database without the column leaves it 'processing'. */
const asState = (v: unknown, preparing?: unknown): TranscriptionState => {
  if (v === 'processing' && preparing === true) return 'preparing';
  return v !== 'preparing' && STATES.includes(v as TranscriptionState) ? (v as TranscriptionState) : 'none';
};

export async function getMyRoomStates(roomIds: string[]): Promise<Map<string, RoomStateInfo>> {
  const out = new Map<string, RoomStateInfo>();
  if (roomIds.length === 0) return out;
  try {
    const { data, error } = await supabase.rpc('get_my_room_transcription_states', { p_room_ids: roomIds });
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Array<{ room_id: string; state: unknown; chat_name: string | null; preparing?: boolean | null }>) {
      out.set(r.room_id, { state: asState(r.state, r.preparing), chatName: r.chat_name ?? null });
    }
  } catch (err) {
    console.warn('[sessions] transcription states could not be read, showing none:', err);
    out.clear();
  }
  return out;
}

export interface ChatProcessing {
  roomId: string;
  state: 'preparing' | 'processing' | 'failed';
  endedAt: string;
}

/** The caller's own recent sessions in this chat whose transcript is still processing, or could not be prepared. `signal`
 *  cancels the request itself, so a read given up does not stay open (P1711 review round 34, Codex 2). `throwOnError`: a
 *  failed read rejects instead of answering "none", so a polling caller can keep what it showed (round 36, Codex 1). */
export async function getChatTranscriptionProcessing(
  conversationId: string, opts: { signal?: AbortSignal; throwOnError?: boolean } = {},
): Promise<ChatProcessing[]> {
  try {
    const call = supabase.rpc('get_chat_transcription_processing', { p_conversation_id: conversationId });
    const { data, error } = await (opts.signal ? call.abortSignal(opts.signal) : call);
    if (error) throw new Error(error.message);
    return ((data ?? []) as Array<{ room_id: string; state: string; ended_at: string; preparing?: boolean | null }>)
      .filter((r) => r.state === 'processing' || r.state === 'failed')
      .map((r) => ({ roomId: r.room_id, state: r.state === 'failed' ? 'failed' as const : asState(r.state, r.preparing) as 'preparing' | 'processing', endedAt: r.ended_at }));
  } catch (err) {
    // A read this tab cancelled is not a failure worth a warning.
    if (!opts.signal?.aborted) console.warn('[chat] transcription state could not be read:', err);
    if (opts.throwOnError) throw err;
    return [];
  }
}
