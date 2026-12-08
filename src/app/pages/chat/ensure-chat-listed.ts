/**
 * P1803: opening a chat the loaded list does not know yet (a DM created a moment ago, a link from elsewhere).
 */
import { useEffect, useRef, useState } from 'react';

/**
 * P1803: a chat id just returned by the server (a new DM) may not be in the loaded list yet. Re-read the
 * list once when it is missing, so the page that opens next finds it. 'listed' when it is (now) in the list,
 * or when no chat list is mounted (the conversation page re-reads on its own then); 'missing' when the
 * re-read succeeded without it; 'failed' when the re-read errored.
 */
export async function ensureChatListed(
  chat: { chats: readonly { conversationId: string }[]; refresh: () => Promise<readonly { conversationId: string }[] | null> } | null,
  conversationId: string,
): Promise<'listed' | 'missing' | 'failed'> {
  if (!chat || chat.chats.some((c) => c.conversationId === conversationId)) return 'listed';
  const fresh = await chat.refresh();
  if (fresh === null) return 'failed';
  return fresh.some((c) => c.conversationId === conversationId) ? 'listed' : 'missing';
}

/**
 * P1803: a conversation missing from a READY list is re-read once before it is called unavailable: the list
 * may simply predate the chat (a DM created a moment ago, a link from a notification or a call).
 * 'checking' while that read runs, 'failed' when it errored, 'missing' when the chat is still not there.
 */
export function useMissingChatRecheck(
  conversationId: string,
  missing: boolean,
  refresh: () => Promise<unknown | null>,
): 'checking' | 'failed' | 'missing' {
  const [result, setResult] = useState<{ id: string; phase: 'failed' | 'missing' } | null>(null);
  const started = useRef<string | null>(null);
  const read = useRef(refresh);
  read.current = refresh;
  useEffect(() => {
    if (!missing || started.current === conversationId) return;
    started.current = conversationId;
    let live = true;
    read.current().then(
      (fresh) => live && setResult({ id: conversationId, phase: fresh === null ? 'failed' : 'missing' }),
      () => live && setResult({ id: conversationId, phase: 'failed' }),
    );
    return () => {
      live = false;
      if (started.current === conversationId) started.current = null;
    };
  }, [conversationId, missing]);
  return result?.id === conversationId ? result.phase : 'checking';
}
