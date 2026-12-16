/**
 * @file use-confirmed-place.ts
 * @description P1855: does this person have a place at this event? The confirmation says "You're registered" only to someone who
 * does. A registration that has just succeeded is believed at once; anyone else is checked. A read that failed is 'failed', never
 * 'none': a bad connection must not tell a registered person they have no place.
 */
import { useEffect, useState } from 'react';
import { eventsService } from '@/app/data/events-service';
import { withDeadline } from '@/lib/with-deadline';
import { whenVisible } from '../when-visible';

/** A read with no answer by then counts as failed, so the page offers another try instead of loading for ever (P1848). */
export const PLACE_READ_DEADLINE_MS = 8000;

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
  // Believed for the person who registered only: another account signed in meanwhile (a second tab) is checked.
  const [registrant] = useState(viewerId);
  const believed = justRegistered && !!viewerId && viewerId === registrant;
  const key = eventId && viewerId && !believed ? `${eventId}:${viewerId}:${attempt}` : null;
  const [read, setRead] = useState<{ key: string; place: ConfirmedPlace } | null>(null);
  useEffect(() => {
    if (!key || !eventId || !viewerId) return;
    const gaveUp = new AbortController();
    // Metered rule 3: a hidden tab reads nothing; the read and its deadline start when the tab is seen.
    const cancelWait = whenVisible(() => {
      withDeadline(eventsService.getViewerRsvps([eventId], viewerId, { signal: gaveUp.signal }), PLACE_READ_DEADLINE_MS, 'the place read')
        .then((ids) => { if (!gaveUp.signal.aborted) setRead({ key, place: ids.includes(eventId) ? 'yes' : 'none' }); })
        .catch(() => { if (!gaveUp.signal.aborted) setRead({ key, place: 'failed' }); });
    });
    return () => { cancelWait(); gaveUp.abort(); };
  }, [key, eventId, viewerId]);
  if (believed) return 'yes';
  if (!viewerId) return viewerPending ? 'checking' : 'none';
  return read && read.key === key ? read.place : 'checking';
}
