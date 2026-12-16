/**
 * @file use-confirmed-place.ts
 * @description P1855: does this person have a place at this event? The confirmation says "You're registered" only to someone who
 * does. A registration that has just succeeded is believed at once; anyone else is checked. A read that failed is 'failed', never
 * 'none': a bad connection must not tell a registered person they have no place.
 */
import { useEffect, useState } from 'react';
import { eventsService } from '@/app/data/events-service';

export type ConfirmedPlace = 'checking' | 'yes' | 'none' | 'failed';

export function useConfirmedPlace({ eventId, viewerId, viewerPending, justRegistered, attempt }: {
  eventId: string | undefined;
  viewerId: string | null;
  /** The session is still being restored, so who this is is not known yet. */
  viewerPending: boolean;
  justRegistered: boolean;
  /** Changes when the person asks to try again. */
  attempt: number;
}): ConfirmedPlace {
  const key = eventId && viewerId && !justRegistered ? `${eventId}:${viewerId}:${attempt}` : null;
  const [read, setRead] = useState<{ key: string; place: ConfirmedPlace } | null>(null);
  useEffect(() => {
    if (!key || !eventId || !viewerId) return;
    let current = true;
    eventsService.getViewerRsvps([eventId], viewerId)
      .then((ids) => { if (current) setRead({ key, place: ids.includes(eventId) ? 'yes' : 'none' }); })
      .catch(() => { if (current) setRead({ key, place: 'failed' }); });
    return () => { current = false; };
  }, [key, eventId, viewerId]);
  if (justRegistered) return 'yes';
  if (!viewerId) return viewerPending ? 'checking' : 'none';
  return read && read.key === key ? read.place : 'checking';
}
