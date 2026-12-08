/**
 * P1803: opening a chat the loaded list does not know yet (a DM created a moment ago, a link from elsewhere).
 */
import { useCallback, useEffect, useRef, useState } from 'react';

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
  let fresh: readonly { conversationId: string }[] | null;
  try {
    fresh = await chat.refresh();
  } catch {
    return 'failed';
  }
  if (fresh === null) return 'failed';
  return fresh.some((c) => c.conversationId === conversationId) ? 'listed' : 'missing';
}

/**
 * P1803: a conversation missing from a READY list is re-read once before it is called unavailable: the list
 * may simply predate the chat (a DM created a moment ago, a link from a notification or a call).
 * phase is 'checking' while that read runs, 'failed' when it errored, 'missing' when the chat is still not
 * there. retry() runs the re-read again (the Retry on the 'failed' screen), back through 'checking'.
 */
export function useMissingChatRecheck(
  conversationId: string,
  missing: boolean,
  refresh: () => Promise<readonly { conversationId: string }[] | null>,
): { phase: 'checking' | 'failed' | 'missing'; retry: () => void } {
  const [result, setResult] = useState<{ id: string; attempt: number; phase: 'failed' | 'missing' } | null>(null);
  // Bumped by retry() and each time the chat shows up, so an old answer never speaks for a later absence.
  const [attempt, setAttempt] = useState(0);
  const [seen, setSeen] = useState(false);
  if (!missing && !seen) setSeen(true);
  if (missing && seen) {
    setSeen(false);
    setAttempt((n) => n + 1);
  }
  const read = useRef(refresh);
  read.current = refresh;
  useEffect(() => {
    if (!missing) return;
    let live = true;
    // Promise.resolve().then: a refresh that throws synchronously reads as failed too.
    Promise.resolve().then(() => read.current()).then(
      (fresh) => {
        if (!live) return;
        if (fresh === null) setResult({ id: conversationId, attempt, phase: 'failed' });
        // Found: the list state carries it to the pane; keep 'checking' until it does, never a "not available" flash.
        else if (!fresh.some((c) => c.conversationId === conversationId)) setResult({ id: conversationId, attempt, phase: 'missing' });
      },
      () => live && setResult({ id: conversationId, attempt, phase: 'failed' }),
    );
    return () => {
      live = false;
    };
    // `missing` turning false (the chat arrived) ends the check; a fresh id or a retry starts a new one.
  }, [conversationId, missing, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const phase = result?.id === conversationId && result.attempt === attempt ? result.phase : 'checking';
  return { phase, retry };
}
