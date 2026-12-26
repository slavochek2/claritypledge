/**
 * @file use-conversation-read.ts
 * @description Read state of the open conversation: while it is in front AND on screen, everything up to the newest message is read.
 */
import { useEffect } from 'react';
import type { ChatSummary } from '@/app/data/chat-service';
import { useAppChatInView } from '@/lib/store-app-messages';
import { readThroughId } from './conversation-derived';
import { isLeavingChat, usePageVisible } from './chat-hooks';
import { useChat } from './chat-state';
import { useCallCardOver } from './use-call-card-over';
import { useMarkTags } from './use-mark-tags';
import type { useConversationMessages } from './use-conversation';

export function useConversationRead(summary: ChatSummary, conv: ReturnType<typeof useConversationMessages>, paneVisible: boolean) {
  const conversationId = summary.conversationId;
  const visible = usePageVisible();
  const through = readThroughId(conv.server, summary.lastMessage);
  const { markRead, setViewing } = useChat();
  const unread = summary.unreadCount > 0 || summary.manualUnread;
  // P1521: a tag in a main message is unseen although nothing counts as unread (sent from another device, or after joining again).
  const tagKey = (summary.unseenMentions ?? []).filter((m) => !m.threadRootId).map((m) => m.messageId).join(' ');
  const callCardOver = useCallCardOver();
  const seen = visible && paneVisible && !callCardOver;
  useAppChatInView(conversationId, seen && conv.status === 'ready');
  useEffect(() => {
    if (!seen || isLeavingChat()) return;
    setViewing(conversationId);
    return () => setViewing(null);
  }, [seen, conversationId, setViewing]);
  useEffect(() => {
    // Not while it is being left for good: that is exactly when it was just marked unread.
    if (conv.status !== 'ready' || !unread || !seen || isLeavingChat()) return;
    void markRead(conversationId, through);
  }, [conv.status, seen, unread, markRead, conversationId, through]);
  // The newest message is part of the set: a tag known before its message arrived gets fresh tries once it is here.
  useMarkTags(conv.status === 'ready' && seen && !unread, tagKey && `${through} ${tagKey}`, () => {
    if (!isLeavingChat()) void markRead(conversationId, through);
  });
}
