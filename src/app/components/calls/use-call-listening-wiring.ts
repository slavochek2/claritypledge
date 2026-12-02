/**
 * @file use-call-listening-wiring.ts
 * @description P1725 (2026-12-02 redesign): bundles Listening Game state, side-panel thread/draft
 * routing, Review principle overlay state, and ListeningGameContext value for CallScreen.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { useListeningGame } from '@/app/hooks/use-listening-game';
import type { ScreenModel } from './call-screen-model';

export function useCallListeningWiring({
  ctx,
  model,
  isEventCall,
  userId,
  authors,
  setChatOpen,
  closeMirror,
}: {
  ctx: CallContextValue;
  model: ScreenModel;
  isEventCall: boolean;
  userId: string;
  authors?: Record<string, ChatAuthor>;
  setChatOpen: (open: boolean) => void;
  closeMirror?: () => void;
}) {
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [principleOpen, setPrincipleOpen] = useState(false);

  const authorNames = useMemo(() => {
    const map: Record<string, string> = {};
    if (authors) {
      for (const [id, a] of Object.entries(authors)) map[id] = a.name;
    }
    for (const t of ctx.call.tiles) {
      if (!map[t.identity]) map[t.identity] = t.name;
    }
    return map;
  }, [authors, ctx.call.tiles]);

  const openThreadInCall = useCallback((rootId: string) => {
    setActiveThreadId(rootId);
    setChatOpen(true);
  }, [setChatOpen]);

  const openDraftPanel = useCallback(() => {
    setActiveThreadId(null);
    setChatOpen(true);
  }, [setChatOpen]);

  const listening = useListeningGame({
    conversationId: isEventCall ? model.conversationId : null,
    eventId: isEventCall ? model.chat?.event?.id ?? null : null,
    inCall: isEventCall && ctx.call.status !== 'leaving',
    userId: userId || null,
    userName: (userId && authorNames[userId]) || 'Participant',
    authorNames,
    onOpenThread: openThreadInCall,
    onOpenDraftPanel: openDraftPanel,
  });

  useEffect(() => {
    if (!isEventCall && principleOpen) setPrincipleOpen(false);
  }, [isEventCall, principleOpen]);

  const handleStartFromPoint = useCallback(
    (pointId: string) => {
      listening.startFromPoint(pointId);
    },
    [listening],
  );

  const handlePublishedInCall = useCallback(() => {
    closeMirror?.();
    setActiveThreadId(null);
    setChatOpen(true);
  }, [closeMirror, setChatOpen]);

  const listeningCtxValue = useMemo(
    () => ({
      game: listening,
      openThreadInCall,
      startFromPoint: handleStartFromPoint,
      onPublishedInCall: isEventCall ? handlePublishedInCall : undefined,
    }),
    [listening, openThreadInCall, handleStartFromPoint, isEventCall, handlePublishedInCall],
  );

  const pinnedIds = useMemo(
    () => (listening.activeRound ? [listening.activeRound.speakerId, listening.activeRound.listenerId] : undefined),
    [listening.activeRound],
  );

  const openRoundThreadId = listening.openRound?.threadRootId ?? null;

  return {
    listening,
    authorNames,
    activeThreadId,
    setActiveThreadId,
    openRoundThreadId,
    principleOpen,
    setPrincipleOpen,
    openThreadInCall,
    listeningCtxValue,
    pinnedIds,
  };
}
