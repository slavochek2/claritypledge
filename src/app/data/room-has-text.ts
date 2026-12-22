/**
 * @file room-has-text.ts
 * @description P1857 D114: has a live transcription any words yet? One row at most, read under the room members' own policy.
 */
import { supabase } from '@/lib/supabase';

export async function roomHasText(roomId: string, signal: AbortSignal): Promise<boolean> {
  const { data, error } = await supabase.from('transcribe_messages').select('id').eq('room_id', roomId).limit(1).abortSignal(signal);
  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
}
