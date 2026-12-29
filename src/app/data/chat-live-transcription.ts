/**
 * @file chat-live-transcription.ts
 * @description P1604: is anyone transcribing in this chat right now? One read, member-scoped on the server
 * (get_chat_live_transcription returns nothing for a chat the caller cannot read, and the mirror has none).
 */
import { t } from '@lingui/core/macro';
import { supabase } from '@/lib/supabase';
import { seatInChatQuery } from './chat-seat-query';

export interface ChatLiveTranscription {
  roomId: string;
  roomCode: string;
  /** The earliest-joined person still recording. */
  starterName: string;
  recordingCount: number;
  iAmRecording: boolean;
  /** P1711: who is recording now (profile ids, earliest-joined first), so a call joins only a recording someone in it is
   *  making (review round 117, Codex 3). */
  recordingIds: string[];
  /** P1711: who in the room pressed Stop (profile ids). A seat ended any other way (End call, the server's sweep, a closed
   *  tab, a microphone that would not open) is not listed, so a call stops everyone only for a Stop (review round 122). The
   *  list only grows while the room lasts (unless someone rejoins), so a Stop made between two reads still shows (round
   *  116, Codex 1), and it names who stopped, so a call counts only a Stop by someone in it (round 117, Codex 3). */
  stoppedIds: string[];
  /** When the room began, so a capture joined automatically keeps the room's own deadline (round 117, Codex 6). */
  roomCreatedAt: string | null;
}

interface Row {
  room_id: string;
  room_code: string;
  starter_name: string | null;
  recording_count: number;
  i_am_recording: boolean;
  recording_ids?: string[] | null;
  stopped_ids?: string[] | null;
  room_created_at?: string | null;
}

/** Null when nobody is recording, or when the read fails (a missing line is the safe answer). `throwOnError` (P1711): the
 *  call's first read must tell a failure apart from "nobody", so it rejects instead (review round 3, Codex 2). `signal`
 *  cancels the request itself, so a read given up does not stay open (review round 34, Codex 2). */
export async function getChatLiveTranscription(
  conversationId: string, opts: { throwOnError?: boolean; signal?: AbortSignal } = {},
): Promise<ChatLiveTranscription | null> {
  const call = supabase.rpc('get_chat_live_transcription', { p_conversation_id: conversationId });
  const { data, error } = await (opts.signal ? call.abortSignal(opts.signal) : call);
  if (error) {
    // A read this tab cancelled is not a failure worth a warning.
    if (!opts.signal?.aborted) console.warn('[chat] live transcription read failed:', error.message);
    if (opts.throwOnError) throw new Error(error.message);
    return null;
  }
  const row = (Array.isArray(data) ? data[0] : data) as Row | null | undefined;
  if (!row?.room_id) return null;
  return {
    roomId: row.room_id,
    roomCode: row.room_code,
    starterName: row.starter_name?.trim() || t`Someone`,
    recordingCount: row.recording_count ?? 1,
    iAmRecording: row.i_am_recording === true,
    recordingIds: row.recording_ids ?? [],
    stoppedIds: row.stopped_ids ?? [],
    roomCreatedAt: row.room_created_at ?? null,
  };
}

/**
 * Has this person already had a seat in a transcription room of this chat? Derived from the server (their own member rows are
 * readable to them), so it holds across devices and reloads. It decides whether the first-time explanation is shown. A failed
 * read throws: the caller shows the box on doubt, never skips it.
 */
export async function hasTranscribedInChat(conversationId: string, profileId: string, eventId: string | null = null): Promise<boolean> {
  const { data, error } = await seatInChatQuery(supabase, conversationId, profileId, eventId);
  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
}
