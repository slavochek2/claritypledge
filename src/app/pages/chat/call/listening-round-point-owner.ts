/**
 * @file listening-round-point-owner.ts
 * @description P1725: whose position the round's point card shows in its owner row. Your partner's when you are in
 * the pair; the Speaker's for a watcher (the point is what the Speaker is explaining).
 */
import type { ListeningRound } from '@/app/data/call-listening-types';

export function roundPointOwnerId(round: Pick<ListeningRound, 'speakerId' | 'listenerId'>, viewerId: string): string {
  return round.speakerId === viewerId ? round.listenerId : round.speakerId;
}
