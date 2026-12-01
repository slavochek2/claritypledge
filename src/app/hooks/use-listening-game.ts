/**
 * @file use-listening-game.ts
 * @description P1725: reactive state + actions for the Listening Game inside an event call.
 * Rides on the existing chat Realtime channel (zero extra channels), uses monotonic merges
 * (so delayed HTTP responses never overwrite newer reveals/ends), and gates reads on visibility.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  acceptListeningRound,
  askAgainListeningRound,
  cancelListeningRound,
  declineListeningRound,
  endListeningRound,
  flipListeningCard,
  getConversationListeningState,
  isHiddenTabDeferredError,
  isInRoundPair,
  mergeListeningCheck,
  mergeListeningRound,
  onListeningCheck,
  onListeningRound,
  ringListeningBell,
  setListeningPaused,
  startListeningRound,
  submitListeningRating,
  upsertListeningCheck,
  upsertListeningRound,
  type CardSide,
  type ListeningCheck,
  type ListeningRound,
} from '@/app/data/call-listening-game';
import { onChatResync } from '@/app/data/chat-calls';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { playListeningBell, primeListeningBell } from '@/lib/calls/listening-bell';
import { useListeningRoster } from './use-listening-roster';

const RING_HIGHLIGHT_MS = 3000;
const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

export interface UseListeningGameInput {
  conversationId: string | null;
  eventId: string | null;
  inCall: boolean;
  userId: string | null;
  userName: string;
  authorNames: Record<string, string>;
  onOpenThread?: (rootId: string) => void;
}

export interface ListeningGameState {
  enabled: boolean;
  eventId: string | null;
  hostId: string | null;
  isHost: boolean;
  optedInIds: ReadonlySet<string>;
  selfOptedIn: boolean;
  rosterLoaded: boolean;
  selfRoomMemberId: string | null;
  openRound: ListeningRound | null;
  activeRound: ListeningRound | null;
  rounds: ListeningRound[];
  checksByRound: ReadonlyMap<string, ListeningCheck[]>;
  draftRole: CardSide | null;
  pendingPointId: string | null;
  ringingUserId: string | null;
  busyAction: string | null;
  tapOwnCardDown: () => void;
  cancelDraft: () => void;
  startFromPoint: (pointId: string) => void;
  pickPartner: (partnerId: string) => Promise<void>;
  accept: (roundId: string) => Promise<void>;
  decline: (roundId: string, reason: string) => Promise<void>;
  cancelPending: (roundId: string) => Promise<void>;
  flipOwnCard: () => Promise<void>;
  togglePause: () => Promise<void>;
  ring: () => Promise<void>;
  submitRating: (roundId: string, checkIndex: number, rating: number) => Promise<void>;
  askAgain: (roundId: string) => Promise<void>;
  endRound: (roundId: string) => Promise<void>;
  endOnLeave: () => Promise<void>;
  optInFromCall: (comprehensionRating?: number | null) => Promise<boolean>;
  refresh: () => Promise<void>;
}

function upsertCheckInMap(map: Map<string, ListeningCheck[]>, incoming: ListeningCheck): Map<string, ListeningCheck[]> {
  const next = new Map(map);
  const existing = next.get(incoming.roundId) ?? [];
  const updated = upsertListeningCheck(existing, incoming);
  if (updated === existing) return map;
  next.set(incoming.roundId, updated);
  return next;
}

function mergeRoundSnapshot(prev: ListeningRound[], fetched: ListeningRound[]): ListeningRound[] {
  const byId = new Map<string, ListeningRound>();
  for (const r of prev) byId.set(r.id, r);
  for (const r of fetched) byId.set(r.id, mergeListeningRound(byId.get(r.id), r));
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function mergeCheckSnapshot(
  prev: Map<string, ListeningCheck[]>,
  fetched: Map<string, ListeningCheck[]>,
): Map<string, ListeningCheck[]> {
  const next = new Map(prev);
  for (const [roundId, fetchedChecks] of fetched.entries()) {
    const existing = next.get(roundId) ?? [];
    const byIdx = new Map<number, ListeningCheck>();
    for (const c of existing) byIdx.set(c.checkIndex, c);
    for (const c of fetchedChecks) byIdx.set(c.checkIndex, mergeListeningCheck(byIdx.get(c.checkIndex), c));
    next.set(roundId, [...byIdx.values()].sort((a, b) => a.checkIndex - b.checkIndex));
  }
  return next;
}

function maybeOpenRoundThread(
  incoming: ListeningRound,
  prevStatus: ListeningRound['status'] | undefined,
  userId: string,
  onOpenThread: ((rootId: string) => void) | undefined,
): boolean {
  const partnerPending = incoming.status === 'pending' && prevStatus !== 'pending' && incoming.partnerId === userId;
  const pairActive = incoming.status === 'active' && prevStatus !== 'active' && isInRoundPair(incoming, userId);
  if (!partnerPending && !pairActive) return false;
  if (incoming.threadRootId) onOpenThread?.(incoming.threadRootId);
  return true;
}

function notifyRoundStatusChange(
  incoming: ListeningRound,
  prevStatus: ListeningRound['status'] | undefined,
  userId: string,
  authorNames: Record<string, string>,
  onOpenThread: ((rootId: string) => void) | undefined,
  clearDraft: () => void,
): void {
  if (maybeOpenRoundThread(incoming, prevStatus, userId, onOpenThread)) return;
  if (incoming.status === 'declined' && prevStatus !== 'declined' && incoming.starterId === userId) {
    toast(LISTENING_GAME_UI.declinedNotice(authorNames[incoming.partnerId] ?? 'Your partner', incoming.declineReason ?? ''));
    clearDraft();
    return;
  }
  if (incoming.status === 'ended' && prevStatus && prevStatus !== 'ended') {
    if (isInRoundPair(incoming, userId) && incoming.endedBy && incoming.endedBy !== userId) {
      toast(LISTENING_GAME_UI.endedNotice(authorNames[incoming.endedBy]));
    }
    clearDraft();
  }
}

export function useListeningGame({
  conversationId,
  eventId,
  inCall,
  userId,
  userName,
  authorNames,
  onOpenThread,
}: UseListeningGameInput): ListeningGameState {
  const enabled = Boolean(inCall && conversationId && eventId && userId);
  const roster = useListeningRoster(enabled, eventId, userId, userName);
  const [rounds, setRounds] = useState<ListeningRound[]>([]);
  const [checksByRound, setChecksByRound] = useState<Map<string, ListeningCheck[]>>(() => new Map());
  const [draftRole, setDraftRole] = useState<CardSide | null>(null);
  const [pendingPointId, setPendingPointId] = useState<string | null>(null);
  const [ringingUserId, setRingingUserId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const ringTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenRingSeq = useRef<Map<string, number>>(new Map());
  const prevRoundStatus = useRef<Map<string, ListeningRound['status']>>(new Map());
  const authorNamesRef = useRef(authorNames);
  authorNamesRef.current = authorNames;
  const onOpenThreadRef = useRef(onOpenThread);
  onOpenThreadRef.current = onOpenThread;

  const triggerRingFeedback = useCallback((round: ListeningRound, uid: string) => {
    const lastSeq = seenRingSeq.current.get(round.id) ?? 0;
    if (round.ringSeq <= lastSeq || !round.lastRingBy) return;
    seenRingSeq.current.set(round.id, round.ringSeq);
    setRingingUserId(round.lastRingBy);
    if (ringTimer.current) clearTimeout(ringTimer.current);
    ringTimer.current = setTimeout(() => setRingingUserId(null), RING_HIGHLIGHT_MS);
    if (round.status === 'active' && isInRoundPair(round, uid)) playListeningBell();
  }, []);

  const staleWhileHiddenRef = useRef(false);

  const loadState = useCallback(async () => {
    if (!enabled || !conversationId) return;
    if (isHidden()) {
      staleWhileHiddenRef.current = true;
      return;
    }
    staleWhileHiddenRef.current = false;
    try {
      const state = await getConversationListeningState(conversationId);
      for (const r of state.rounds) {
        if (!seenRingSeq.current.has(r.id)) seenRingSeq.current.set(r.id, r.ringSeq);
        if (!prevRoundStatus.current.has(r.id)) prevRoundStatus.current.set(r.id, r.status);
      }
      setRounds((prev) => mergeRoundSnapshot(prev, state.rounds));
      setChecksByRound((prev) => mergeCheckSnapshot(prev, state.checksByRound));
    } catch (err) {
      if (isHiddenTabDeferredError(err)) {
        staleWhileHiddenRef.current = true;
      } else {
        console.error('[listening-game] loadState failed:', err);
      }
    }
  }, [enabled, conversationId]);

  useEffect(() => {
    if (!enabled || !conversationId || !userId) {
      setRounds([]);
      setChecksByRound(new Map());
      setDraftRole(null);
      setPendingPointId(null);
      seenRingSeq.current.clear();
      prevRoundStatus.current.clear();
      staleWhileHiddenRef.current = false;
      return;
    }

    const refreshIfVisible = () => {
      if (isHidden()) { staleWhileHiddenRef.current = true; return; }
      void loadState();
    };
    refreshIfVisible();
    const clearDraft = () => {
      setDraftRole(null);
      setPendingPointId(null);
    };

    const unsubRound = onListeningRound((incoming) => {
      if (incoming.conversationId !== conversationId) return;
      const prevStatus = prevRoundStatus.current.get(incoming.id);
      prevRoundStatus.current.set(incoming.id, incoming.status);
      setRounds((prev) => upsertListeningRound(prev, incoming));
      triggerRingFeedback(incoming, userId);
      notifyRoundStatusChange(incoming, prevStatus, userId, authorNamesRef.current, onOpenThreadRef.current, clearDraft);
    });

    const unsubCheck = onListeningCheck((incoming) => {
      if (incoming.conversationId !== conversationId) return;
      setChecksByRound((prev) => upsertCheckInMap(prev, incoming));
    });

    const unsubResync = onChatResync(refreshIfVisible);
    const onVisibility = () => {
      if (!isHidden() && staleWhileHiddenRef.current) refreshIfVisible();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubRound();
      unsubCheck();
      unsubResync();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      if (ringTimer.current) clearTimeout(ringTimer.current);
    };
  }, [enabled, conversationId, userId, loadState, triggerRingFeedback]);

  const openRound = useMemo(
    () => rounds.find((r) => r.status === 'pending' || r.status === 'active') ?? null,
    [rounds],
  );
  const activeRound = useMemo(
    () => (openRound?.status === 'active' ? openRound : null),
    [openRound],
  );

  const runAction = useCallback(async <T,>(key: string, fn: () => Promise<T>): Promise<T | null> => {
    setBusyAction(key);
    try {
      return await fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not complete action';
      if (msg.trim() !== 'listening_game: ring cooldown') {
        toast.error(msg.replace(/^listening_game:\s*/i, ''));
      }
      return null;
    } finally {
      setBusyAction(null);
    }
  }, []);

  const tapOwnCardDown = useCallback(() => {
    if (!roster.selfOptedIn || openRound) return;
    primeListeningBell();
    setDraftRole((prev) => (prev === 'speaker' ? 'listener' : 'speaker'));
  }, [roster.selfOptedIn, openRound]);

  const cancelDraft = useCallback(() => {
    setDraftRole(null);
    setPendingPointId(null);
  }, []);

  const startFromPoint = useCallback(
    (pointId: string) => {
      if (!roster.selfOptedIn || openRound) return;
      primeListeningBell();
      setPendingPointId(pointId);
      setDraftRole((prev) => prev ?? 'speaker');
    },
    [roster.selfOptedIn, openRound],
  );

  const pickPartner = useCallback(
    async (partnerId: string) => {
      if (!conversationId || !draftRole) return;
      primeListeningBell();
      const created = await runAction('start', () =>
        startListeningRound({ conversationId, partnerId, starterRole: draftRole, pointId: pendingPointId }),
      );
      if (created) {
        prevRoundStatus.current.set(created.id, created.status);
        setRounds((prev) => upsertListeningRound(prev, created));
        setDraftRole(null);
        setPendingPointId(null);
        if (created.threadRootId) onOpenThreadRef.current?.(created.threadRootId);
      }
    },
    [conversationId, draftRole, pendingPointId, runAction],
  );

  const accept = useCallback(
    async (roundId: string) => {
      primeListeningBell();
      const res = await runAction('accept', () => acceptListeningRound(roundId));
      if (res) {
        prevRoundStatus.current.set(res.round.id, res.round.status);
        setRounds((prev) => upsertListeningRound(prev, res.round));
        setChecksByRound((prev) => upsertCheckInMap(prev, res.check));
        if (res.round.threadRootId) onOpenThreadRef.current?.(res.round.threadRootId);
      }
    },
    [runAction],
  );

  const decline = useCallback(
    async (roundId: string, reason: string) => {
      const trimmed = reason.trim();
      if (!trimmed) {
        toast.error('Please enter a brief reason to decline.');
        return;
      }
      const updated = await runAction('decline', () => declineListeningRound(roundId, trimmed));
      if (updated) {
        prevRoundStatus.current.set(updated.id, updated.status);
        setRounds((prev) => upsertListeningRound(prev, updated));
      }
    },
    [runAction],
  );

  const cancelPending = useCallback(
    async (roundId: string) => {
      const updated = await runAction('cancel', () => cancelListeningRound(roundId));
      if (updated) {
        prevRoundStatus.current.set(updated.id, updated.status);
        setRounds((prev) => upsertListeningRound(prev, updated));
        toast(LISTENING_GAME_UI.cancelledNotice);
      }
    },
    [runAction],
  );

  const flipOwnCard = useCallback(async () => {
    if (!activeRound) return;
    const updated = await runAction('flip', () => flipListeningCard(activeRound.id));
    if (updated) setRounds((prev) => upsertListeningRound(prev, updated));
  }, [activeRound, runAction]);

  const togglePause = useCallback(async () => {
    if (!activeRound) return;
    const updated = await runAction('pause', () => setListeningPaused(activeRound.id, !activeRound.paused));
    if (updated) setRounds((prev) => upsertListeningRound(prev, updated));
  }, [activeRound, runAction]);

  const ring = useCallback(async () => {
    if (!activeRound || !userId) return;
    primeListeningBell();
    const updated = await runAction('ring', () => ringListeningBell(activeRound.id));
    if (updated) {
      setRounds((prev) => upsertListeningRound(prev, updated));
      triggerRingFeedback(updated, userId);
    }
  }, [activeRound, userId, runAction, triggerRingFeedback]);

  const submitRating = useCallback(
    async (roundId: string, checkIndex: number, rating: number) => {
      const updated = await runAction(`rate:${checkIndex}`, () => submitListeningRating(roundId, checkIndex, rating));
      if (updated) setChecksByRound((prev) => upsertCheckInMap(prev, updated));
    },
    [runAction],
  );

  const askAgain = useCallback(
    async (roundId: string) => {
      const res = await runAction('ask-again', () => askAgainListeningRound(roundId));
      if (res) {
        setRounds((prev) => upsertListeningRound(prev, res.round));
        setChecksByRound((prev) => upsertCheckInMap(prev, res.check));
      }
    },
    [runAction],
  );

  const endRound = useCallback(
    async (roundId: string) => {
      const updated = await runAction('end', () => endListeningRound(roundId, 'ended'));
      if (updated) {
        prevRoundStatus.current.set(updated.id, updated.status);
        setRounds((prev) => upsertListeningRound(prev, updated));
      }
    },
    [runAction],
  );

  const endOnLeave = useCallback(async () => {
    if (!openRound || !userId || !isInRoundPair(openRound, userId)) return;
    try {
      await endListeningRound(openRound.id, 'left');
    } catch {
      // Non-blocking on leave; server chat_call_seen trigger also enforces cleanup.
    }
  }, [openRound, userId]);

  return {
    enabled,
    eventId,
    hostId: roster.hostId,
    isHost: roster.isHost,
    optedInIds: roster.optedInIds,
    selfOptedIn: roster.selfOptedIn,
    rosterLoaded: roster.rosterLoaded,
    selfRoomMemberId: roster.selfRoomMemberId,
    openRound,
    activeRound,
    rounds,
    checksByRound,
    draftRole,
    pendingPointId,
    ringingUserId,
    busyAction,
    tapOwnCardDown,
    cancelDraft,
    startFromPoint,
    pickPartner,
    accept,
    decline,
    cancelPending,
    flipOwnCard,
    togglePause,
    ring,
    submitRating,
    askAgain,
    endRound,
    endOnLeave,
    optInFromCall: roster.optInFromCall,
    refresh: loadState,
  };
}
