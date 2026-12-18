/**
 * @file room-step.ts
 * @description P1857 (D4): the one next step a person has in the call, and the words for it while it is out of sight.
 */
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { othersInCall } from '@/app/hooks/listening-partners';
import { isInRoundPair, isRoundCheckRevealed, type ListeningRound } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { getFirstName } from '@/app/components/partners/utils';

/** `round`: your own (asked, accepted or running). `others`: two other people are in one. `alone`: nobody to ask. */
export type RoomStep = { kind: 'off' | 'alone' | 'idle' } | { kind: 'round' | 'others'; round: ListeningRound };

export function roomStep(listening: ListeningGameState, userId: string, participantIds: readonly string[]): RoomStep {
  if (!listening.enabled) return { kind: 'off' };
  const round = listening.openRound;
  if (round) return { kind: isInRoundPair(round, userId) ? 'round' : 'others', round };
  return { kind: othersInCall(userId, participantIds).length > 0 ? 'idle' : 'alone' };
}

/** A desktop's row above the tray has the ask and Transcribe or Clarify, except while a round of yours runs or your request
 *  waits: the panel has those. A request to you leaves the row as it is (D39). */
export function trayHasAsk(listening: ListeningGameState, userId: string): boolean {
  const round = listening.openRound;
  return !round || !isInRoundPair(round, userId) || (round.status === 'pending' && round.partnerId === userId);
}

/** D20, D47: the ask's word. Not opted in, the press opens the principle to read first, and the word says so. */
export const askWord = (optedIn: boolean) => (optedIn ? LISTENING_GAME_UI.pullUpToSpeak : LISTENING_GAME_UI.reviewPrinciple);

/** Where your own round stands, for the folded card and the top bar. Never says a number before both have answered. */
export function roundState(listening: ListeningGameState, round: ListeningRound, userId: string) {
  if (round.status === 'pending') return round.partnerId === userId ? 'incoming' as const : 'waiting' as const;
  const checks = listening.checksByRound.get(round.id) ?? [];
  if (isRoundCheckRevealed(round, checks)) return Math.min(round.speakerSlider ?? 0, round.listenerSlider ?? 0);
  const first = checks.find((c) => c.checkIndex === 1);
  const answered = round.speakerId === userId ? first?.speakerAnswered : first?.listenerAnswered;
  return answered ? 'answered' as const : 'number-needed' as const;
}

/** The round in a few words, in the top bar while a sheet covers it. */
export function roundWord(listening: ListeningGameState, round: ListeningRound, userId: string, nameOf: (id: string) => string): string {
  const state = roundState(listening, round, userId);
  if (state === 'incoming') return LISTENING_GAME_UI.incomingAsk(getFirstName(nameOf(round.speakerId)));
  if (state === 'waiting') return LISTENING_GAME_UI.pendingRoundReturn;
  if (state === 'number-needed') return LISTENING_GAME_UI.numberNeeded;
  return state === 'answered' ? LISTENING_GAME_UI.activeRoundReturn : LISTENING_GAME_UI.roundAtReturn(state);
}

/**
 * D26: the chat panel's bar back to the round (a desktop), the round named first; your own request that still waits is in
 * the panel too (D55). Null for a request to you: its card stands over the panel (D56), so a bar would put it in two places.
 */
export function roundBarWord(listening: ListeningGameState, userId: string, nameOf: (id: string) => string): string | null {
  const round = listening.openRound;
  if (!round) return null;
  const { roundBar } = LISTENING_GAME_UI;
  if (!isInRoundPair(round, userId)) {
    const second = round.status === 'pending' ? round.partnerId : round.listenerId;
    return roundBar(round.status === 'pending' ? LISTENING_GAME_UI.roundBarWaiting : LISTENING_GAME_UI.roundBarPair(getFirstName(nameOf(round.speakerId)), getFirstName(nameOf(second))));
  }
  const state = roundState(listening, round, userId);
  if (state === 'incoming') return null;
  if (state === 'waiting') return roundBar(LISTENING_GAME_UI.roundBarWaiting);
  if (state === 'number-needed') return roundBar(LISTENING_GAME_UI.numberNeededInLine);
  return roundBar(state === 'answered' ? LISTENING_GAME_UI.roundBarAnswered : `${state}/10`);
}

/** The word of the way back to your own round, or null when none is needed: nothing covers the round, or it is a request
 *  to you on a desktop, whose card stands over everything (D56). */
export function ownRoundReturnWord(listening: ListeningGameState, step: RoomStep, userId: string, nameOf: (id: string) => string, at: { away: boolean; isDesktop: boolean }): string | null {
  if (!at.away || step.kind !== 'round') return null;
  if (at.isDesktop && step.round.status === 'pending' && step.round.partnerId === userId) return null;
  return roundWord(listening, step.round, userId, nameOf);
}

/** The folded card's line in two parts. Round 2, D24: on a narrow phone the name part is cut, never what it says. */
export function foldedRoundParts(listening: ListeningGameState, round: ListeningRound, userId: string, nameOf: (id: string) => string) {
  const state = roundState(listening, round, userId);
  const other = getFirstName(nameOf(round.speakerId === userId ? round.listenerId : round.speakerId));
  const says = typeof state === 'number' ? `${state}/10` : state === 'answered' ? LISTENING_GAME_UI.answeredHidden : LISTENING_GAME_UI.numberNeededInLine;
  return { who: LISTENING_GAME_UI.roundWith(other), says };
}

/** The folded card's line. */
export function foldedRoundLine(listening: ListeningGameState, round: ListeningRound, userId: string, nameOf: (id: string) => string): string {
  const { who, says } = foldedRoundParts(listening, round, userId, nameOf);
  return `${who} · ${says}`;
}

/** Your rounds that ended with both numbers shown, newest first (More, "My rounds"). */
export function finishedRounds(listening: ListeningGameState, userId: string) {
  return listening.rounds
    .filter((r) => r.status === 'ended' && isInRoundPair(r, userId) && isRoundCheckRevealed(r, listening.checksByRound.get(r.id) ?? []))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
