/**
 * @file use-phone-round-over.ts
 * @description P1857 D74, D65: on a phone, a round of yours that the other person ended (or a request that was withdrawn)
 * while its sheet was on screen stays there, saying so once over the last result, with × in the header, until you close it
 * or your next one takes its place. D81: a request answered Not now closes by itself (NotNowNotice.tsx says it). A desktop's side panel stays by itself (use-call-listening-wiring.ts).
 */
import { useCallback, useState, type RefObject } from 'react';
import type { ListeningRound } from '@/app/data/call-listening-game';
import { focusSoon } from './room/use-room-sheets';
import type { useCallListeningWiring } from './use-call-listening-wiring';

/** What the call room needs for it: whether a phone shows your own open round now, and the one that stays after it ended. */
export function usePhoneSheet({ on, wiring, covered, root }: {
  /** In a call, on a phone. */
  on: boolean;
  wiring: Pick<ReturnType<typeof useCallListeningWiring>, 'round' | 'listening'> & { userId: string };
  /** The chat or another sheet stands over the card. */
  covered: boolean;
  root: RefObject<HTMLDivElement | null>;
}) {
  const { round, listening, userId } = wiring;
  // A request to you is the notice instead (D72).
  const ownRoot = round.stepKey?.endsWith(':incoming') ? null : round.rootId;
  const inView = on && ownRoot !== null && !round.folded && !covered;
  const ended = usePhoneRoundOver({ inView, ownRoot, rounds: listening.rounds, userId });
  const over = on && ended ? { round: ended.round, close: () => { ended.close(); focusSoon(root, 'call-request-to-listen', 'call-chat'); } } : null;
  return { inView, over };
}

const isOpen = (r: ListeningRound) => r.status === 'pending' || r.status === 'active';

export function usePhoneRoundOver({ inView, ownRoot, rounds, userId }: {
  /** The sheet with your own open round is on screen now: not folded, and nothing stands over it. */
  inView: boolean;
  /** The thread of your own open request or round, or null. */
  ownRoot: string | null;
  rounds: readonly ListeningRound[];
  userId: string;
}): { round: ListeningRound; close: () => void } | null {
  const [seen, setSeen] = useState<string | null>(null);
  // While it is open, whether it is on screen decides; once it is over, what was on screen then stays (set during render:
  // the sheet must not go for one frame).
  const next = ownRoot ? (inView ? ownRoot : null) : seen;
  if (next !== seen) setSeen(next);
  const close = useCallback(() => setSeen(null), []);
  if (ownRoot || !seen) return null;
  const round = rounds.find((r) => r.threadRootId === seen);
  return round && !isOpen(round) && round.status !== 'declined' && round.endedBy !== userId ? { round, close } : null;
}
