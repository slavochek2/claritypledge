/**
 * @file mark-read.ts
 * @description P1812: marks a conversation read on the server, then closes its phone alert in this browser
 * and in the Android app (P1930). Only after
 * the read succeeded, so an alert for something still unread stays.
 */
import { markRead } from '@/app/data/chat-service';
import { clearAppChatNotice } from '@/lib/store-app-messages';
import { closeChatNotices } from '@/lib/web-push-registration';

export async function markReadAndClear(conversationId: string, throughMessageId?: string): Promise<void> {
  await markRead(conversationId, throughMessageId ? { throughMessageId } : undefined);
  void closeChatNotices(conversationId);
  void clearAppChatNotice(conversationId);
}
