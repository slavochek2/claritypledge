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

/** The folded card's line. */
export function foldedRoundLine(listening: ListeningGameState, round: ListeningRound, userId: string, nameOf: (id: string) => string): string {
  const state = roundState(listening, round, userId);
  const other = getFirstName(nameOf(round.speakerId === userId ? round.listenerId : round.speakerId));
  const says = typeof state === 'number' ? `${state}/10` : state === 'answered' ? LISTENING_GAME_UI.answeredHidden : LISTENING_GAME_UI.numberNeededInLine;
  return `${LISTENING_GAME_UI.roundWith(other)} · ${says}`;
}

/** Your rounds that ended with both numbers shown, newest first (More, "My rounds"). */
export function finishedRounds(listening: ListeningGameState, userId: string) {
  return listening.rounds
    .filter((r) => r.status === 'ended' && isInRoundPair(r, userId) && isRoundCheckRevealed(r, listening.checksByRound.get(r.id) ?? []))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
