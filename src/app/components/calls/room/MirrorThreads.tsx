/**
 * @file MirrorThreads.tsx
 * @description P1857 D57: the Mirror chat itself in the call's "Your Mirror" tab: every Clarify, and whatever else is in
 * the Mirror, as its messages with their threads. Nothing is written here (D31: no composer on the list); pressing a
 * thread, or Reply, opens it in this tab. `intro` explains Clarify above it, or in the middle while there is nothing yet.
 */
import { useCallback, type ReactNode } from 'react';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-service';
import { ClarifyCountsScope } from '@/app/pages/chat/ClarifyCountsScope';
import { MessageList } from '@/app/pages/chat/MessageList';
import { useChat } from '@/app/pages/chat/chat-state';
import { useRestoreMirrorStatuses } from '@/app/pages/chat/mirror-state';
import { useConversationMessages } from '@/app/pages/chat/use-conversation';
import { useConversationRead } from '@/app/pages/chat/use-conversation-read';
import { useMessageActions } from '@/app/pages/chat/use-message-actions';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';

export function MirrorThreads({ summary, visible, intro, onOpen }: {
  summary: ChatSummary;
  /** On screen: a hidden tab marks nothing as read. */
  visible: boolean;
  intro: (centred: boolean) => ReactNode;
  onOpen: (rootId: string) => void;
}) {
  const { userId, authors } = useChat();
  const { conversationId } = summary;
  const conv = useConversationMessages({ conversationId, withThreads: true });
  useRestoreMirrorStatuses(conv.server, userId);
  useConversationRead(summary, conv, visible);
  const open = useCallback((m: ChatMessage) => onOpen(m.threadRootId ?? m.id), [onOpen]);
  const { actions, dialogs } = useMessageActions({ summary, conv, onReply: open, onThread: open });
  if (conv.status === 'ready' && conv.messages.length === 0) return <>{intro(true)}</>;
  return (
    <ClarifyCountsScope conversationId={conversationId} enabled>
      {intro(false)}
      <div data-testid="call-mirror-threads" className="flex min-h-0 flex-1 flex-col border-t">
        <MessageList conv={conv} actions={actions} viewerId={userId} authors={authors} label={CALL_SCREEN_COPY.yourMirror} empty={null} />
      </div>
      {dialogs}
    </ClarifyCountsScope>
  );
}
