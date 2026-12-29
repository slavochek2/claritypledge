/**
 * @file RoomWayOn.tsx
 * @description P1855: the confirmation's way on to the room, for someone who registered from it. Open: "Join the room" is the page's
 * main button. Not open yet: one line says when. Nobody is moved there by themselves. An external meeting has no opening time.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { EventWithHost } from '@/app/types';
import { safeEventReturnTo } from '../registration-landing';
import { formatDateShort, formatTime } from '../utils';
import { computeMeetingWindow } from './meeting-window';

export type RoomWay = { state: 'open' } | { state: 'early'; opensAt: Date };

/** A browser timer holds at most about 24.8 days; a longer wait is simply re-armed. */
const MAX_TIMER_MS = 2_147_483_000;

/** The way on, or null: the person did not come from this event's room, the room is over, or the event was cancelled. */
export function useRoomWayOn(event: EventWithHost | null, rawReturnTo: string | null): RoomWay | null {
  const [now, setNow] = useState(() => Date.now());
  const fromRoom = !!event && safeEventReturnTo(rawReturnTo, event.slug) === `/events/${event.slug}/room`;
  const win = fromRoom && event.meetingMode === 'online_cp' ? computeMeetingWindow(event, now) : null;
  // The page is open when the room opens (or ends): it follows by itself.
  const next = win?.state === 'too_early' ? win.openAtMs : win?.state === 'open' ? win.closeAtMs : null;
  useEffect(() => {
    if (next === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(Math.max(next - Date.now(), 0) + 50, MAX_TIMER_MS));
    return () => clearTimeout(timer);
  }, [next, now]);
  if (!fromRoom || event.status === 'cancelled') return null;
  if (event.meetingMode === 'online_external') return { state: 'open' };
  if (win?.state === 'open') return { state: 'open' };
  if (win?.state === 'too_early') return { state: 'early', opensAt: new Date(win.openAtMs) };
  return null;
}

export function RoomWayOn({ event, way, className }: { event: EventWithHost; way: RoomWay; className?: string }) {
  useLanguage();
  if (way.state === 'early') {
    const today = way.opensAt.toDateString() === new Date().toDateString();
    const time = formatTime(way.opensAt);
    const date = formatDateShort(way.opensAt);
    return (
      <p className={cn('text-center text-sm text-muted-foreground [text-wrap:balance]', className)} data-testid="room-opens-line">
        {today ? <Trans>The room opens at {time}, 45 minutes before the start.</Trans> : <Trans>The room opens on {date} at {time}, 45 minutes before the start.</Trans>}
      </p>
    );
  }
  return (
    <div className={cn('mx-auto w-full max-w-sm', className)}>
      <Button asChild className="min-h-14 w-full rounded-full text-base font-bold" data-testid="join-room">
        <Link to={`/events/${event.slug}/room`}><Trans>Join the room</Trans></Link>
      </Button>
    </div>
  );
}
