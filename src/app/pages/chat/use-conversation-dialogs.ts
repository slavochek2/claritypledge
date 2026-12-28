/**
 * @file use-conversation-dialogs.ts
 * @description Which of an open conversation's dialogs (attach, mirror info, rename, block, call request) are open.
 */
import { useState } from 'react';
import type { CallRequestState } from '@/app/data/chat-call-requests';

export function useConversationDialogs() {
  const [attaching, setAttaching] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  /** P1946: open when set; `state` is what the menu already read (null: the box reads it). */
  const [callRequest, setCallRequest] = useState<{ state: CallRequestState | null } | null>(null);
  return { callRequest, setCallRequest, reporting, setReporting, attaching, setAttaching, renaming, setRenaming, blocking, setBlocking, infoOpen, setInfoOpen };
}

export type ConversationDialogFlags = ReturnType<typeof useConversationDialogs>;
