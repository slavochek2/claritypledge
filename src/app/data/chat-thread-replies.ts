import { supabase } from '@/lib/supabase';
import { MESSAGE_COLUMNS, mapMessageRow, type ChatMessage, type ChatMessageRow } from './chat-service';

/** P1908: what people wrote in these threads after `since`, oldest first: transcript lines and the app's own posts are left
 *  out by the server. At most the newest 100. */
export async function listRepliesSince(conversationId: string, rootIds: readonly string[], since: string): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from('chat_messages')
    .select(MESSAGE_COLUMNS)
    .eq('conversation_id', conversationId)
    .in('thread_root_id', [...rootIds])
    .eq('is_transcription', false)
    .is('system_kind', null)
    .is('deleted_at', null)
    .gt('created_at', since)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw new Error(`listRepliesSince failed: ${error.message}`);
  return ((data ?? []) as unknown as ChatMessageRow[]).map(mapMessageRow).reverse();
}
