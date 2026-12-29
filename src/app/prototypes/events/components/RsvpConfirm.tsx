import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'react';
import { useParams, Link, Navigate, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { useReturnToParent } from '@/app/hooks/use-go-back';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { CheckCircle2, Calendar, MapPin, Video, ArrowRight } from 'lucide-react';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { Button } from '@/components/ui/button';
import { eventsService } from '@/app/data/events-service';
import type { EventWithHost } from '@/app/types';
import { formatDate, formatTime, getEventRoomUrl } from '../utils';
import { classifyLocation, getLocationDisplayLabel, safeLinkHref, type LocationClassification } from '../location-utils';
import { AddToCalendarMenu } from './AddToCalendarMenu';
import { safeRedirectOrNull } from '@/auth/redirect-allowlist';
import { useAuth } from '@/auth';
import { PrepConfirm } from '../prep/PrepConfirm';
import { EventShareRow } from './EventShareRow';
import { isHikeLayout, parseHikeDetails } from '../hike/hike-utils';
import { offersPreparation, recipeForEvent } from '../series-recipes';
import { PLACE_READ_DEADLINE_MS, useConfirmedPlace } from './use-confirmed-place';
import { withDeadline } from '@/lib/with-deadline';
import { whenVisible } from '../when-visible';
import { RoomWayOn, useRoomWayOn } from './RoomWayOn';

const AUTO_REDIRECT_DELAY_MS = 10000; // 10 seconds
function RsvpConfirmLocation({
  event,
  locationInfo,
  locationIsUrl,
  hikeMeetName,
}: {
  event: EventWithHost;
  locationInfo: LocationClassification;
  locationIsUrl: boolean;
  hikeMeetName?: string;
}) {
  useLanguage();
  const isVirtual = event.meetingMode === 'online_cp' || event.meetingMode === 'online_external' || locationInfo.type === 'virtual';
  return (
    <div className="flex items-start gap-3">
      {isVirtual
        ? <Video className="w-4 h-4 mt-0.5 flex-shrink-0 text-muted-foreground" />
        : <MapPin className="w-4 h-4 mt-0.5 flex-shrink-0 text-muted-foreground" />
      }
      {event.meetingMode === 'online_cp' ? (
        <Link to={`/events/${event.slug}/room`} className="hover:underline truncate min-w-0">
          {typeof getEventRoomUrl === 'function' ? getEventRoomUrl(event.slug, undefined, event.id) : `/events/${event.slug}/room`}
        </Link>
      ) : (
        <a
          href={safeLinkHref(locationInfo.href)}
          target="_blank"
          rel="noopener noreferrer"
          className={`hover:underline${locationIsUrl ? ' truncate min-w-0' : ''}`}
        >
          {/* P1403: same label as the event page for a hike. */}
          {hikeMeetName ? t`Meet at ${hikeMeetName}` : getLocationDisplayLabel(locationInfo, event.location)}
        </a>
      )}
    </div>
  );
}


export function RsvpConfirm() {
  useLanguage();
  const { slug } = useParams<{ slug: string }>();
  // The event page opens this screen and marks the route state. Only then is the entry below the event, so
  // going back to it (after the 10 seconds, or from the link below) POPS and the event's own Back does not land
  // here again. After an auth callback the entry below can be a sign-up screen or another site: popping would
  // leave the app, so without the mark this REPLACES with the event.
  const location = useLocation();
  const openedByEvent = (location.state as { fromEvent?: boolean } | null)?.fromEvent === true;
  const backToEvent = useReturnToParent(`/events/${slug}`, openedByEvent);
  const [event, setEvent] = useState<EventWithHost | null>(null);
  const [loading, setLoading] = useState(true);
  // Round 10b (Codex): a read that FAILED is not "this event does not exist" — it gets its own state with a retry.
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [placeAttempt, setPlaceAttempt] = useState(0); // P1855: trying the place again does not read the event again
  const { user, session, isLoading: authLoading, sessionChecked } = useAuth();
  const viewerId = session?.user?.id ?? user?.id ?? null;
  // P1855: believed only on the way in. Back, Forward and a reload keep the entry's state, and the place may be gone by then.
  const arrivedBy = useNavigationType();
  const justRegistered = arrivedBy !== 'POP' && (location.state as { registered?: boolean } | null)?.registered === true;
  const place = useConfirmedPlace({ eventId: event?.id, viewerId, viewerPending: authLoading || !sessionChecked, justRegistered, attempt: placeAttempt });
  const [searchParams] = useSearchParams();
  const roomWay = useRoomWayOn(event, safeRedirectOrNull(searchParams.get('returnTo')));
  const hasRoomWay = roomWay !== null;

  // Fetch event data
  useEffect(() => {
    // Round 10b: a new slug starts from nothing, and an answer for an old slug is ignored.
    let cancelled = false;
    setLoading(true);
    setEvent(null);
    setLoadFailed(false);
    async function fetchEvent() {
      if (!slug) {
        setLoading(false);
        return;
      }
      let eventData: EventWithHost | null = null;
      try {
        // Round 10 (speed): this screen shows no guest list, so the event's second read (its attendees) is skipped.
        // P1855: with no answer by the deadline it counts as failed and offers another try, so a fresh registration never ends on a loader.
        eventData = await withDeadline(eventsService.getEventBySlug(slug, { attendees: false, throwOnError: true }), PLACE_READ_DEADLINE_MS, 'the event read');
        if (cancelled) return;
        setEvent(eventData);
      } catch (error) {
        console.error('[RsvpConfirm] Failed to fetch event:', error);
        if (!cancelled) setLoadFailed(true);
      } finally {
        // Round 10b: the page always leaves its loader, whatever the read did.
        if (!cancelled) setLoading(false);
      }
    }
    // P1855: a tab opened in the background reads, and starts its deadline, when it is seen.
    const cancelWait = whenVisible(() => { void fetchEvent(); });
    return () => { cancelled = true; cancelWait(); };
  }, [slug, attempt]);

  // Auto-redirect to event page after confirmation (only if event exists)
  useEffect(() => {
    if (!event || event.status === 'cancelled' || place !== 'yes') return; // nothing is confirmed on screen yet
    if (hasRoomWay) return; // P1855: the way to the room is here; nobody is moved off it
    // P1336: with preparation on, this screen asks for it — never pulled away from under the question.
    if (offersPreparation(event)) return;

    const timer = setTimeout(() => {
      backToEvent();
    }, AUTO_REDIRECT_DELAY_MS);

    return () => clearTimeout(timer);
  }, [backToEvent, event, place, hasRoomWay]);

  // Loading state
  // Cancelling an event keeps its registrations, so the place alone does not say it: the event page says it was cancelled.
  if (event?.status === 'cancelled') return <Navigate to={`/events/${slug}`} replace />;

  if (loading || (event && place === 'checking')) {
    return <ClarityPageLoader />;
  }

  // Round 10b: the read failed (network, server) — say so and offer the retry, never "not found". Same shape as the
  // room's own failed-read message (EventRoomMeet "We could not load the learning." + Try again).
  if (loadFailed || (event && place === 'failed')) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 text-center" data-testid="rsvp-confirm-error">
        {/* P1855: the registration went through, whatever the details do: that is said first here too. */}
        {justRegistered && viewerId && <h1 className="mb-2 text-2xl font-bold text-foreground"><Trans>You&apos;re registered</Trans></h1>}
        <p className="text-base text-muted-foreground"><Trans>We could not load this page.</Trans></p>
        <Button variant="outline" className="mt-4 min-h-11" onClick={() => (event ? setPlaceAttempt : setAttempt)((n) => n + 1)} data-testid="rsvp-confirm-retry"><Trans>Try again</Trans></Button>
      </div>
    );
  }

  if (!event) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-2xl font-bold mb-2"><Trans>Event Not Found</Trans></h1>
          <p className="text-muted-foreground mb-4"><Trans>This event doesn't exist or has been removed.</Trans></p>
          <Link to="/events">
            <Button variant="outline"><Trans>Back to Events</Trans></Button>
          </Link>
        </div>
      </div>
    );
  }

  // P1855: "You're registered" is only for someone who is. Anyone else gets the event, where they can register.
  if (place === 'none') return <Navigate to={`/events/${slug}`} replace />;

  // P1336: preparation on → screen 0 of the preparation (the registered box + the prep block).
  // P1542: a series whose preparation is optional (hikes) gets the same screen, in its own words.
  if (offersPreparation(event)) {
    return (
      <>
        {/* This screen hides the phone bottom bar: it keeps a Back (the shell top bar). */}
        {/* Round 5c (J): a hike's thank-you names where Back goes (it does go to the event). */}
        {recipeForEvent(event).prepare.offer
          ? <FocusHeader onBack={backToEvent} label={t`Back to the event`} aria-label={t`Back to the event`} />
          : <FocusHeader onBack={backToEvent} />}
        <PrepConfirm event={event} roomWay={roomWay} />
      </>
    );
  }

  const eventDate = new Date(event.datetime);
  const endDate = new Date(eventDate.getTime() + event.durationMinutes * 60 * 1000);

  const locationInfo = classifyLocation(event.location);
  const locationIsUrl = locationInfo.type === 'maps'
    || locationInfo.type === 'virtual'
    || event.location.startsWith('http');

  // Event data for calendar download
  const calendarEventData = {
    id: event.id,
    eventId: event.id,
    title: event.title,
    description: event.description,
    location: event.location,
    slug: event.slug,
    meetingMode: event.meetingMode,
    startDate: eventDate,
    endDate: endDate,
  };

  const hikeMeetName = isHikeLayout(event) ? parseHikeDetails(event.hikeDetails)?.meetName : undefined;

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="max-w-md w-full">
        {/* This screen hides the phone bottom bar: it keeps a Back (the shell top bar). */}
        <FocusHeader onBack={backToEvent} />
        {/* Success Card */}
        <div className="bg-card rounded-xl border border-border shadow-lg p-8 text-center">
          {/* Success Icon */}
          <div className="w-16 h-16 mx-auto mb-6 rounded-full bg-green-100 flex items-center justify-center">
            <CheckCircle2 className="w-8 h-8 text-green-600" />
          </div>

          {/* Title */}
          <h1 className="text-2xl font-bold mb-2"><Trans>You&apos;re registered</Trans></h1>
          <p className="text-muted-foreground mb-6">
            <Trans>We've added you to the guest list. See you there!</Trans>
          </p>

          {/* Event Summary */}
          <div className="bg-muted/50 rounded-lg p-4 mb-6 text-left">
            <h2 className="font-semibold mb-3">{event.title}</h2>

            <div className="space-y-2 text-sm">
              <div className="flex items-start gap-3">
                <Calendar className="w-4 h-4 mt-0.5 text-muted-foreground" />
                <div>
                  <p>{formatDate(eventDate)}</p>
                  <p className="text-muted-foreground">
                    {formatTime(eventDate)} - {formatTime(endDate)}
                  </p>
                </div>
              </div>

              <RsvpConfirmLocation
                event={event}
                locationInfo={locationInfo}
                locationIsUrl={locationIsUrl}
                hikeMeetName={hikeMeetName}
              />
            </div>
          </div>

          {/* Actions */}
          <div className="space-y-3">
            {/* P1855 (founder, 2026-12-16): the group chat is on the event page, where this screen leads. */}
            <AddToCalendarMenu event={calendarEventData} />

            {roomWay && <RoomWayOn event={event} way={roomWay} className="py-3" />}

            {/* P1403 (founder 2026-10-04): the same share row as the prep confirmation, so every
                event can be passed on right after registering, not only prepared ones. */}
            {roomWay?.state !== 'open' && (
              <EventShareRow
                title={event.title}
                url={`${window.location.origin}/events/${event.slug}`}
                label={t`Bring a friend:`}
                testId="rsvp-confirm-share"
                className="pt-1"
              />
            )}

            <Link
              to={`/events/${slug}`}
              className="block"
              // Keeps its href (open in a new tab, copy link); a plain click goes back the way it came.
              onClick={(e) => {
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                backToEvent();
              }}
            >
              <Button variant="ghost" className="w-full gap-2">
                <Trans>View Event Details</Trans>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>
          </div>

          {/* Auto-redirect notice */}
          {!roomWay && (
            <p className="text-xs text-muted-foreground mt-6">
              <Trans>Redirecting to event page in a few seconds...</Trans>
            </p>
          )}
        </div>

        {/* Back to events link */}
        <div className="text-center mt-6">
          <Link
            to="/events"
            className="text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <Trans>Browse more events</Trans>
          </Link>
        </div>
      </div>
    </div>
  );
}
