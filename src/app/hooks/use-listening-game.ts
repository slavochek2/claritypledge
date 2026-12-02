/**
 * @file use-listening-game.ts
 * @description P1725 (2026-12-02 redesign): realtime Listening Game state inside an event call.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getConversationListeningState,
  isHiddenTabDeferredError,
  isInRoundPair,
  onListeningCheck,
  onListeningRound,
  updateListeningSlider,
  upsertListeningRound,
  type ListeningCheck,
  type ListeningRound,
} from '@/app/data/call-listening-game';
import { onChatResync } from '@/app/data/chat-calls';
import { playListeningBell, primeListeningBell } from '@/lib/calls/listening-bell';
import { useListeningRoster } from './use-listening-roster';
import { useListeningActions } from './use-listening-actions';
import {
  applyRoundSideEffects,
  mergeCheckSnapshot,
  mergeRoundSnapshot,
  upsertCheckInMap,
} from './use-listening-round-events';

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
  checksByRound: Map<string, ListeningCheck[]>;
  drafting: boolean;
  draftPartnerId: string | null;
  draftPointId: string | null;
  draftStoryId: string | null;
  declineFormOpen: boolean;
  ringingUserId: string | null;
  busyAction: string | null;
  openDraft: (opts?: { pointId?: string | null; storyId?: string | null; partnerId?: string | null }) => void;
  cancelDraft: () => void;
  selectDraftPartner: (partnerId: string | null) => void;
  selectDraftTopic: (pointId: string | null, storyId: string | null) => void;
  submitDraftStart: (speakerRating: number) => Promise<void>;
  startFromPoint: (pointId: string) => void;
  openDeclineForm: () => void;
  closeDeclineForm: () => void;
  accept: (roundId: string) => Promise<void>;
  decline: (roundId: string, reason: string) => Promise<void>;
  cancelRound: (roundId: string) => Promise<void>;
  ring: () => Promise<void>;
  submitRating: (roundId: string, rating: number) => Promise<void>;
  queueSliderValue: (roundId: string, value: number) => void;
  commitSliderValue: (roundId: string, value: number) => Promise<void>;
  endRound: (roundId: string) => Promise<void>;
  endOnLeave: () => Promise<void>;
  optInFromCall: (comprehensionRating?: number | null) => Promise<boolean>;
  setOptInChoice: (optedIn: boolean) => Promise<boolean>;
  refresh: () => Promise<void>;
}

const RING_HIGHLIGHT_MS = 2600;
const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

interface UseListeningGameInput {
  conversationId: string | null;
  eventId: string | null;
  inCall: boolean;
  userId: string | null;
  userName: string;
  authorNames: Record<string, string>;
  onOpenThread?: (rootId: string) => void;
  onOpenDraftPanel?: () => void;
}

function useListeningDraft(selfOptedIn: boolean, hasOpenRound: boolean, onOpenDraftPanel?: () => void) {
  const [drafting, setDrafting] = useState(false);
  const [draftPartnerId, setDraftPartnerId] = useState<string | null>(null);
  const [draftPointId, setDraftPointId] = useState<string | null>(null);
  const [draftStoryId, setDraftStoryId] = useState<string | null>(null);
  const onOpenRef = useRef(onOpenDraftPanel);
  onOpenRef.current = onOpenDraftPanel;

  const clearDraft = useCallback(() => {
    setDrafting(false);
    setDraftPartnerId(null);
    setDraftPointId(null);
    setDraftStoryId(null);
  }, []);

  useEffect(() => {
    if (!selfOptedIn && drafting) clearDraft();
  }, [selfOptedIn, drafting, clearDraft]);

  const openDraft = useCallback(
    (opts?: { pointId?: string | null; storyId?: string | null; partnerId?: string | null }) => {
      if (!selfOptedIn || hasOpenRound) return;
      primeListeningBell();
      setDrafting(true);
      if (opts?.partnerId !== undefined) setDraftPartnerId(opts.partnerId);
      if (opts?.pointId !== undefined) {
        setDraftPointId(opts.pointId);
        if (opts.pointId) setDraftStoryId(null);
      }
      if (opts?.storyId !== undefined) {
        setDraftStoryId(opts.storyId);
        if (opts.storyId) setDraftPointId(null);
      }
      onOpenRef.current?.();
    },
    [selfOptedIn, hasOpenRound],
  );

  const selectDraftTopic = useCallback((pointId: string | null, storyId: string | null) => {
    setDraftPointId(pointId);
    setDraftStoryId(pointId ? null : storyId);
  }, []);

  return { drafting, draftPartnerId, draftPointId, draftStoryId, clearDraft, openDraft, setDraftPartnerId, selectDraftTopic };
}

export function useListeningGame({
  conversationId, eventId, inCall, userId, userName, authorNames, onOpenThread, onOpenDraftPanel,
}: UseListeningGameInput): ListeningGameState {
  const enabled = Boolean(inCall && conversationId && eventId && userId);
  const roster = useListeningRoster(enabled, eventId, userId, userName);
  const [rounds, setRounds] = useState<ListeningRound[]>([]);
  const [checksByRound, setChecksByRound] = useState<Map<string, ListeningCheck[]>>(() => new Map());
  const [declineFormOpen, setDeclineFormOpen] = useState(false);
  const [ringingUserId, setRingingUserId] = useState<string | null>(null);

  const ringTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenRingSeq = useRef<Map<string, number>>(new Map());
  const prevRoundStatus = useRef<Map<string, ListeningRound['status']>>(new Map());
  const pendingSliderRef = useRef<{ roundId: string; value: number } | null>(null);
  const staleWhileHiddenRef = useRef(false);
  const authorNamesRef = useRef(authorNames);
  authorNamesRef.current = authorNames;
  const onOpenThreadRef = useRef(onOpenThread);
  onOpenThreadRef.current = onOpenThread;

  const openRound = useMemo(() => rounds.find((r) => r.status === 'pending' || r.status === 'active') ?? null, [rounds]);
  const activeRound = useMemo(() => (openRound?.status === 'active' ? openRound : null), [openRound]);
  const draft = useListeningDraft(roster.selfOptedIn, Boolean(openRound), onOpenDraftPanel);
  const { clearDraft, openDraft } = draft;

  const triggerRingFeedback = useCallback((round: ListeningRound, uid: string) => {
    const lastSeq = seenRingSeq.current.get(round.id) ?? 0;
    if (round.ringSeq <= lastSeq || !round.lastRingBy) return;
    seenRingSeq.current.set(round.id, round.ringSeq);
    setRingingUserId(round.lastRingBy);
    if (ringTimer.current) clearTimeout(ringTimer.current);
    ringTimer.current = setTimeout(() => setRingingUserId(null), RING_HIGHLIGHT_MS);
    if (round.status === 'active' && isInRoundPair(round, uid)) playListeningBell();
  }, []);

  const loadState = useCallback(async () => {
    if (!enabled || !conversationId) return;
    if (isHidden()) { staleWhileHiddenRef.current = true; return; }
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
      if (isHiddenTabDeferredError(err)) staleWhileHiddenRef.current = true;
      else console.error('[listening-game] loadState failed:', err);
    }
  }, [enabled, conversationId]);

  const flushPendingSlider = useCallback(async () => {
    const pending = pendingSliderRef.current;
    if (!pending) return;
    pendingSliderRef.current = null;
    try {
      const updated = await updateListeningSlider(pending.roundId, pending.value);
      setRounds((prev) => upsertListeningRound(prev, updated));
    } catch { /* non-blocking background flush */ }
  }, []);

  useEffect(() => {
    if (!enabled || !conversationId || !userId) {
      setRounds([]);
      setChecksByRound(new Map());
      clearDraft();
      setDeclineFormOpen(false);
      pendingSliderRef.current = null;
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
    const unsubRound = onListeningRound((incoming) => {
      if (incoming.conversationId !== conversationId) return;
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
        clearPendingSlider: () => { pendingSliderRef.current = null; },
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
      if (ringTimer.current) clearTimeout(ringTimer.current);
    };
  }, [enabled, conversationId, userId, loadState, triggerRingFeedback, clearDraft, flushPendingSlider]);

  const actions = useListeningActions({
    conversationId, userId, isHost: roster.isHost, rounds, openRound, activeRound, checksByRound,
    draft, setRounds, setChecksByRound, setDeclineFormOpen, prevRoundStatus, pendingSliderRef,
    onOpenThreadRef, triggerRingFeedback, loadState,
  });
  const startFromPoint = useCallback((pointId: string) => openDraft({ pointId, storyId: null }), [openDraft]);

  return {
    enabled, eventId, hostId: roster.hostId, isHost: roster.isHost, optedInIds: roster.optedInIds,
    selfOptedIn: roster.selfOptedIn, rosterLoaded: roster.rosterLoaded, selfRoomMemberId: roster.selfRoomMemberId,
    openRound, activeRound, rounds, checksByRound,
    drafting: draft.drafting, draftPartnerId: draft.draftPartnerId, draftPointId: draft.draftPointId, draftStoryId: draft.draftStoryId,
    declineFormOpen, ringingUserId,
    openDraft, cancelDraft: clearDraft, selectDraftPartner: draft.setDraftPartnerId,
    selectDraftTopic: draft.selectDraftTopic, startFromPoint,
    openDeclineForm: () => setDeclineFormOpen(true), closeDeclineForm: () => setDeclineFormOpen(false),
    optInFromCall: roster.optInFromCall, setOptInChoice: roster.setOptInChoice, refresh: loadState,
    ...actions,
  };
}
