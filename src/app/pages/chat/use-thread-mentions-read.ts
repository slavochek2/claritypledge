/**
 * @file use-thread-mentions-read.ts
 * @description P1521: while a thread is open and on screen, the viewer's unseen tags inside it are seen (reading the chat does not see them).
 */
import type { ChatSummary } from '@/app/data/chat-service';
import { useRoomCall } from '@/app/contexts/call-context';
import { useAppChatInView } from '@/lib/store-app-messages';
import { usePageVisible } from './chat-hooks';
import { useChat } from './chat-state';
import { useCallCardOver } from './use-call-card-over';
import { useThreadOnScreen } from './threads-on-screen';
import { useMarkTags } from './use-mark-tags';
import type { useConversationMessages } from './use-conversation';

export function useThreadMentionsRead(summary: ChatSummary, rootId: string, conv: ReturnType<typeof useConversationMessages>, inCall = false) {
  const { markThreadMentions } = useChat();
  const covered = useRoomCall()?.screenOpen === true && !inCall; // the call screen lies over this page, unless this thread is in it
  const callCardOver = useCallCardOver();
  const seen = usePageVisible() && !covered && !callCardOver && conv.status === 'ready';
  useAppChatInView(summary.conversationId, seen);
  useThreadOnScreen(rootId, seen);
  // Oldest first, up to the first one whose message is not loaded here: everything up to `through` is marked, so nothing undrawn may come before it.
  const inThread = (summary.unseenMentions ?? []).filter((m) => m.threadRootId === rootId).map((m) => m.messageId);
  const gap = inThread.findIndex((id) => !conv.server.some((s) => s.id === id));
  const ids = gap < 0 ? inThread : inThread.slice(0, gap);
  const through = ids.at(-1);
  useMarkTags(seen, ids.join(' '), () => void markThreadMentions(summary.conversationId, rootId, through));
}
