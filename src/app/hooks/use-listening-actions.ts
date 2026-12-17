/**
 * @file use-listening-actions.ts
 * @description P1725: mutation actions hook extracted from use-listening-game.ts to keep
 * use-listening-game.ts well under the quality-ratchet 400-line limit.
 */
import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import {
  acceptListeningRound,
  cancelListeningRound,
  declineListeningRound,
  endListeningRound,
  isInRoundPair,
  isRoundCheckRevealed,
  ringListeningBell,
  startListeningRound,
  submitListeningRating,
  updateListeningSlider,
  upsertListeningRound,
  type ListeningCheck,
  type ListeningRound,
} from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { primeListeningBell } from '@/lib/calls/listening-bell';
import { upsertCheckInMap } from './use-listening-round-events';
import type { ListeningRefs } from './use-listening-sync';

/** What a round is about. Nothing set: what was just said. */
export interface AskTopic {
  pointId?: string | null;
  storyId?: string | null;
  canvasId?: string | null;
}

interface DraftHandle {
  clearDraft: () => void;
}

/** The other person may end a round before the reply to your own press arrives. That round is over: nothing reopens it. */
const OVER = new Set<ListeningRound['status']>(['declined', 'cancelled', 'ended']);

const serverSays = (err: unknown, fallback: string) =>
  (err instanceof Error ? err.message : fallback).replace(/^listening_game:\s*/i, '').trim();

export function useListeningActions(opts: {
  conversationId: string | null;
  userId: string | null;
  isHost: boolean;
  rounds: ListeningRound[];
  openRound: ListeningRound | null;
  activeRound: ListeningRound | null;
  checksByRound: Map<string, ListeningCheck[]>;
  draft: DraftHandle;
  setRounds: React.Dispatch<React.SetStateAction<ListeningRound[]>>;
  setChecksByRound: React.Dispatch<React.SetStateAction<Map<string, ListeningCheck[]>>>;
  setDeclineFormOpen: (open: boolean) => void;
  triggerRingFeedback: (round: ListeningRound, uid: string) => void;
  loadState: () => Promise<void>;
} & Pick<ListeningRefs,
  'roundsRef' | 'prevRoundStatus' | 'pendingSliderRef' | 'lastFlushedSliderRef' | 'sliderWriteSeqRef' | 'onOpenThreadRef'>) {
  const {
    conversationId, userId, isHost, rounds, openRound, activeRound, checksByRound, draft,
    setRounds, setChecksByRound, setDeclineFormOpen, roundsRef, prevRoundStatus, pendingSliderRef, lastFlushedSliderRef, sliderWriteSeqRef,
    onOpenThreadRef, triggerRingFeedback, loadState,
  } = opts;
  const [busyAction, setBusyAction] = useState<string | null>(null);
  // Two places may know first: the news (prevRoundStatus) and a re-read after a lost connection (the list itself).
  const isOver = useCallback((id: string) =>
    [prevRoundStatus.current.get(id), roundsRef.current.find((r) => r.id === id)?.status].some((s) => s !== undefined && OVER.has(s)), [prevRoundStatus, roundsRef]);

  const runAction = useCallback(async <T,>(key: string, fn: () => Promise<T>): Promise<T | null> => {
    setBusyAction(key);
    try {
      return await fn();
    } catch (err) {
      const cleaned = serverSays(err, 'Could not complete action');
      // The asker cancelled a moment before the answer: say so plainly and show what is true now (perhaps a new request).
      if (/not pending/i.test(cleaned) && (key === 'accept' || key === 'decline')) {
        toast(LISTENING_GAME_UI.requestGone);
        void loadState();
      } else if (cleaned !== 'ring cooldown') toast.error(cleaned);
      return null;
    } finally {
      setBusyAction(null);
    }
  }, [loadState]);

  const { clearDraft } = draft;
  const askToListen = useCallback(
    async (partnerId: string, topic: AskTopic = {}) => {
      if (!conversationId) return false;
      primeListeningBell();
      setBusyAction('start');
      try {
        const created = await startListeningRound({
          conversationId,
          partnerId,
          speakerRating: null,
          pointId: topic.pointId ?? null,
          storyId: topic.storyId ?? null,
          canvasId: topic.canvasId ?? null,
        });
        const over = isOver(created.round.id);
        if (!over) prevRoundStatus.current.set(created.round.id, created.round.status);
        setRounds((prev) => upsertListeningRound(prev, created.round));
        setChecksByRound((prev) => upsertCheckInMap(prev, created.check));
        clearDraft();
        if (!over && created.round.threadRootId) onOpenThreadRef.current?.(created.round.threadRootId, created.round.status);
        return true;
      } catch (err) {
        const cleaned = serverSays(err, 'Could not start listening round');
        if (/already open/i.test(cleaned)) {
          clearDraft();
          toast(LISTENING_GAME_UI.roundAlreadyOpenNotice());
          void loadState();
        } else {
          toast.error(cleaned);
        }
        return false;
      } finally {
        setBusyAction(null);
      }
    },
    [conversationId, clearDraft, isOver, prevRoundStatus, setRounds, setChecksByRound, onOpenThreadRef, loadState],
  );

  const accept = useCallback(
    async (roundId: string) => {
      primeListeningBell();
      setDeclineFormOpen(false);
      const res = await runAction('accept', () => acceptListeningRound(roundId));
      if (res) {
        const over = isOver(res.round.id);
        if (!over) prevRoundStatus.current.set(res.round.id, res.round.status);
        setRounds((prev) => upsertListeningRound(prev, res.round));
        setChecksByRound((prev) => upsertCheckInMap(prev, res.check));
        if (!over && res.round.threadRootId) onOpenThreadRef.current?.(res.round.threadRootId, res.round.status);
      }
      return res !== null;
    },
    [runAction, setDeclineFormOpen, isOver, prevRoundStatus, setRounds, setChecksByRound, onOpenThreadRef],
  );

  const decline = useCallback(
    async (roundId: string, reason: string) => {
      const trimmed = reason.trim();
      if (!trimmed) {
        toast.error('Please enter a brief reason to decline.');
        return false;
      }
      const updated = await runAction('decline', () => declineListeningRound(roundId, trimmed));
      if (updated) {
        setDeclineFormOpen(false);
        prevRoundStatus.current.set(updated.id, updated.status);
        setRounds((prev) => upsertListeningRound(prev, updated));
      }
      return updated !== null;
    },
    [runAction, setDeclineFormOpen, prevRoundStatus, setRounds],
  );

  const cancelRound = useCallback(
    async (roundId: string) => {
      const updated = await runAction('cancel', () => cancelListeningRound(roundId));
      if (updated) {
        prevRoundStatus.current.set(updated.id, updated.status);
        setRounds((prev) => upsertListeningRound(prev, updated));
        toast(LISTENING_GAME_UI.cancelledNotice);
      }
    },
    [runAction, prevRoundStatus, setRounds],
  );

  const ring = useCallback(async () => {
    if (!activeRound || !userId) return;
    primeListeningBell();
    const updated = await runAction('ring', () => ringListeningBell(activeRound.id));
    if (updated) {
      setRounds((prev) => upsertListeningRound(prev, updated));
      triggerRingFeedback(updated, userId);
    }
  }, [activeRound, userId, runAction, setRounds, triggerRingFeedback]);

  const submitRating = useCallback(
    async (roundId: string, rating: number) => {
      const res = await runAction('rate:1', () => submitListeningRating(roundId, 1, rating));
      if (res) {
        setRounds((prev) => upsertListeningRound(prev, res.round));
        setChecksByRound((prev) => upsertCheckInMap(prev, res.check));
      }
    },
    [runAction, setRounds, setChecksByRound],
  );

  const queueSliderValue = useCallback((roundId: string, value: number) => {
    sliderWriteSeqRef.current += 1;
    pendingSliderRef.current = { roundId, value };
    lastFlushedSliderRef.current = null;
  }, [pendingSliderRef, lastFlushedSliderRef, sliderWriteSeqRef]);

  const commitSliderValue = useCallback(async (roundId: string, value: number) => {
    if (lastFlushedSliderRef.current?.roundId === roundId && lastFlushedSliderRef.current.value === value) {
      lastFlushedSliderRef.current = null;
      if (pendingSliderRef.current?.roundId === roundId && pendingSliderRef.current.value === value) {
        pendingSliderRef.current = null;
      }
      return;
    }
    sliderWriteSeqRef.current += 1;
    lastFlushedSliderRef.current = null;
    try {
      const updated = await updateListeningSlider(roundId, value);
      if (pendingSliderRef.current?.roundId === roundId && pendingSliderRef.current.value === value) {
        pendingSliderRef.current = null;
      }
      setRounds((prev) => upsertListeningRound(prev, updated));
    } catch (err) {
      const msg = (err instanceof Error ? err.message : 'Could not update slider').replace(/^listening_game:\s*/i, '');
      if (!/not active|has ended|already closed|call ending/i.test(msg)) toast.error(msg);
    }
  }, [pendingSliderRef, lastFlushedSliderRef, sliderWriteSeqRef, setRounds]);

  const endRound = useCallback(
    async (roundId: string) => {
      const target = rounds.find((r) => r.id === roundId) ?? openRound;
      // Once it runs, the server decides whether the numbers were shown: the second one may land while this is sent.
      if (target?.status === 'pending' && (target.speakerId === userId || isHost)) {
        await cancelRound(roundId);
        return;
      }
      const pending = pendingSliderRef.current?.roundId === roundId ? pendingSliderRef.current.value : null;
      const seq = ++sliderWriteSeqRef.current;
      const updated = await runAction('end', () => endListeningRound(roundId, 'ended', pending));
      if (updated) {
        if (pending !== null && sliderWriteSeqRef.current === seq) {
          lastFlushedSliderRef.current = { roundId, value: pending, seq };
        }
        if (pendingSliderRef.current?.roundId === roundId) pendingSliderRef.current = null;
        prevRoundStatus.current.set(updated.id, updated.status);
        setRounds((prev) => upsertListeningRound(prev, updated));
      }
    },
    [rounds, openRound, userId, isHost, cancelRound, pendingSliderRef, lastFlushedSliderRef, sliderWriteSeqRef, runAction, prevRoundStatus, setRounds],
  );

  const endOnLeave = useCallback(async () => {
    if (!openRound || !userId) return;
    const revealed = isRoundCheckRevealed(openRound, checksByRound.get(openRound.id) ?? []);
    if (!revealed) {
      if (openRound.starterId !== userId) return;
      try {
        const updated = await cancelListeningRound(openRound.id);
        setRounds((prev) => upsertListeningRound(prev, updated));
      } catch {
        // Non-blocking on leave; server trigger enforces cleanup once chat_call_seen.gone_at is written.
      }
      return;
    }
    if (!isInRoundPair(openRound, userId)) return;
    const pending = pendingSliderRef.current?.roundId === openRound.id ? pendingSliderRef.current.value : null;
    const seq = ++sliderWriteSeqRef.current;
    try {
      const updated = await endListeningRound(openRound.id, 'ended', pending);
      if (pending !== null && sliderWriteSeqRef.current === seq) {
        lastFlushedSliderRef.current = { roundId: openRound.id, value: pending, seq };
      }
      if (pendingSliderRef.current?.roundId === openRound.id) pendingSliderRef.current = null;
      setRounds((prev) => upsertListeningRound(prev, updated));
    } catch {
      // Non-blocking on leave; server trigger enforces cleanup once chat_call_seen.gone_at is written.
    }
  }, [openRound, userId, checksByRound, pendingSliderRef, lastFlushedSliderRef, sliderWriteSeqRef, setRounds]);

  return { busyAction, askToListen, accept, decline, cancelRound, ring, submitRating, queueSliderValue, commitSliderValue, endRound, endOnLeave };
}
