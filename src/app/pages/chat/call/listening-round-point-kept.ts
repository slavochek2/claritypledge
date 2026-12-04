/**
 * @file listening-round-point-kept.ts
 * @description P1767: the last few round points read in this tab, so the draft's card and the round's card after it
 * are one card on screen rather than two loads. Every card still reads afresh; a new position drops the kept one.
 */
import type { FeedPointCardOwner } from '@/app/components/feed/feed-point-card';
import type { PointWithUserPosition } from '@/app/types';

type Kept = { point: PointWithUserPosition; owner: FeedPointCardOwner | null };
const MAX_KEPT = 10;
const kept = new Map<string, Kept>();

export const keptPointRead = (key: string): Kept | undefined => kept.get(key);

export function keepPointRead(key: string, read: Kept): void {
  kept.delete(key);
  kept.set(key, read);
  const oldest = kept.keys().next().value;
  if (kept.size > MAX_KEPT && oldest !== undefined) kept.delete(oldest);
}

export function forgetPointRead(key: string): void {
  kept.delete(key);
}

export function forgetAllPointReads(): void {
  kept.clear();
}
