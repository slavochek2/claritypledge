/**
 * @file use-listening-game.ts
 * @description P1725 (2026-12-02 redesign): realtime Listening Game state inside an event call.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-game';
import { primeListeningBell } from '@/lib/calls/listening-bell';
import { soleOptedInOther } from './listening-partners';
import { useListeningRoster } from './use-listening-roster';
import { useChatListeningRoster } from './use-chat-listening-roster';
import { useListeningActions } from './use-listening-actions';
import { useListeningLoader, useListeningRealtimeSync, useListeningRefs, useRingFeedback } from './use-listening-sync';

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
  /** P1779: the canvas the picked point came from, or null. */
  draftCanvasId: string | null;
  declineFormOpen: boolean;
  ringingUserId: string | null;
  busyAction: string | null;
  openDraft: (opts?: { pointId?: string | null; storyId?: string | null; partnerId?: string | null }) => void;
  cancelDraft: () => void;
  selectDraftPartner: (partnerId: string | null) => void;
  selectDraftTopic: (pointId: string | null, storyId: string | null, canvasId?: string | null) => void;
  submitDraftStart: (speakerRating: number) => Promise<void>;
  startFromPoint: (pointId: string, participantIds?: readonly string[]) => void;
  accept: (roundId: string) => Promise<void>;
  decline: (roundId: string, reason: string) => Promise<void>;
  openDeclineForm: () => void;
  closeDeclineForm: () => void;
  cancelRound: (roundId: string) => Promise<void>;
  ring: () => Promise<void>;
  submitRating: (roundId: string, rating: number) => Promise<void>;
  queueSliderValue: (roundId: string, value: number) => void;
  commitSliderValue: (roundId: string, value: number) => Promise<void>;
  endRound: (roundId: string) => Promise<void>;
  /** UAT 3: the round whose end awaits confirmation in its panel (the strap was pulled down), or null. */
  endAskedFor: string | null;
  /** The rounds have been read from the server at least once since this call screen mounted. */
  roundsLoaded: boolean;
  /** Ask to end: opens the round's panel on the confirmation. */
  askEndRound: (roundId: string) => void;
  dismissEndAsk: () => void;
  /** P1767: the round whose 10/10 view is on this person's screen: ending it asks nothing. */
  successShownFor: string | null;
  noteSuccessShown: (roundId: string | null) => void;
  endOnLeave: () => Promise<void>;
  optInFromCall: (comprehensionRating?: number | null) => Promise<boolean>;
  setOptInChoice: (optedIn: boolean) => Promise<boolean>;
  refresh: () => Promise<void>;
}

interface UseListeningGameInput {
  conversationId: string | null;
  eventId: string | null;
  /** P1776: a one-on-one or group chat plays with that chat's own yes (no event). */
  chatGame?: boolean;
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
  const [draftCanvasId, setDraftCanvasId] = useState<string | null>(null);
  const onOpenRef = useRef(onOpenDraftPanel);
  onOpenRef.current = onOpenDraftPanel;

  const clearDraft = useCallback(() => {
    setDrafting(false);
    setDraftPartnerId(null);
    setDraftPointId(null);
    setDraftStoryId(null);
    setDraftCanvasId(null);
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
        setDraftCanvasId(null);
        if (opts.pointId) setDraftStoryId(null);
      }
      if (opts?.storyId !== undefined) {
        setDraftStoryId(opts.storyId);
        if (opts.storyId) { setDraftPointId(null); setDraftCanvasId(null); }
      }
      // UAT 3: no panel while the Speaker chooses a listener on the stage; it opens once one is picked.
      if (opts?.partnerId) onOpenRef.current?.();
    },
    [selfOptedIn, hasOpenRound],
  );

  const selectDraftPartner = useCallback((partnerId: string | null) => {
    setDraftPartnerId(partnerId);
    if (partnerId) onOpenRef.current?.();
  }, []);

  const selectDraftTopic = useCallback((pointId: string | null, storyId: string | null, canvasId: string | null = null) => {
    setDraftPointId(pointId);
    setDraftStoryId(pointId ? null : storyId);
    setDraftCanvasId(pointId ? canvasId : null);
  }, []);

  return {
    drafting, draftPartnerId, draftPointId, draftStoryId, draftCanvasId,
    clearDraft, openDraft, selectDraftPartner, selectDraftTopic,
  };
}

/** UAT 3: pulling the strap down asks; the round's panel shows the confirmation. Cleared once the round is no longer active. */
function useEndAsk(rounds: readonly ListeningRound[], onOpenThread?: (rootId: string) => void) {
  const [endAskedFor, setEndAskedFor] = useState<string | null>(null);
  const onOpenRef = useRef(onOpenThread);
  onOpenRef.current = onOpenThread;
  const askEndRound = useCallback((roundId: string) => {
    setEndAskedFor(roundId);
    const root = rounds.find((r) => r.id === roundId)?.threadRootId;
    if (root) onOpenRef.current?.(root);
  }, [rounds]);
  const dismissEndAsk = useCallback(() => setEndAskedFor(null), []);
  const stillActive = rounds.some((r) => r.id === endAskedFor && r.status === 'active');
  useEffect(() => { if (endAskedFor && !stillActive) setEndAskedFor(null); }, [endAskedFor, stillActive]);
  const [successShownFor, noteSuccessShown] = useState<string | null>(null);
  return { endAskedFor, askEndRound, dismissEndAsk, successShownFor, noteSuccessShown };
}

/** P1776: an event plays with the event's yes; a one-on-one or group chat with its own. */
function useGameRoster(opts: UseListeningGameInput) {
  const { conversationId, eventId, chatGame = false, inCall, userId, userName } = opts;
  const inChat = Boolean(chatGame && !eventId);
  const enabled = Boolean(inCall && conversationId && (eventId || inChat) && userId);
  const eventRoster = useListeningRoster(enabled && !inChat, eventId, userId, userName);
  const chatRoster = useChatListeningRoster(enabled && inChat, conversationId, userId);
  return { enabled, roster: inChat ? chatRoster : eventRoster };
}

export function useListeningGame(input: UseListeningGameInput): ListeningGameState {
  const { conversationId, eventId, userId, authorNames, onOpenThread, onOpenDraftPanel } = input;
  const { enabled, roster } = useGameRoster(input);
  const [rounds, setRounds] = useState<ListeningRound[]>([]);
  const [checksByRound, setChecksByRound] = useState<Map<string, ListeningCheck[]>>(() => new Map());
  const [declineFormOpen, setDeclineFormOpen] = useState(false);
  const [roundsLoaded, markLoaded] = useRoomLoaded(enabled ? conversationId : null);
  const { ringingUserId, seenRingSeq, triggerRingFeedback } = useRingFeedback();
  const refs = useListeningRefs(rounds, authorNames, onOpenThread);
  const openRound = useMemo(() => rounds.find((r) => r.status === 'pending' || r.status === 'active') ?? null, [rounds]);
  const activeRound = useMemo(() => (openRound?.status === 'active' ? openRound : null), [openRound]);
  const draft = useListeningDraft(roster.selfOptedIn, Boolean(openRound), onOpenDraftPanel);
  const { loadState, flushPendingSlider } = useListeningLoader({
    enabled, conversationId, seenRingSeq, ...refs, setRounds, setChecksByRound, onLoaded: markLoaded,
  });
  useListeningRealtimeSync({
    enabled, conversationId, userId, loadState, flushPendingSlider, triggerRingFeedback,
    clearDraft: draft.clearDraft, setRounds, setChecksByRound, setDeclineFormOpen, seenRingSeq, ...refs,
  });
  const actions = useListeningActions({
    conversationId, userId, isHost: roster.isHost, rounds, openRound, activeRound, checksByRound,
    draft, setRounds, setChecksByRound, setDeclineFormOpen, ...refs, triggerRingFeedback, loadState,
  });
  const startFromPoint = useCallback((pointId: string, participantIds: readonly string[] = []) => {
    // A new draft only: a point started from an open draft changes its topic, never the listener already picked.
    const sole = draft.drafting ? null : soleOptedInOther(roster.optedInIds, userId, participantIds);
    draft.openDraft({ pointId, storyId: null, ...(sole ? { partnerId: sole } : {}) });
  }, [draft, roster.optedInIds, userId]);
  const endAsk = useEndAsk(rounds, onOpenThread);
  const openDeclineForm = useCallback(() => setDeclineFormOpen(true), []);
  const closeDeclineForm = useCallback(() => setDeclineFormOpen(false), []);

  return {
    enabled, eventId, ...roster, ...draft, openRound, activeRound, rounds, checksByRound,
    declineFormOpen, ringingUserId, cancelDraft: draft.clearDraft,
    selectDraftPartner: draft.selectDraftPartner, startFromPoint, openDeclineForm, closeDeclineForm,
    refresh: loadState, ...actions, ...endAsk, roundsLoaded,
  };
}

/** Whether the rounds have been read for this room. Per visit (review rounds 27 to 29): any change of room or of enabled
 *  starts a new visit, unloaded, returning to an earlier room included; only a load begun in this visit counts, so a
 *  late load from an earlier visit (even to the same room) does not. */
function useRoomLoaded(loadKey: string | null): [boolean, () => void] {
  const [state, setState] = useState<{ key: string | null; visit: number; loaded: boolean }>({ key: loadKey, visit: 0, loaded: false });
  // Reset while rendering (React's "adjusting state when a prop changes"), so no render shows the old visit as loaded.
  if (state.key !== loadKey) setState({ key: loadKey, visit: state.visit + 1, loaded: false });
  const visit = state.key === loadKey ? state.visit : state.visit + 1;
  const live = useRef(visit);
  useEffect(() => { live.current = visit; }, [visit]);
  const markLoaded = useCallback(() => {
    if (live.current === visit) setState((s) => (s.visit === visit ? { ...s, loaded: true } : s));
  }, [visit]);
  return [loadKey !== null && state.key === loadKey && state.loaded, markLoaded];
}
