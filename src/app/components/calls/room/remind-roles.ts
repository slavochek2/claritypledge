/**
 * @file remind-roles.ts
 * @description P1857 round 7, D99: the bell is a role reminder, "Remind roles". Anyone in the call reaches it while a round
 * runs (never while a request waits), the speaker and listener included; pressing it rings today's bell (`lg_ring_bell`).
 * After a press it rests for 10 seconds, kept here by the presser's app as today's bell is: one rest for every place the
 * button stands (the round's panel and the line under the top bar).
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { getFirstName } from '@/app/components/partners/utils';
import { isInRoundPair, type ListeningRound } from '@/app/data/call-listening-game';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

export const REMIND_REST_MS = 10_000;

let restUntil = 0;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const read = () => restUntil;

/** Starts the rest. Exported for tests: a fresh call clears it. */
export function setRemindRest(until: number): void {
  restUntil = until;
  for (const l of listeners) l();
}

/** True while the button rests after a press; turns false by itself when the rest ends. */
export function useRemindResting(): boolean {
  const until = useSyncExternalStore(subscribe, read, read);
  const [, tick] = useState(0);
  const left = until - Date.now();
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => tick((n) => n + 1), left);
    return () => clearTimeout(t);
  }, [until, left]);
  return left > 0;
}

type NameOf = (id: string) => string;
export const firstNameOf = (authorNames: Record<string, string>): NameOf => (id) => getFirstName(authorNames[id] ?? LISTENING_GAME_UI.someone);

/** The hint on hover and on keyboard focus. */
export function remindHint(round: ListeningRound, viewerId: string, nameOf: NameOf): string {
  return isInRoundPair(round, viewerId) ? LISTENING_GAME_UI.remindHintPair : LISTENING_GAME_UI.remindHint(nameOf(round.speakerId), nameOf(round.listenerId));
}

/** What a reminder says in the call's notices, to the presser, to the two in the round and to everyone else. */
export function reminderLine(round: ListeningRound, ringerId: string, viewerId: string, nameOf: NameOf): string {
  if (ringerId === viewerId) return LISTENING_GAME_UI.reminderSent;
  if (isInRoundPair(round, viewerId)) return LISTENING_GAME_UI.remindedPair(nameOf(ringerId));
  return LISTENING_GAME_UI.remindedOthers(nameOf(ringerId), nameOf(round.speakerId), nameOf(round.listenerId));
}

/** The round "Remind roles" is for: the call's running round, never one that waits. */
export function remindableRound(game: Pick<ListeningGameState, 'activeRound'> | null | undefined): ListeningRound | null {
  const round = game?.activeRound ?? null;
  return round && round.status === 'active' ? round : null;
}
