/**
 * @file room-step.ts
 * @description P1857 (D4): the one next step a person has in the call, and the words for it while it is out of sight.
 */
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { othersInCall } from '@/app/hooks/listening-partners';
import { isInRoundPair, isRoundCheckRevealed, type ListeningRound } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { getFirstName } from '@/app/components/partners/utils';

/** `round`: your own (you asked, or it runs). `asked`: someone asks you; the notice at the top has it (D72), so everything
 *  else stays as it was. `others`: two other people are in one. `alone`: nobody to ask. */
export type RoomStep = { kind: 'off' | 'alone' | 'idle' } | { kind: 'round' | 'asked' | 'others'; round: ListeningRound };

export function roomStep(listening: ListeningGameState, userId: string, participantIds: readonly string[]): RoomStep {
  if (!listening.enabled) return { kind: 'off' };
  const round = listening.openRound;
  if (round && !isInRoundPair(round, userId)) return { kind: 'others', round };
  if (round) return { kind: round.status === 'pending' && round.partnerId === userId ? 'asked' : 'round', round };
  return { kind: othersInCall(userId, participantIds).length > 0 ? 'idle' : 'alone' };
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

/** Where your own round stands, in a few words, the same in every place that leads back to it: the button above a desktop's
 *  tray, the bar in the chat and a phone's folded line (D69, D73). */
export function roundStateWord(listening: ListeningGameState, round: ListeningRound, userId: string): string {
  const state = roundState(listening, round, userId);
  if (state === 'waiting' || state === 'incoming') return LISTENING_GAME_UI.roundBarWaiting;
  if (state === 'number-needed') return LISTENING_GAME_UI.ratingNeeded;
  return state === 'answered' ? LISTENING_GAME_UI.roundBarAnswered : `${state}/10`;
}

/**
 * D26: the chat panel's bar back to the round (a desktop), the round named first; your own request that still waits is in
 * the panel too (D55). Null for a request to you: its notice stands at the top of the call (D72).
 */
export function roundBarWord(listening: ListeningGameState, userId: string, nameOf: (id: string) => string): string | null {
  const round = listening.openRound;
  if (!round) return null;
  const { roundBar } = LISTENING_GAME_UI;
  if (!isInRoundPair(round, userId)) {
    const second = round.status === 'pending' ? round.partnerId : round.listenerId;
    return roundBar(round.status === 'pending' ? LISTENING_GAME_UI.roundBarWaiting : LISTENING_GAME_UI.roundBarPair(getFirstName(nameOf(round.speakerId)), getFirstName(nameOf(second))));
  }
  return roundState(listening, round, userId) === 'incoming' ? null : roundBar(roundStateWord(listening, round, userId));
}

/** The folded card's line in two parts. Round 2, D24: on a narrow phone the name part is cut, never what it says. */
export function foldedRoundParts(listening: ListeningGameState, round: ListeningRound, userId: string, nameOf: (id: string) => string) {
  const other = getFirstName(nameOf(round.speakerId === userId ? round.partnerId : round.speakerId));
  return { who: LISTENING_GAME_UI.roundWith(other), says: roundState(listening, round, userId) === 'answered' ? LISTENING_GAME_UI.answeredHidden : roundStateWord(listening, round, userId) };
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
