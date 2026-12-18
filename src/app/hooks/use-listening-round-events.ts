/**
 * @file use-listening-round-events.ts
 * @description P1725: pure merge helpers and Realtime side-effect handler extracted from
 * use-listening-game.ts to keep hook complexity bounded under quality-ratchet limits.
 */
import { toast } from 'sonner';
import {
  getListeningDeclineReason,
  isInRoundPair,
  upsertListeningCheck,
  upsertListeningRound,
  type ListeningCheck,
  type ListeningRound,
} from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

export function upsertCheckInMap(
  prev: Map<string, ListeningCheck[]>,
  incoming: ListeningCheck,
): Map<string, ListeningCheck[]> {
  const next = new Map(prev);
  const existing = next.get(incoming.roundId) ?? [];
  next.set(incoming.roundId, upsertListeningCheck(existing, incoming));
  return next;
}

export function mergeRoundSnapshot(prev: ListeningRound[], incoming: ListeningRound[]): ListeningRound[] {
  let merged = [...prev];
  for (const r of incoming) merged = upsertListeningRound(merged, r);
  return merged.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export function mergeCheckSnapshot(
  prev: Map<string, ListeningCheck[]>,
  incoming: Map<string, ListeningCheck[]>,
): Map<string, ListeningCheck[]> {
  const next = new Map(prev);
  for (const [roundId, checks] of incoming.entries()) {
    let list = next.get(roundId) ?? [];
    for (const c of checks) list = upsertListeningCheck(list, c);
    next.set(roundId, list);
  }
  return next;
}

function maybeAutoOpenThread(
  incoming: ListeningRound,
  prevStatus: ListeningRound['status'] | undefined,
  userId: string,
  onOpenThread: ((rootId: string, status?: ListeningRound['status']) => void) | undefined,
): void {
  if (!incoming.threadRootId || !onOpenThread) return;
  // UAT 3: a request to listen opens no panel (the pulsing card and Not now say it); the round opens it once accepted.
  // P1857 D55: only for the person who accepted. The asker's panel has the request since they sent it: still showing it,
  // it becomes the round there; on the chat or closed, it stays as they left it.
  const becameActive = incoming.status === 'active' && prevStatus !== 'active' && isInRoundPair(incoming, userId) && incoming.starterId !== userId;
  if (becameActive) onOpenThread(incoming.threadRootId, incoming.status);
}

/** The other person of your round ended or withdrew it: your own press needs no notice. */
function byTheOther(round: ListeningRound, userId: string): boolean {
  return isInRoundPair(round, userId) && round.endedBy !== userId;
}

/** Your request was answered Not now. */
function sayDeclined(incoming: ListeningRound, authorNames: Record<string, string>): void {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  void getListeningDeclineReason(incoming.id).then((reason) => {
    toast(LISTENING_GAME_UI.declinedNotice(authorNames[incoming.partnerId] ?? 'Your partner', reason));
  });
}

/** The short notice at the top of the call. D74: none while the round's own view says it (`onScreen`). */
function notifyTerminalTransition(
  incoming: ListeningRound,
  prevStatus: ListeningRound['status'] | undefined,
  userId: string,
  authorNames: Record<string, string>,
  clearDraft: () => void,
  clearPendingSlider: (roundId: string) => void,
  onScreen: boolean,
): void {
  if (incoming.status === 'declined' && prevStatus !== 'declined' && incoming.speakerId === userId) {
    if (!onScreen) sayDeclined(incoming, authorNames);
    clearDraft();
    return;
  }
  if (incoming.status === 'cancelled' && prevStatus && prevStatus !== 'cancelled') {
    if (!onScreen && byTheOther(incoming, userId)) {
      // An End round before both numbers is stored as 'cancelled' too: what was running has ended.
      const ran = prevStatus === 'active';
      toast(ran ? LISTENING_GAME_UI.endedNotice(incoming.endedBy ? authorNames[incoming.endedBy] : null) : LISTENING_GAME_UI.cancelledNotice);
    }
    clearDraft();
    return;
  }
  if (incoming.status === 'ended' && prevStatus && prevStatus !== 'ended') {
    clearPendingSlider(incoming.id);
    if (!onScreen && incoming.endedBy && byTheOther(incoming, userId)) {
      toast(LISTENING_GAME_UI.endedNotice(authorNames[incoming.endedBy]));
    }
    clearDraft();
  }
}

const keepDraft = () => {};

export function applyRoundSideEffects(opts: {
  incoming: ListeningRound;
  prevStatus: ListeningRound['status'] | undefined;
  userId: string;
  authorNames: Record<string, string>;
  onOpenThread?: (rootId: string, status?: ListeningRound['status']) => void;
  clearDraft: () => void;
  closeDeclineForm: () => void;
  clearPendingSlider: (roundId: string) => void;
  isRoundShown?: (rootId: string) => boolean;
}): void {
  const { incoming, prevStatus, userId, authorNames, onOpenThread, clearDraft, closeDeclineForm, clearPendingSlider, isRoundShown } = opts;
  // P1767: your own new request replaces the draft with its round at once, so nothing else shows until Submit answers.
  const ownRequest = incoming.status === 'pending' && prevStatus !== 'pending' && incoming.starterId === userId;
  // P1857 D55: the status tells the call screen a request is still waiting (a phone opens nothing for it).
  if (ownRequest && incoming.threadRootId) onOpenThread?.(incoming.threadRootId, incoming.status);
  // P1857 D39: a point or story you are still choosing goes only when a round of yours takes its place (your request, or
  // a round you are in starting). Someone else's request to you, its withdrawal, your Not now, or a round between two other
  // people leaves it as it is.
  const open = incoming.status === 'pending' || incoming.status === 'active';
  const yours = incoming.starterId === userId || (incoming.status === 'active' && isInRoundPair(incoming, userId));
  if (open && yours) clearDraft();
  if (incoming.status !== 'pending') closeDeclineForm();
  maybeAutoOpenThread(incoming, prevStatus, userId, onOpenThread);
  notifyTerminalTransition(incoming, prevStatus, userId, authorNames, incoming.starterId === userId ? clearDraft : keepDraft, clearPendingSlider, Boolean(incoming.threadRootId && isRoundShown?.(incoming.threadRootId)));
}
