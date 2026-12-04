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
import { markRoundRoot } from '@/app/pages/chat/call/known-round-roots';
import { usePreloadRoundTopics } from '@/app/pages/chat/call/round-topics';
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
  useFollowPanelKey(panelKey, setChatOpen, setActiveThreadId, beforeRound);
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
    markRoundRoot(rootId);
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
      listening.startFromPoint(pointId, ctx.call.tiles.map((t) => t.identity));
    },
    [listening, ctx.call.tiles],
  );

  // P1775 review: a Publish pressed during the call keeps this handler until its request returns; if the call ended
  // or this screen went away meanwhile, the chat page takes the card as outside a call.
  const callLive = useRef(true);
  useEffect(() => {
    callLive.current = ctx.call.status !== 'leaving';
    return () => { callLive.current = false; };
  }, [ctx.call.status]);

  const handlePublishedInCall = useCallback(({ conversationId, threadRootId }: { conversationId: string; threadRootId: string | null }) => {
    if (!callLive.current) return false;
    if (conversationId !== model.conversationId) return false; // P1775 review: a card in another chat is opened as outside a call
    closeMirror?.();
    setActiveThreadId(threadRootId); // P1775 review: a card posted into a thread opens that thread, as the chat page does
    beforeRound.current = null; // P1775 review: the panel is the person's now; a round ending later leaves it alone
    setChatOpen(true);
    // P1775 review: memory is only re-saved when chatOpen or the thread changes; an already-open panel would keep the old beforeRound across a remount
    rememberCallPanel(panelKey, { chatOpen: true, activeThreadId: threadRootId, beforeRound: null });
    return true;
  }, [closeMirror, setChatOpen, model.conversationId, panelKey]);

  const listeningCtxValue = useMemo(
    () => ({
      game: listening,
      authorNames,
      openThreadInCall,
      startFromPoint: handleStartFromPoint,
      onPublishedInCall: ctx.call.status !== 'leaving' ? handlePublishedInCall : undefined, // P1775 review: a call that is ending hands the publish to the chat page; P1775: every call keeps the person in it after Publish (the Mirror closes, the call's chat shows); before, a DM or group call left for the chat page
    }),
    [listening, authorNames, openThreadInCall, handleStartFromPoint, handlePublishedInCall, ctx.call.status],
  );

  const pinnedIds = useMemo(
    () => (listening.activeRound ? [listening.activeRound.speakerId, listening.activeRound.listenerId] : undefined),
    [listening.activeRound],
  );

  const openRoundThreadId = listening.openRound?.threadRootId ?? null;
  useEffect(() => { markRoundRoot(openRoundThreadId); }, [openRoundThreadId]);
  const ready = listening.enabled && listening.selfOptedIn;
  usePreloadRoundTopics(model.conversationId, userId, ready);
  usePreloadRoundPanel(ready);
  useReturnToChatWhenRoundCloses(openRoundThreadId, activeThreadId, setActiveThreadId);
  const showsOtherRound = showsClosedRound(activeThreadId, openRoundThreadId, listening.rounds);
  useRestorePanelAfterRound(Boolean(openRoundThreadId || listening.drafting), beforeRound, setChatOpen, setActiveThreadId, listening.roundsLoaded, showsOtherRound);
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

/** P1767: the round's panel is fetched before the first round, so opening it does not wait for code. */
function usePreloadRoundPanel(on: boolean) {
  useEffect(() => { if (on) void import('@/app/pages/chat/ThreadPanel').catch(() => undefined); }, [on]);
}

/** The panel shows a listening round's thread, and not the round open now (a chat thread the person opened is theirs). */
function showsClosedRound(activeThreadId: string | null, openRoundThreadId: string | null, rounds: readonly ListeningRound[]): boolean {
  return activeThreadId !== null && activeThreadId !== openRoundThreadId && rounds.some((r) => r.threadRootId === activeThreadId);
}

/**
 * Review round 29 (Codex): the panel state is read for one call key on mount, but the key can change while the screen
 * stays mounted. Declared before the effect that saves the panel, so it reads the new key's memory before anything is
 * written under it. A key that only gained its start time is the same call (what is on screen stays); a key with a
 * memory takes that memory; any other new key keeps the panel open or closed but drops the old call's round thread and
 * the record of what its round opened.
 */
function useFollowPanelKey(
  panelKey: string,
  setChatOpen: (open: boolean) => void,
  setActiveThreadId: (id: string | null) => void,
  beforeRound: { current: boolean | null },
) {
  const prevKey = useRef(panelKey);
  useEffect(() => {
    const was = prevKey.current;
    prevKey.current = panelKey;
    if (was === panelKey) return;
    const recalled = recallCallPanel(panelKey);
    if (recalled) {
      setChatOpen(recalled.chatOpen);
      setActiveThreadId(recalled.activeThreadId);
      beforeRound.current = recalled.beforeRound;
      return;
    }
    if (was.endsWith(':') && panelKey.startsWith(was)) return;
    // P1711 (review round 32 there): an open chat panel stays open and shows the new chat; what belonged to the old
    // call goes (its round's thread, and the record of what that round opened).
    setActiveThreadId(null);
    beforeRound.current = null;
  }, [panelKey, setChatOpen, setActiveThreadId, beforeRound]);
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
  /** Review round 27 (Codex): on that first read the round open now may be a different one (round A ended while away,
   *  round B already started); the panel still showing A's round is then stale too. Judged on the first read only. */
  showsOtherRound = false,
) {
  const prev = useRef(inRound || beforeRound.current !== null);
  const firstRead = useRef(true);
  useEffect(() => {
    if (!loaded) {
      // Review round 28 (Gemini): unloaded again (a room switch): the next read is a first read, judged afresh.
      firstRead.current = true;
      prev.current = inRound || beforeRound.current !== null;
      return;
    }
    const first = firstRead.current;
    firstRead.current = false;
    const was = prev.current;
    prev.current = inRound;
    const over = was && !inRound;
    if (!(over || (first && showsOtherRound)) || beforeRound.current === null) return;
    const restore = beforeRound.current;
    beforeRound.current = null;
    setActiveThreadId(null);
    setChatOpen(restore);
  }, [inRound, beforeRound, setChatOpen, setActiveThreadId, loaded, showsOtherRound]);
}
