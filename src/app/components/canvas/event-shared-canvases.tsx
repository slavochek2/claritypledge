/**
 * @file event-shared-canvases.tsx
 * @description P1515: on an event page, the canvases their owners shared with this event — owner
 * name and canvas name, each a link to the canvas. Only people the event admits are told anything:
 * the server returns an empty list to everyone else (not registered, registered too late, removed,
 * signed out), and this renders nothing for an empty list, so there is no hint that a canvas exists.
 * A failed read renders nothing too: it is a convenience, never an error on the event page.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users } from 'lucide-react';
import { canvasService, type SharedCanvasRef } from '@/app/data/canvas-service';
import { canvasPath } from '@/lib/canvas-boxes';

export function EventSharedCanvases({ eventId, viewerId, enabled }: {
  eventId: string;
  /** who is looking: the list is the viewer's own answer, so a different person starts over (it can stay `enabled` across the switch) */
  viewerId: string | null | undefined;
  /** signed in and registered or hosting; anyone else is not asked */
  enabled: boolean;
}) {
  useLanguage();
  // What was read and for whom: an answer is shown only to the viewer and event it was read for, so another event's
  // list, or the previous person's, never shows while the right one loads (not even for one render).
  const key = `${viewerId ?? ''}|${eventId}`;
  const [read, setRead] = useState<{ key: string; list: SharedCanvasRef[] }>({ key, list: [] });
  // ...and only while the event still admits them (cancelling a registration hides it at once).
  const canvases = enabled && read.key === key ? read.list : [];

  useEffect(() => {
    // Disabled: forget the answer, so re-registering never flashes the old list before the new read.
    if (!enabled) { setRead({ key, list: [] }); return; }
    let live = true;
    canvasService.listSharedWithEvent(eventId)
      .then(list => { if (live) setRead({ key, list }); })
      .catch(() => { if (live) setRead({ key, list: [] }); });
    return () => { live = false; };
  }, [eventId, key, enabled]);

  if (canvases.length === 0) return null;
  return (
    <section aria-labelledby="event-shared-canvases-title" className="mb-6" data-testid="event-shared-canvases">
      <h2 id="event-shared-canvases-title" className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground">
        <Users aria-hidden className="h-4 w-4 text-blue-600" />
        <Trans>Canvases shared with this event</Trans>
      </h2>
      <ul className="flex flex-col gap-2">
        {canvases.map(c => (
          <li key={`${c.ownerId}:${c.name}`}>
            <Link
              to={canvasPath(c.ownerSlug ?? c.ownerId, c.name)}
              className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm hover:border-blue-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              data-testid="event-shared-canvas-link"
            >
              <span className="min-w-0 truncate">
                <span className="font-medium text-foreground">{c.ownerName}</span>
                <span className="text-muted-foreground"> · {c.title ?? c.name}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
