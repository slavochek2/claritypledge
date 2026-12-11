/**
 * @file use-meeting-chat.ts
 * @description P1825: whether a conversation is a meeting chat (kind `circle`), read from the chat list. False when the list
 * is not there (signed out, or no chat provider) or does not hold the conversation.
 */
import { useContext } from 'react';
import { ChatContext } from '@/app/pages/chat/chat-state';

export function useMeetingChat(conversationId: string | null): boolean {
  const chat = useContext(ChatContext);
  return chat?.chats.find((c) => c.conversationId === conversationId)?.kind === 'circle';
}
