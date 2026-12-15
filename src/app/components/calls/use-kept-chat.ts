/**
 * @file use-kept-chat.ts
 * @description P1809: the call's end takes a guest out of the meeting chat, so it leaves their chat list while the end message
 * is still up. The call screen keeps the chat as it last saw it, so the meeting's name stays until they press OK.
 */
import { useState } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatSummary } from '@/app/data/chat-service';

const NONE: readonly ChatSummary[] = [];

/** The chat the call screen is about: the running call's, the one just left, or the one whose call ended. */
function shownId(ctx: CallContextValue | null): string | null {
  if (!ctx) return null;
  return ctx.conversationId ?? ctx.left?.conversationId ?? ctx.lastConversationId;
}

/** The chat list, with the call's chat as last seen when the list no longer has it. */
export function useKeptChat(ctx: CallContextValue | null, chats: readonly ChatSummary[] = NONE): readonly ChatSummary[] {
  const [kept, setKept] = useState<ChatSummary | null>(null);
  const id = shownId(ctx);
  const now = chats.find((c) => c.conversationId === id);
  if (now && now !== kept) setKept(now);
  return !now && kept && kept.conversationId === id ? [...chats, kept] : chats;
}
