/**
 * @file use-listening-sync.ts
 * @description P1725: Realtime sync, snapshot loader, tab-hide slider flush, and ring bell
 * highlight hook extracted from use-listening-game.ts for quality-ratchet limits.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getConversationListeningState,
  isHiddenTabDeferredError,
  isInRoundPair,
  isRoundUpdateApplied,
  onListeningCheck,
  onListeningRound,
  updateListeningSlider,
  upsertListeningRound,
  type ListeningCheck,
  type ListeningRound,
} from '@/app/data/call-listening-game';
import { onChatResync } from '@/app/data/chat-calls';
import { playListeningBell } from '@/lib/calls/listening-bell';
import {
  applyRoundSideEffects,
  mergeCheckSnapshot,
  mergeRoundSnapshot,
  upsertCheckInMap,
} from './use-listening-round-events';

export interface ListeningRefs {
  roundsRef: React.MutableRefObject<ListeningRound[]>;
  pendingSliderRef: React.MutableRefObject<{ roundId: string; value: number } | null>;
  lastFlushedSliderRef: React.MutableRefObject<{ roundId: string; value: number; seq: number } | null>;
  sliderWriteSeqRef: React.MutableRefObject<number>;
  prevRoundStatus: React.MutableRefObject<Map<string, ListeningRound['status']>>;
  staleWhileHiddenRef: React.MutableRefObject<boolean>;
  authorNamesRef: React.MutableRefObject<Record<string, string>>;
  onOpenThreadRef: React.MutableRefObject<((rootId: string) => void) | undefined>;
}

export function useListeningRefs(
  rounds: ListeningRound[],
  authorNames: Record<string, string>,
  onOpenThread?: (rootId: string) => void,
): ListeningRefs {
  const prevRoundStatus = useRef<Map<string, ListeningRound['status']>>(new Map());
  const pendingSliderRef = useRef<{ roundId: string; value: number } | null>(null);
  const lastFlushedSliderRef = useRef<{ roundId: string; value: number; seq: number } | null>(null);
  const sliderWriteSeqRef = useRef(0);
  const roundsRef = useRef<ListeningRound[]>(rounds);
  roundsRef.current = rounds;
  const staleWhileHiddenRef = useRef(false);
  const authorNamesRef = useRef(authorNames);
  authorNamesRef.current = authorNames;
  const onOpenThreadRef = useRef(onOpenThread);
  onOpenThreadRef.current = onOpenThread;
  return { roundsRef, pendingSliderRef, lastFlushedSliderRef, sliderWriteSeqRef, prevRoundStatus, staleWhileHiddenRef, authorNamesRef, onOpenThreadRef };
}

const RING_HIGHLIGHT_MS = 3500;
const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

export function useRingFeedback() {
  const [ringingUserId, setRingingUserId] = useState<string | null>(null);
  const ringTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenRingSeq = useRef<Map<string, number>>(new Map());
  useEffect(() => () => { if (ringTimer.current) clearTimeout(ringTimer.current); }, []);
  const triggerRingFeedback = useCallback((round: ListeningRound, uid: string) => {
    const lastSeq = seenRingSeq.current.get(round.id) ?? 0;
    if (round.ringSeq <= lastSeq || !round.lastRingBy) return;
    seenRingSeq.current.set(round.id, round.ringSeq);
    setRingingUserId(round.lastRingBy);
    if (ringTimer.current) clearTimeout(ringTimer.current);
    ringTimer.current = setTimeout(() => setRingingUserId(null), RING_HIGHLIGHT_MS);
    if (round.status === 'active' && isInRoundPair(round, uid)) playListeningBell();
  }, []);
  return { ringingUserId, seenRingSeq, triggerRingFeedback };
}

export function useListeningLoader(opts: {
  enabled: boolean;
  conversationId: string | null;
  seenRingSeq: React.MutableRefObject<Map<string, number>>;
  prevRoundStatus: React.MutableRefObject<Map<string, ListeningRound['status']>>;
  staleWhileHiddenRef: React.MutableRefObject<boolean>;
  pendingSliderRef: React.MutableRefObject<{ roundId: string; value: number } | null>;
  lastFlushedSliderRef: React.MutableRefObject<{ roundId: string; value: number; seq: number } | null>;
  sliderWriteSeqRef: React.MutableRefObject<number>;
  setRounds: React.Dispatch<React.SetStateAction<ListeningRound[]>>;
  setChecksByRound: React.Dispatch<React.SetStateAction<Map<string, ListeningCheck[]>>>;
  /** Called after each successful read of the rounds (P1725 UAT 3: the panel restore waits for the first). */
  onLoaded?: () => void;
}) {
  const {
    enabled, conversationId, seenRingSeq, prevRoundStatus, staleWhileHiddenRef,
    pendingSliderRef, lastFlushedSliderRef, sliderWriteSeqRef, setRounds, setChecksByRound, onLoaded,
  } = opts;
  // Review rounds 30 to 32 (Codex): each change of call is a new visit. A loader made for an earlier call (an action's
  // late recovery calls the old one) reads nothing, and a read that answers in a later visit is dropped, returning to
  // the same call included (A, B, back to A). Declared before the effect that starts the first read.
  const visit = useRef<{ id: string | null }>({ id: null });
  useEffect(() => { visit.current = { id: enabled ? conversationId : null }; }, [enabled, conversationId]);
  const loadState = useCallback(async () => {
    if (!enabled || !conversationId) return;
    const readVisit = visit.current;
    if (readVisit.id !== conversationId) return;
    if (isHidden()) { staleWhileHiddenRef.current = true; return; }
    staleWhileHiddenRef.current = false;
    try {
      const state = await getConversationListeningState(conversationId);
      if (visit.current !== readVisit) return;
      for (const r of state.rounds) {
        if (!seenRingSeq.current.has(r.id)) seenRingSeq.current.set(r.id, r.ringSeq);
        if (!prevRoundStatus.current.has(r.id)) prevRoundStatus.current.set(r.id, r.status);
      }
      setRounds((prev) => mergeRoundSnapshot(prev, state.rounds));
      setChecksByRound((prev) => mergeCheckSnapshot(prev, state.checksByRound));
      onLoaded?.();
    } catch (err) {
      if (isHiddenTabDeferredError(err)) staleWhileHiddenRef.current = true;
      else console.error('[listening-game] loadState failed:', err);
    }
  }, [enabled, conversationId, seenRingSeq, prevRoundStatus, staleWhileHiddenRef, setRounds, setChecksByRound, onLoaded]);

  const flushPendingSlider = useCallback(async () => {
    const pending = pendingSliderRef.current;
    if (!pending) return;
    const seq = ++sliderWriteSeqRef.current;
    try {
      const updated = await updateListeningSlider(pending.roundId, pending.value);
      if (sliderWriteSeqRef.current === seq) {
        lastFlushedSliderRef.current = { ...pending, seq };
      }
      if (pendingSliderRef.current?.roundId === pending.roundId && pendingSliderRef.current.value === pending.value) {
        pendingSliderRef.current = null;
      }
      setRounds((prev) => upsertListeningRound(prev, updated));
    } catch { /* non-blocking background flush; pendingSliderRef stays set so debounce/End retries */ }
  }, [pendingSliderRef, lastFlushedSliderRef, sliderWriteSeqRef, setRounds]);

  return { loadState, flushPendingSlider };
}

export function useListeningRealtimeSync(opts: {
  enabled: boolean;
  conversationId: string | null;
  userId: string | null;
  loadState: () => Promise<void>;
  flushPendingSlider: () => Promise<void>;
  triggerRingFeedback: (round: ListeningRound, uid: string) => void;
  clearDraft: () => void;
  setRounds: React.Dispatch<React.SetStateAction<ListeningRound[]>>;
  setChecksByRound: React.Dispatch<React.SetStateAction<Map<string, ListeningCheck[]>>>;
  setDeclineFormOpen: (open: boolean) => void;
  roundsRef: React.MutableRefObject<ListeningRound[]>;
  pendingSliderRef: React.MutableRefObject<{ roundId: string; value: number } | null>;
  lastFlushedSliderRef: React.MutableRefObject<{ roundId: string; value: number; seq: number } | null>;
  seenRingSeq: React.MutableRefObject<Map<string, number>>;
  prevRoundStatus: React.MutableRefObject<Map<string, ListeningRound['status']>>;
  staleWhileHiddenRef: React.MutableRefObject<boolean>;
  authorNamesRef: React.MutableRefObject<Record<string, string>>;
  onOpenThreadRef: React.MutableRefObject<((rootId: string) => void) | undefined>;
}) {
  const {
    enabled, conversationId, userId, loadState, flushPendingSlider, triggerRingFeedback, clearDraft,
    setRounds, setChecksByRound, setDeclineFormOpen,
    roundsRef, pendingSliderRef, lastFlushedSliderRef, seenRingSeq, prevRoundStatus, staleWhileHiddenRef,
    authorNamesRef, onOpenThreadRef,
  } = opts;
  // Review round 30 (Codex): a different call on the same mounted screen starts from nothing, as a disabled game does,
  // so the earlier call's rounds (an open one blocks a new draft) never carry over.
  const servedConversation = useRef<string | null>(null);
  useEffect(() => {
    const live: string | null = enabled && conversationId && userId ? conversationId : null;
    const switched = servedConversation.current !== null && servedConversation.current !== live;
    servedConversation.current = live;
    if (!live || switched) {
      setRounds([]);
      setChecksByRound(new Map());
      clearDraft();
      setDeclineFormOpen(false);
      pendingSliderRef.current = null;
      lastFlushedSliderRef.current = null;
      seenRingSeq.current.clear();
      prevRoundStatus.current.clear();
      staleWhileHiddenRef.current = false;
    }
    if (!live || !conversationId || !userId) return;
    const refreshIfVisible = () => {
      if (isHidden()) { staleWhileHiddenRef.current = true; return; }
      void loadState();
    };
    refreshIfVisible();
    const unsubRound = onListeningRound((incoming) => {
      if (incoming.conversationId !== conversationId) return;
      const existing = roundsRef.current.find((r) => r.id === incoming.id);
      if (!isRoundUpdateApplied(existing, incoming)) return;
      const prevStatus = prevRoundStatus.current.get(incoming.id);
      prevRoundStatus.current.set(incoming.id, incoming.status);
      setRounds((prev) => upsertListeningRound(prev, incoming));
      triggerRingFeedback(incoming, userId);
      applyRoundSideEffects({
        incoming, prevStatus, userId,
        authorNames: authorNamesRef.current,
        onOpenThread: onOpenThreadRef.current,
        clearDraft,
        closeDeclineForm: () => setDeclineFormOpen(false),
        clearPendingSlider: (endedRoundId) => {
          if (pendingSliderRef.current?.roundId === endedRoundId) pendingSliderRef.current = null;
        },
      });
    });
    const unsubCheck = onListeningCheck((incoming) => {
      if (incoming.conversationId === conversationId) setChecksByRound((prev) => upsertCheckInMap(prev, incoming));
    });
    const unsubResync = onChatResync(refreshIfVisible);
    const onVisibility = () => {
      if (isHidden()) void flushPendingSlider();
      else if (staleWhileHiddenRef.current) refreshIfVisible();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubRound();
      unsubCheck();
      unsubResync();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    enabled, conversationId, userId, loadState, flushPendingSlider, triggerRingFeedback, clearDraft,
    setRounds, setChecksByRound, setDeclineFormOpen,
    roundsRef, pendingSliderRef, lastFlushedSliderRef, seenRingSeq, prevRoundStatus, staleWhileHiddenRef,
    authorNamesRef, onOpenThreadRef,
  ]);
}
