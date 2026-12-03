/**
 * @file use-call-listening-wiring.ts
 * @description P1725 (2026-12-02 redesign): bundles Listening Game state, side-panel thread/draft
 * routing, Review principle overlay state, and ListeningGameContext value for CallScreen.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { useListeningGame } from '@/app/hooks/use-listening-game';
import type { ListeningRound } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { ScreenModel } from './call-screen-model';
import { recallCallPanel, rememberCallPanel } from './call-panel-memory';

export function useCallListeningWiring({
  ctx,
  model,
  isEventCall,
  userId,
  authors,
  chatOpen,
  setChatOpen,
  panelKey,
  closeMirror,
}: {
  ctx: CallContextValue;
  model: ScreenModel;
  isEventCall: boolean;
  userId: string;
  authors?: Record<string, ChatAuthor>;
  chatOpen: boolean;
  setChatOpen: (open: boolean) => void;
  /** call-panel-memory key of this call (restores the panel after a minimise). */
  panelKey: string;
  closeMirror?: () => void;
}) {
  const [activeThreadId, setActiveThreadId] = useState<string | null>(() => recallCallPanel(panelKey)?.activeThreadId ?? null);
  // UAT 3: the panel the person had before the round opened it; the round closing puts it back.
  const beforeRound = useRef<boolean | null>(recallCallPanel(panelKey)?.beforeRound ?? null);
  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  const [principleOpen, setPrincipleOpen] = useState(false);
  const { tileNotices, showTileNotice } = useTileNotices();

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
    if (beforeRound.current === null) beforeRound.current = chatOpenRef.current;
    setActiveThreadId(null);
    setChatOpen(true);
  }, [setChatOpen]);

  /** The round itself opening its panel (accepted, started): remember what was there first. */
  const openRoundPanel = useCallback((rootId: string) => {
    if (beforeRound.current === null) beforeRound.current = chatOpenRef.current;
    openThreadInCall(rootId);
  }, [openThreadInCall]);

  const listening = useListeningGame({
    conversationId: isEventCall ? model.conversationId : null,
    eventId: isEventCall ? model.chat?.event?.id ?? null : null,
    inCall: isEventCall && ctx.call.status !== 'leaving',
    userId: userId || null,
    userName: (userId && authorNames[userId]) || 'Participant',
    authorNames,
    onOpenThread: openRoundPanel,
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
  useReturnToChatWhenRoundCloses(openRoundThreadId, activeThreadId, setActiveThreadId);
  useRestorePanelAfterRound(Boolean(openRoundThreadId || listening.drafting), beforeRound, setChatOpen, setActiveThreadId, listening.roundsLoaded);
  useEffect(() => {
    rememberCallPanel(panelKey, { chatOpen, activeThreadId, beforeRound: beforeRound.current });
  }, [panelKey, chatOpen, activeThreadId, openRoundThreadId, listening.drafting]);
  useSayWhyAfterOwnDecline(listening.rounds, userId, showTileNotice);

  return {
    listening,
    authorNames,
    activeThreadId,
    setActiveThreadId,
    openRoundThreadId,
    principleOpen,
    setPrincipleOpen,
    tileNotices,
    showTileNotice,
    openThreadInCall,
    listeningCtxValue,
    pinnedIds,
  };
}

const TILE_NOTICE_MS = 4000;

/**
 * UAT round 2: after you say Not now, your tile shows "Say why out loud". Driven by the round actually moving from
 * pending to declined, so it shows only when the decline landed, whether it was said on the tile or in the panel.
 */
export function useSayWhyAfterOwnDecline(
  rounds: readonly ListeningRound[],
  userId: string,
  showTileNotice: (identity: string, text: string) => void,
) {
  const seen = useRef(new Map<string, ListeningRound['status']>());
  useEffect(() => {
    for (const r of rounds) {
      const before = seen.current.get(r.id);
      seen.current.set(r.id, r.status);
      if (userId && r.partnerId === userId && before === 'pending' && r.status === 'declined') {
        showTileNotice(userId, LISTENING_GAME_UI.sayWhyOutLoud);
      }
    }
  }, [rounds, userId, showTileNotice]);
}

/** One short line per tile that fades after a few seconds ("Say why out loud", "No one else has opted in yet"). */
function useTileNotices() {
  const [tileNotices, setTileNotices] = useState<Record<string, string>>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const map = timers.current;
    return () => { for (const t of map.values()) clearTimeout(t); };
  }, []);
  const showTileNotice = useCallback((identity: string, text: string) => {
    setTileNotices((prev) => ({ ...prev, [identity]: text }));
    const prior = timers.current.get(identity);
    if (prior) clearTimeout(prior);
    timers.current.set(identity, setTimeout(() => {
      timers.current.delete(identity);
      setTileNotices((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== identity)));
    }, TILE_NOTICE_MS));
  }, []);
  return { tileNotices, showTileNotice };
}

/** UAT round 2: when the open round closes (ended, cancelled, declined), its panel gives way to chat. */
function useReturnToChatWhenRoundCloses(
  openRoundThreadId: string | null,
  activeThreadId: string | null,
  setActiveThreadId: (id: string | null) => void,
) {
  const prev = useRef(openRoundThreadId);
  useEffect(() => {
    const closed = prev.current;
    prev.current = openRoundThreadId;
    if (closed && !openRoundThreadId && activeThreadId === closed) setActiveThreadId(null);
  }, [openRoundThreadId, activeThreadId, setActiveThreadId]);
}

/**
 * UAT 3: when the round (or the Speaker's draft) is over, the side panel goes back to what the person had before the
 * round opened it: closed if it was closed, chat if it was open. A panel the round never opened is left alone.
 */
export function useRestorePanelAfterRound(
  inRound: boolean,
  beforeRound: { current: boolean | null },
  setChatOpen: (open: boolean) => void,
  setActiveThreadId: (id: string | null) => void,
  /** Codex review: a round can end while the call is minimised. On a remount `beforeRound` survives, so the round counts
   *  as open until the first read of the rounds says otherwise; nothing is decided before that read. */
  loaded = true,
) {
  const prev = useRef(inRound || beforeRound.current !== null);
  useEffect(() => {
    if (!loaded) return;
    const was = prev.current;
    prev.current = inRound;
    if (!was || inRound || beforeRound.current === null) return;
    const restore = beforeRound.current;
    beforeRound.current = null;
    setActiveThreadId(null);
    setChatOpen(restore);
  }, [inRound, beforeRound, setChatOpen, setActiveThreadId, loaded]);
}
