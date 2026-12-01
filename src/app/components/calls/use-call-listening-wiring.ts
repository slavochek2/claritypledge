/**
 * @file use-call-listening-wiring.ts
 * @description P1725: bundles Listening Game state, call panel tab/thread state,
 * opt-in sheet toggle, and context value for CallScreen.
 */
import { useCallback, useMemo, useState } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { useListeningGame } from '@/app/hooks/use-listening-game';
import type { ScreenModel } from './call-screen-model';

export function useCallListeningWiring({
  ctx,
  model,
  isEventCall,
  isDesktop,
  userId,
  authors,
  setChatOpen,
}: {
  ctx: CallContextValue;
  model: ScreenModel;
  isEventCall: boolean;
  isDesktop: boolean;
  userId: string;
  authors?: Record<string, ChatAuthor>;
  setChatOpen: (open: boolean) => void;
}) {
  const [panelTab, setPanelTab] = useState<'chat' | 'points'>('chat');
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [optInOpen, setOptInOpen] = useState(false);

  const authorNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [id, author] of Object.entries(authors ?? {})) map[id] = author.name;
    for (const t of ctx.call.tiles) {
      if (t.name) map[t.identity] = t.name;
    }
    return map;
  }, [authors, ctx.call.tiles]);

  const openThreadInCall = useCallback((rootId: string) => {
    setActiveThreadId(rootId);
    setPanelTab('chat');
    setChatOpen(true);
  }, [setChatOpen]);

  const listening = useListeningGame({
    conversationId: isEventCall ? model.conversationId : null,
    eventId: isEventCall ? model.chat?.event?.id ?? null : null,
    inCall: isEventCall && ctx.call.status !== 'leaving',
    userId: isEventCall ? userId : null,
    userName: authors?.[userId]?.name ?? '',
    authorNames,
    onOpenThread: openThreadInCall,
  });

  const handleStartFromPoint = useCallback(
    (pointId: string) => {
      listening.startFromPoint(pointId);
      if (!isDesktop) setChatOpen(false);
    },
    [listening, isDesktop, setChatOpen],
  );

  const handlePublishedInCall = useCallback(() => {
    setPanelTab('points');
    setActiveThreadId(null);
    setChatOpen(true);
  }, [setChatOpen]);

  const listeningCtxValue = useMemo(
    () => ({
      game: listening.enabled ? listening : null,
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

  const selectTab = useCallback((tab: 'chat' | 'points') => {
    setPanelTab(tab);
    setActiveThreadId(null);
  }, []);

  return {
    listening,
    listeningCtxValue,
    pinnedIds,
    authorNames,
    panelTab,
    activeThreadId,
    setActiveThreadId,
    selectTab,
    optInOpen,
    setOptInOpen,
    openThreadInCall,
  };
}
