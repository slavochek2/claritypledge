/**
 * @file use-live-point.ts
 * @description P1772: a point card's live positions, from the shared store (data/live-point-positions.ts). The card watches its point only
 * while `active` (on screen); the hook returns the shown person's position and, after a change, the re-read counts and own position.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { FeedPointCardOwner } from '@/app/components/feed/feed-point-card';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { livePointPositions, type LiveFresh, type LivePointSnapshot } from '@/app/data/live-point-positions';
import type { PointWithUserPosition } from '@/app/types';

const NOTHING: LivePointSnapshot = { owner: null, fresh: null };

export function useLivePoint(pointId: string | null, viewerId: string, ownerId: string | null, active = true): LivePointSnapshot {
  const on = active && !!pointId;
  const subscribe = useCallback(
    (cb: () => void) => (on && pointId ? livePointPositions.watch(viewerId, pointId, ownerId, cb) : () => undefined),
    [on, viewerId, pointId, ownerId],
  );
  const get = useCallback(() => (on && pointId ? livePointPositions.snapshot(pointId, ownerId) : NOTHING), [on, pointId, ownerId]);
  return useSyncExternalStore(subscribe, get, get);
}

/** The point with a re-read's counts and own position, replaced together (never only the counts: that would count the viewer twice). */
export function withFresh(point: PointWithUserPosition, fresh: LiveFresh | null): PointWithUserPosition {
  if (!fresh) return point;
  return { ...point, positionCounts: fresh.positionCounts, totalPositions: fresh.totalPositions, userPosition: fresh.userPosition };
}

/**
 * The owner row for a shown person. A position row names them from it; "no position" names them from `identity` (the call, or the message)
 * with "No position", unless `hideWhenNone`; a failed or pending read, or a person nobody can name, has no row.
 */
export function liveOwnerRow(live: LivePointSnapshot, identity: ChatAuthor | undefined, hideWhenNone = false): FeedPointCardOwner | undefined {
  const o = live.owner;
  if (!o) return undefined;
  if (o.status === 'row') {
    const r = o.row;
    return { id: r.userId, name: r.userName, avatarUrl: r.userAvatarUrl, avatarColor: r.userAvatarColor, hasPledged: r.userHasPledged, position: r.position, isAgent: false };
  }
  if (o.status === 'none' && identity && !hideWhenNone) {
    return { id: identity.id, name: identity.name, avatarUrl: identity.avatarUrl ?? undefined, avatarColor: identity.avatarColor ?? undefined, hasPledged: identity.hasPledged, position: null, isAgent: false };
  }
  return undefined;
}

/** Whether the element is on screen (true where the browser cannot tell). Pass the element itself (a callback ref's state), so an element
 * that mounts later is still observed. */
export function useOnScreen(el: Element | null): boolean {
  const [on, setOn] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => setOn(entries.some((e) => e.isIntersecting)));
    io.observe(el);
    return () => io.disconnect();
  }, [el]);
  return on;
}
