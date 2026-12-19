/**
 * @file use-round-panel.ts
 * @description The panel beside the call (on a phone, the sheet over it): what opens and closes it, whose thread it shows,
 * and what a listening round puts back when it is over. State that outlives the screen is in call-panel-memory.ts.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ListeningRound } from '@/app/data/call-listening-game';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { markRoundRoot } from '@/app/pages/chat/call/known-round-roots';
import { recallCallPanel, rememberCallPanel } from './call-panel-memory';

export interface RoundPanelInput {
  /** call-panel-memory key of this call (restores the panel after a minimise). */
  panelKey: string;
  /** On a phone your own round stands in the step card, not in the chat (P1857, D4). */
  isDesktop: boolean;
  chatOpen: boolean;
  setChatOpen: (open: boolean) => void;
  /** P1857 D57: the panel reopens on the tab it was left on; what a round brings is on the chat's tab. */
  showChatTab?: () => void;
  /** Your Mirror is the tab in front: what the chat's tab holds is behind it. */
  mirrorInFront?: boolean;
}

export type RoundPanelState = ReturnType<typeof useRoundPanel>;

/** What opens, changes and closes the panel beside the call, and remembers what was there before a round. */
export function useRoundPanel({ panelKey, isDesktop, chatOpen, setChatOpen, showChatTab }: RoundPanelInput) {
  const [activeThreadId, setActiveThreadId] = useState<string | null>(() => recallCallPanel(panelKey)?.activeThreadId ?? null);
  // UAT 3: the panel the person had before the round opened it; the round closing puts it back.
  const beforeRound = useRef<boolean | null>(recallCallPanel(panelKey)?.beforeRound ?? null);
  useFollowPanelKey(panelKey, setChatOpen, setActiveThreadId, beforeRound);
  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  const [foldedOn, setFoldedOn] = useState<string | null>(null);
  const ownRoot = useRef<string | null>(null);
  /** D65: Chat leads to the chat, over a kept point-or-story choice (D46); asking again shows the choice as it was. */
  const [choiceAway, setChoiceAway] = useState(false);
  const openThreadInCall = useCallback((rootId: string) => {
    if (!isDesktop && rootId === ownRoot.current) {
      setFoldedOn(null);
      setActiveThreadId(null);
      setChatOpen(false);
      return;
    }
    // D81: back to your own request after hiding it: what it stands in for now is what its end puts back.
    if (rootId === ownRoot.current && beforeRound.current === null) beforeRound.current = chatOpenRef.current;
    showChatTab?.();
    setActiveThreadId(rootId);
    setChatOpen(true);
  }, [setChatOpen, isDesktop, showChatTab]);

  const openDraftPanel = useCallback(() => {
    if (beforeRound.current === null) beforeRound.current = chatOpenRef.current;
    showChatTab?.();
    setChoiceAway(false);
    setActiveThreadId(null);
    setChatOpen(true);
  }, [setChatOpen, showChatTab]);

  /** The round itself opening its panel: remember what was there first. P1857 D55: on a desktop your own request opens it
   *  too, at the line that waits for the answer; on a phone the round has its own card. */
  const openRoundPanel = useCallback((rootId: string, status?: ListeningRound['status']) => {
    markRoundRoot(rootId);
    if (!isDesktop) {
      if (status === 'pending') return;
      setFoldedOn(null);
      return;
    }
    if (beforeRound.current === null) beforeRound.current = chatOpenRef.current;
    openThreadInCall(rootId);
  }, [openThreadInCall, isDesktop]);

  const closeSheet = useCallback(() => {
    beforeRound.current = null;
    setActiveThreadId(null);
    setChatOpen(false);
  }, [setChatOpen]);
  /** The chat in the panel, also in a round's place. It is the person's own choice: the round ending leaves it open. */
  const showChat = useCallback(() => {
    beforeRound.current = null;
    setChoiceAway(true);
    setActiveThreadId(null);
    setChatOpen(true);
  }, [setChatOpen]);
  return { activeThreadId, setActiveThreadId, choiceAway, beforeRound, fold: { foldedOn, setFoldedOn }, ownRoot, openThreadInCall, openDraftPanel, openRoundPanel, closeSheet, showChat };
}

/** The panel before, during and after a round: what the round opened closes with it, and a remount finds it as it was.
 *  P1857 round 3, D43: on a desktop the round's end changes the panel only when it was your own press. */
export function usePanelThroughRound(
  listening: ListeningGameState,
  openRoundThreadId: string | null,
  { chatOpen, setChatOpen, panelKey, isDesktop, mirrorInFront = false }: RoundPanelInput,
  { activeThreadId, setActiveThreadId, beforeRound }: RoundPanelState,
  userId: string | null = null,
) {
  useEffect(() => { markRoundRoot(openRoundThreadId); }, [openRoundThreadId]);
  // Declared first: it settles a desktop round's end before the two phone rules below would put the panel back.
  useDesktopRoundEnd(isDesktop, openRoundThreadId, listening.rounds, userId, { beforeRound, setChatOpen, setActiveThreadId, shownRoot: activeThreadId, mirrorInFront });
  useReturnToChatWhenRoundCloses(openRoundThreadId, activeThreadId, setActiveThreadId, isDesktop);
  const showsOtherRound = showsClosedRound(activeThreadId, openRoundThreadId, listening.rounds);
  useRestorePanelAfterRound(Boolean(openRoundThreadId || listening.drafting), beforeRound, setChatOpen, setActiveThreadId, listening.roundsLoaded, showsOtherRound);
  useEffect(() => {
    rememberCallPanel(panelKey, { chatOpen, activeThreadId, beforeRound: beforeRound.current });
  }, [panelKey, chatOpen, activeThreadId, openRoundThreadId, listening.drafting, beforeRound]);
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

/** UAT round 2: when the open round closes (ended, cancelled, declined), its panel gives way to chat. A desktop decides
 *  by D43 instead (`skip`). */
function useReturnToChatWhenRoundCloses(
  openRoundThreadId: string | null,
  activeThreadId: string | null,
  setActiveThreadId: (id: string | null) => void,
  skip = false,
) {
  const prev = useRef(openRoundThreadId);
  useEffect(() => {
    const closed = prev.current;
    prev.current = openRoundThreadId;
    if (!skip && closed && !openRoundThreadId && activeThreadId === closed) setActiveThreadId(null);
  }, [openRoundThreadId, activeThreadId, setActiveThreadId, skip]);
}

/**
 * P1857 round 3, D43 (founder: "When I close the round, the chat has to close"), on a desktop only: a round ended by your
 * own End round closes the side panel; a round ended by someone else (or by the server) leaves the panel as it is,
 * showing the ended round, until you close it. Round 4, D55: your own request waits in the panel, so your own Cancel puts
 * back what the panel held before it. D81: so does Not now, where the request was on screen; behind the chat or Your
 * Mirror, or with the panel closed, nothing moves. Otherwise the record
 * of that is dropped here (UAT 3's way back stays for the phone).
 */
export function useDesktopRoundEnd(
  isDesktop: boolean,
  openRoundThreadId: string | null,
  rounds: readonly ListeningRound[],
  userId: string | null,
  panel: { beforeRound: { current: boolean | null }; setChatOpen: (open: boolean) => void; setActiveThreadId: (id: string | null) => void; shownRoot?: string | null; mirrorInFront?: boolean },
) {
  // Whether the open round had started: the server stores an End round before the numbers as 'cancelled', the same word
  // as a withdrawal, so what tells End round from Not now and a withdrawal is that the round was running.
  const prev = useRef({ id: openRoundThreadId, running: false });
  const { beforeRound, setChatOpen, setActiveThreadId } = panel;
  const view = useRef({ shownRoot: panel.shownRoot, mirrorInFront: panel.mirrorInFront });
  view.current = { shownRoot: panel.shownRoot, mirrorInFront: panel.mirrorInFront };
  useEffect(() => {
    const { id: closed, running } = prev.current;
    const open = rounds.find((r) => r.threadRootId === openRoundThreadId);
    prev.current = { id: openRoundThreadId, running: open?.status === 'active' || (running && openRoundThreadId === closed) };
    if (!isDesktop || !closed || openRoundThreadId === closed) return;
    const round = rounds.find((r) => r.threadRootId === closed);
    const before = beforeRound.current;
    beforeRound.current = null;
    if (!round || !userId) return;
    if (!running && round.status === 'declined' && round.speakerId === userId) {
      if (view.current.shownRoot !== closed) return;
      setActiveThreadId(null);
      if (before !== null && !view.current.mirrorInFront) setChatOpen(before);
      return;
    }
    if (round.endedBy !== userId) return;
    if (!running) {
      // Only a request of yours stood in the panel; a host's cancel changes nothing here.
      if (round.status !== 'cancelled' || round.speakerId !== userId) return;
      setActiveThreadId(null);
      // No record: the person has chosen what the panel shows since, so it stays open or closed as it is.
      if (before !== null) setChatOpen(before);
      return;
    }
    setActiveThreadId(null);
    setChatOpen(false);
  }, [isDesktop, openRoundThreadId, rounds, userId, beforeRound, setChatOpen, setActiveThreadId]);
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
