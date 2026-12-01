/**
 * @file use-listening-game.ts
 * @description P1725: reactive state + actions for the Listening Game inside an event call.
 * Rides on the existing chat Realtime channel (zero extra channels) and useListeningRoster.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { onChatResync } from '@/app/data/chat-calls';
import {
  acceptListeningRound,
  askAgainListeningRound,
  cancelListeningRound,
  declineListeningRound,
  endListeningRound,
  flipListeningCard,
  getConversationListeningState,
  isInRoundPair,
  onListeningCheck,
  onListeningRound,
  ringListeningBell,
  setListeningRoundPaused,
  startListeningRound,
  submitListeningRating,
  type CardSide,
  type ListeningCheck,
  type ListeningRound,
} from '@/app/data/call-listening-game';
import { playListeningBell, primeListeningBell } from '@/lib/calls/listening-bell';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { useListeningRoster } from './use-listening-roster';

const RING_HIGHLIGHT_MS = 3000;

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
  endRound: (roundId: string, reason?: 'ended' | 'left') => Promise<void>;
  endOnLeave: () => Promise<void>;
  optInFromCall: (comprehensionRating?: number | null) => Promise<boolean>;
  refresh: () => Promise<void>;
}

function upsertRound(list: ListeningRound[], incoming: ListeningRound): ListeningRound[] {
  const idx = list.findIndex((r) => r.id === incoming.id);
  if (idx === -1) return [incoming, ...list];
  const next = list.slice();
  next[idx] = incoming;
  return next;
}

function upsertCheck(map: Map<string, ListeningCheck[]>, incoming: ListeningCheck): Map<string, ListeningCheck[]> {
  const next = new Map(map);
  const existing = next.get(incoming.roundId) ?? [];
  const idx = existing.findIndex((c) => c.id === incoming.id || c.checkIndex === incoming.checkIndex);
  const updated = idx === -1 ? [...existing, incoming] : existing.map((c, i) => (i === idx ? incoming : c));
  updated.sort((a, b) => a.checkIndex - b.checkIndex);
  next.set(incoming.roundId, updated);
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
    clearTimeout(ringTimer.current ?? undefined);
    ringTimer.current = setTimeout(() => setRingingUserId(null), RING_HIGHLIGHT_MS);
    if (round.status === 'active' && isInRoundPair(round, uid)) playListeningBell();
  }, []);

  const loadState = useCallback(async () => {
    if (!conversationId) return;
    try {
      const { rounds: loadedRounds, checks: loadedChecks } = await getConversationListeningState(conversationId);
      setRounds(loadedRounds);
      const nextChecks = new Map<string, ListeningCheck[]>();
      for (const c of loadedChecks) {
        const arr = nextChecks.get(c.roundId) ?? [];
        arr.push(c);
        nextChecks.set(c.roundId, arr);
      }
      for (const r of loadedRounds) {
        if (!seenRingSeq.current.has(r.id)) seenRingSeq.current.set(r.id, r.ringSeq);
        if (!prevRoundStatus.current.has(r.id)) prevRoundStatus.current.set(r.id, r.status);
      }
      setChecksByRound(nextChecks);
    } catch (err) {
      console.error('[listening-game] load state failed:', err);
    }
  }, [conversationId]);

  useEffect(() => {
    if (!enabled || !conversationId || !userId) {
      setRounds([]);
      setChecksByRound(new Map());
      setDraftRole(null);
      setPendingPointId(null);
      seenRingSeq.current.clear();
      prevRoundStatus.current.clear();
      return;
    }

    void loadState();

    const clearDraft = () => {
      setDraftRole(null);
      setPendingPointId(null);
    };

    const unsubRound = onListeningRound((incoming) => {
      if (incoming.conversationId !== conversationId) return;
      setRounds((prev) => upsertRound(prev, incoming));
      triggerRingFeedback(incoming, userId);
      const prevStatus = prevRoundStatus.current.get(incoming.id);
      prevRoundStatus.current.set(incoming.id, incoming.status);
      notifyRoundStatusChange(incoming, prevStatus, userId, authorNamesRef.current, onOpenThreadRef.current, clearDraft);
    });

    const unsubCheck = onListeningCheck((incoming) => {
      if (incoming.conversationId !== conversationId) return;
      setChecksByRound((prev) => upsertCheck(prev, incoming));
    });

    const unsubResync = onChatResync(() => {
      if (document.visibilityState === 'visible') void loadState();
    });

    return () => {
      unsubRound();
      unsubCheck();
      unsubResync();
      clearTimeout(ringTimer.current ?? undefined);
    };
  }, [enabled, conversationId, userId, loadState, triggerRingFeedback]);

  const openRound = useMemo(
    () => rounds.find((r) => r.status === 'pending' || r.status === 'active') ?? null,
    [rounds],
  );
  const activeRound = openRound?.status === 'active' ? openRound : null;

  const runAction = useCallback(async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    try {
      await fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Action failed';
      if (!msg.includes('ring cooldown')) toast.error(msg.replace(/^listening_game:\s*/i, ''));
    } finally {
      setBusyAction(null);
    }
  }, []);

  const tapOwnCardDown = useCallback(() => {
    if (!roster.selfOptedIn || openRound) return;
    primeListeningBell();
    setDraftRole((prev) => (prev === null ? 'speaker' : prev === 'speaker' ? 'listener' : 'speaker'));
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
      if (!conversationId || !draftRole || openRound) return;
      if (!roster.optedInIds.has(partnerId) || partnerId === userId) return;
      primeListeningBell();
      await runAction('start', async () => {
        const created = await startListeningRound(conversationId, partnerId, draftRole, pendingPointId);
        setRounds((prev) => upsertRound(prev, created));
        prevRoundStatus.current.set(created.id, created.status);
        setDraftRole(null);
        setPendingPointId(null);
        if (created.threadRootId) onOpenThreadRef.current?.(created.threadRootId);
      });
    },
    [conversationId, draftRole, openRound, roster.optedInIds, userId, pendingPointId, runAction],
  );

  const accept = useCallback(
    async (roundId: string) => {
      primeListeningBell();
      await runAction('accept', async () => {
        const { round, check } = await acceptListeningRound(roundId);
        setRounds((prev) => upsertRound(prev, round));
        setChecksByRound((prev) => upsertCheck(prev, check));
        prevRoundStatus.current.set(round.id, round.status);
      });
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
      await runAction('decline', async () => {
        const updated = await declineListeningRound(roundId, trimmed);
        setRounds((prev) => upsertRound(prev, updated));
        prevRoundStatus.current.set(updated.id, updated.status);
      });
    },
    [runAction],
  );

  const cancelPending = useCallback(
    async (roundId: string) => {
      await runAction('cancel', async () => {
        const updated = await cancelListeningRound(roundId);
        setRounds((prev) => upsertRound(prev, updated));
        prevRoundStatus.current.set(updated.id, updated.status);
        toast(LISTENING_GAME_UI.cancelledNotice);
      });
    },
    [runAction],
  );

  const flipOwnCard = useCallback(async () => {
    if (!activeRound) return;
    primeListeningBell();
    await runAction('flip', async () => {
      const updated = await flipListeningCard(activeRound.id);
      setRounds((prev) => upsertRound(prev, updated));
    });
  }, [activeRound, runAction]);

  const togglePause = useCallback(async () => {
    if (!activeRound) return;
    await runAction('pause', async () => {
      const updated = await setListeningRoundPaused(activeRound.id, !activeRound.paused);
      setRounds((prev) => upsertRound(prev, updated));
    });
  }, [activeRound, runAction]);

  const ring = useCallback(async () => {
    if (!activeRound || !userId) return;
    primeListeningBell();
    await runAction('ring', async () => {
      const updated = await ringListeningBell(activeRound.id);
      setRounds((prev) => upsertRound(prev, updated));
      triggerRingFeedback(updated, userId);
    });
  }, [activeRound, userId, runAction, triggerRingFeedback]);

  const submitRating = useCallback(
    async (roundId: string, checkIndex: number, rating: number) => {
      await runAction(`rate:${checkIndex}`, async () => {
        const updated = await submitListeningRating(roundId, checkIndex, rating);
        setChecksByRound((prev) => upsertCheck(prev, updated));
      });
    },
    [runAction],
  );

  const askAgain = useCallback(
    async (roundId: string) => {
      await runAction('ask-again', async () => {
        const { round, check } = await askAgainListeningRound(roundId);
        setRounds((prev) => upsertRound(prev, round));
        setChecksByRound((prev) => upsertCheck(prev, check));
      });
    },
    [runAction],
  );

  const endRound = useCallback(
    async (roundId: string, reason: 'ended' | 'left' = 'ended') => {
      await runAction('end', async () => {
        const updated = await endListeningRound(roundId, reason);
        setRounds((prev) => upsertRound(prev, updated));
        prevRoundStatus.current.set(updated.id, updated.status);
      });
    },
    [runAction],
  );

  const endOnLeave = useCallback(async () => {
    if (!openRound || !isInRoundPair(openRound, userId)) return;
    try {
      await endListeningRound(openRound.id, 'left');
    } catch {
      // ignore if already ended
    }
  }, [openRound, userId]);

  return {
    enabled,
    eventId,
    ...roster,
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
    refresh: loadState,
  };
}
