/**
 * @file use-room-ask.ts
 * @description P1857 (D5, D6): asking someone to listen, and answering such a request, from wherever the person is.
 *
 * On a phone one tap asks: with two people in the call there is nobody to choose; with more, "Who should listen?" opens
 * first. On a desktop (D55) the tap opens the side panel: who, about what, then Send. Asking and accepting both need the
 * person's own yes to the principle: without it the principle screen opens, and what they were about to do waits for their
 * answer there (`intent`).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { AskTopic } from '@/app/hooks/use-listening-actions';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { othersInCall, soleOtherInCall } from '@/app/hooks/listening-partners';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { focusAccept } from './room/focus-accept';

/** What the person was about to do when the principle screen opened. */
type PrincipleIntent = { kind: 'ask'; partnerId: string; topic: AskTopic } | { kind: 'request' } | { kind: 'accept'; roundId: string };

const isNamed = (t: AskTopic) => Boolean(t.pointId || t.storyId || t.canvasId);

/** The request this person still has to answer, or null. */
export function incomingRound(listening: ListeningGameState, userId: string) {
  const open = listening.openRound;
  return open?.status === 'pending' && open.partnerId === userId ? open : null;
}

export function useRoomAsk({ listening, userId, participantIds, authorNames, principleOpen, setPrincipleOpen, isDesktop = false, onActed }: {
  listening: ListeningGameState;
  userId: string;
  participantIds: readonly string[];
  authorNames: Record<string, string>;
  principleOpen: boolean;
  setPrincipleOpen: (open: boolean) => void;
  /** D55: the ask opens the side panel's choice instead of sending. */
  isDesktop?: boolean;
  /** The person asked or accepted: on a phone, what covers the round steps aside. */
  onActed?: () => void;
}) {
  const acted = useRef(onActed);
  acted.current = onActed;
  const [whoTopic, setWhoTopic] = useState<AskTopic | null>(null);
  const intent = useRef<PrincipleIntent | null>(null);
  // Round 2, D23: the screen opened by Accept is about that request; it reads differently (CallPrincipleOverlay.tsx).
  const [openedFor, setOpenedFor] = useState<PrincipleIntent['kind'] | null>(null);
  // What is true when an answer comes back, not when it was asked for (saving the yes takes a moment).
  const now = useRef({ listening, participantIds });
  now.current = { listening, participantIds };
  const hasOpenRound = listening.openRound !== null;

  // Someone else's round began while this person was choosing, or everyone else left: there is nothing left to choose.
  const nobody = othersInCall(userId, participantIds).length === 0;
  useEffect(() => { if (hasOpenRound || nobody) setWhoTopic(null); }, [hasOpenRound, nobody]);
  // However the principle screen closed, what waited for it is over.
  useEffect(() => { if (!principleOpen) { intent.current = null; setOpenedFor(null); } }, [principleOpen]);
  // So is it when the person leaves the call screen while their yes is being saved.
  useEffect(() => () => { intent.current = null; }, []);
  // D23: the request Accept was pressed for went (the asker cancelled): the screen reads as any principle screen again,
  // so its button no longer promises a listening round. A yes there still says the request is gone (afterYes).
  const incomingId = incomingRound(listening, userId)?.id ?? null;
  useEffect(() => {
    const waiting = intent.current;
    if (openedFor === 'accept' && waiting?.kind === 'accept' && waiting.roundId !== incomingId) setOpenedFor(null);
  }, [openedFor, incomingId]);

  const openPrinciple = useCallback((next: PrincipleIntent | null) => {
    intent.current = next;
    setOpenedFor(next?.kind ?? null);
    setPrincipleOpen(true);
  }, [setPrincipleOpen]);

  /** Sends to one person. Who is in the call is read again: they may have left while the sheet or the principle was open. */
  const send = useCallback(async (partnerId: string, topic: AskTopic) => {
    if (!othersInCall(userId, now.current.participantIds).includes(partnerId)) {
      toast(LISTENING_GAME_UI.notInCall(authorNames[partnerId]));
      return false;
    }
    return now.current.listening.askToListen(partnerId, topic);
  }, [userId, authorNames]);

  const acceptRequest = useCallback(() => {
    const round = incomingRound(now.current.listening, userId);
    if (!round) return;
    acted.current?.();
    if (now.current.listening.selfOptedIn) void now.current.listening.accept(round.id);
    else openPrinciple({ kind: 'accept', roundId: round.id });
  }, [userId, openPrinciple]);

  /** D39, D55: one open round per call, so while a request to you waits every ask leads to its Accept. D40: not opted in,
   *  that is the principle of the Accept ("Opt in and listen", D23). */
  const leadToAccept = useCallback(() => {
    if (!now.current.listening.selfOptedIn) { acceptRequest(); return; }
    acted.current?.();
    focusAccept();
  }, [acceptRequest]);

  const askPerson = useCallback((partnerId: string, topic: AskTopic = {}) => {
    setWhoTopic(null);
    const { listening: game } = now.current;
    // A round began while this person was choosing: the choice is kept for after it.
    if (incomingRound(game, userId)) { leadToAccept(); return; }
    if (game.openRound) { toast(LISTENING_GAME_UI.roundAlreadyOpenNotice()); return; }
    acted.current?.();
    if (now.current.listening.selfOptedIn) void send(partnerId, topic);
    else openPrinciple({ kind: 'ask', partnerId, topic });
  }, [send, openPrinciple, userId, leadToAccept]);

  /** Opens the choice. P1857 D46: one kept after × opens again as it was, so the request carries it (Request on its own
   *  would ask about nothing and then clear it). */
  const openChoice = useCallback(() => {
    const { listening: game, participantIds: here } = now.current;
    if (isDesktop) acted.current?.();
    game.openDraft(game.drafting ? undefined : { partnerId: soleOtherInCall(userId, here) });
  }, [userId, isDesktop]);

  const requestToListen = useCallback((topic: AskTopic = {}) => {
    const { listening: game, participantIds: here } = now.current;
    if (game.openRound || game.busyAction || othersInCall(userId, here).length === 0) return;
    // A press that names its own topic (a point's or a story's Start) is that topic.
    const choose = !isNamed(topic) && (isDesktop || game.drafting);
    const sole = soleOtherInCall(userId, here);
    if (sole && !choose) askPerson(sole, topic);
    // D47: "Review principle" opens the principle at once, also in a group; what it led to comes after the yes.
    else if (!isNamed(topic) && !game.selfOptedIn) openPrinciple({ kind: 'request' });
    else if (choose) openChoice();
    else setWhoTopic(topic);
  }, [userId, isDesktop, askPerson, openPrinciple, openChoice]);

  const declineRequest = useCallback(() => {
    const round = incomingRound(now.current.listening, userId);
    if (round) void now.current.listening.decline(round.id, LISTENING_GAME_UI.notNowReason);
  }, [userId]);

  const afterYes = useCallback((waiting: PrincipleIntent) => {
    if (waiting.kind === 'ask') {
      void send(waiting.partnerId, waiting.topic);
      return;
    }
    if (waiting.kind === 'request') {
      const { listening: game, participantIds: here } = now.current;
      // Saving the yes took a moment: a round may have begun, or everyone else left.
      if (game.openRound || othersInCall(userId, here).length === 0) return;
      // Never sent from here, also when the others left but one: the button said "Opt in", not "Opt in and ask" (D47).
      if (isDesktop || game.drafting) openChoice();
      else setWhoTopic({});
      return;
    }
    if (incomingRound(now.current.listening, userId)?.id === waiting.roundId) void now.current.listening.accept(waiting.roundId);
    else toast(LISTENING_GAME_UI.requestGone);
  }, [send, userId, isDesktop, openChoice]);

  /** The answer on the principle screen. A no is first said to whoever is waiting for an answer, then saved. */
  const choosePrinciple = useCallback(async (optedIn: boolean) => {
    const waiting = intent.current;
    const request = incomingRound(now.current.listening, userId);
    if (!optedIn && request) {
      const declined = await now.current.listening.decline(request.id, LISTENING_GAME_UI.notNowReason);
      // Refused because it is already gone: the no can still be saved. Still waiting: it was not said, so stop here.
      if (!declined && incomingRound(now.current.listening, userId)?.id === request.id) return false;
    }
    const saved = await now.current.listening.setOptInChoice(optedIn);
    // Going back while it saved drops what was waiting (see the effect above); the yes itself stays.
    if (saved && optedIn && waiting && intent.current === waiting) afterYes(waiting);
    return saved;
  }, [userId, afterYes]);

  return {
    whoTopic,
    closeWho: useCallback(() => setWhoTopic(null), []),
    requestToListen,
    askPerson,
    acceptRequest,
    leadToAccept,
    /** D23: the principle screen is open because the person pressed Accept on a request. */
    openedForAccept: openedFor === 'accept',
    /** D40: the principle screen is open because of a press that sends once the person opts in ("Opt in and ask"). */
    openedForAsk: openedFor === 'ask',
    declineRequest,
    choosePrinciple,
    /** Read it, opt in or out, with nothing waiting on the answer. */
    reviewPrinciple: useCallback(() => openPrinciple(null), [openPrinciple]),
  };
}

export type RoomAsk = ReturnType<typeof useRoomAsk>;
