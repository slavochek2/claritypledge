/**
 * @file round-line.ts
 * @description P1857 round 7, D99: when the line about two others' round shows (RoundLine.tsx), and the room it takes.
 */
import type { ListeningRound } from '@/app/data/call-listening-game';
import type { RoomGame } from '../use-call-listening-wiring';

/** The line's height, which RoomColumn reserves as `--round-line` while it shows. */
export const ROUND_LINE_SPACE = '[--round-line:3.25rem]';

/** The line shows for someone outside the round, while it runs, unless that round is the panel they have open. */
export function roundLineRound(game: Pick<RoomGame, 'listening' | 'activeThreadId'>, userId: string, panelOpen: boolean): ListeningRound | null {
  const round = game.listening.activeRound;
  if (!round || round.status !== 'active') return null;
  if (round.speakerId === userId || round.listenerId === userId) return null;
  if (panelOpen && round.threadRootId && game.activeThreadId === round.threadRootId) return null;
  return round;
}
