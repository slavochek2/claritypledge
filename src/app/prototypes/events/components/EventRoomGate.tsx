/**
 * @file EventRoomGate.tsx
 * @description P1114 rev2 — `/events/:slug/room`. Gate only; renders no room content
 * of its own (spec Solution, Route table). Registered + signed in → redirect to
 * `…/ready`. Otherwise the register-or-sign-in screen.
 *
 * `EventRoomGateScreen` is exported from here (not from a shared helper file) on
 * purpose: src/tests/p1114-room-composition.test.tsx reads THIS file's own source
 * for the four approved strings verbatim — EventRoomReady.tsx and EventRoomMeet.tsx
 * import it from here rather than duplicating the copy.
 */
import { useLanguage } from '@/i18n/use-language';
import { follow } from '@/i18n/copy';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { cn } from '@/lib/utils';
import type { EventWithHost } from '@/app/types';
import { PRIMARY_BUTTON_CLASS, ANSWER_BUTTON_CLASS } from '@/app/components/agreements/meeting-principle-view';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useEventRoomAccess, useEventRoomSelf, type EventRoomAccess } from './EventRoomAccess';
import { PrepRoomGate, useRoomPrepGate } from '../prep/PrepRoom';
import { ArrivalQuestion, useArrivalGate } from '../arrival/ArrivalGate';
import { NeedsConnection } from '@/app/components/offline/needs-connection';
import { recipeForEvent } from '../series-recipes';
import { readySkipped } from './ready-skip-memory';
import { safeLinkHref } from '../location-utils';
import { EventMeetingRoom, isOnlineEvent } from './EventMeetingRoom';

let GATE_HEADING = follow(() => t`This is for people coming to the event`, (words) => { GATE_HEADING = words; });
let GATE_BODY =
  follow(() => t`Register for the event to see the Clarity Meeting Principle and who has opted in.`, (words) => { GATE_BODY = words; });

/** The register-or-sign-in wall. Deliberately shows nothing else about the room —
 * an acceptance criterion, not a styling choice: no roster, no readiness, no
 * decision content, no count.
 *
 * `isLoggedIn` drops the Sign in control for a caller who already has a session —
 * offering to sign in to someone already signed in is a dead, confusing control,
 * not a harmless extra. This screen is only ever rendered as the whole page — the
 * three standalone `/room`, `/ready`, `/meet` routes — so the centering height is
 * unconditional. (EventDetail's "cmp" tab used to embed EventRoomMeet's gate
 * fallback inline and needed a `fullHeight` escape hatch for that; the tab now
 * navigates to the standalone `/meet` route instead, so the escape hatch is gone.) */
export function EventRoomGateScreen({
  slug,
  isLoggedIn,
  returnTo,
}: {
  slug: string | undefined;
  isLoggedIn: boolean;
  returnTo?: string;
}) {
  useLanguage();
  const registerTo = returnTo
    ? `/events/${slug}?returnTo=${encodeURIComponent(returnTo)}`
    : `/events/${slug}`;
  return (
    <div
      data-testid="room-gate"
      className={cn(
        'mx-auto flex max-w-sm flex-col items-center justify-center gap-6 px-4 py-10 text-center',
        'min-h-[calc(100vh-4rem)] lg:min-h-[calc(100vh-5rem)]',
      )}
    >
      <h1 className="text-xl font-semibold leading-snug text-foreground sm:text-2xl">
        {GATE_HEADING}
      </h1>
      <p className="text-muted-foreground">{GATE_BODY}</p>
      <div className="flex w-full flex-col gap-3">
        <Button asChild size="lg" className={PRIMARY_BUTTON_CLASS} data-testid="room-gate-register">
          <Link to={registerTo}><Trans>Register for this event</Trans></Link>
        </Button>
        {!isLoggedIn && (
          <Button asChild size="lg" className={ANSWER_BUTTON_CLASS} data-testid="room-gate-signin">
            <Link to={`/login?redirect=/events/${slug}/room`}><Trans>Sign in</Trans></Link>
          </Button>
        )}
      </div>
    </div>
  );
}

function ExternalMeetingCard({ event }: { event: EventWithHost }) {
  const raw = event.location.trim();
  const href = safeLinkHref(raw);
  return (
    <div
      data-testid="external-meeting-card"
      className={cn(
        'mx-auto flex max-w-md flex-col items-center justify-center gap-5 px-4 py-10 text-center',
        'min-h-[calc(100vh-4rem)] lg:min-h-[calc(100vh-5rem)]',
      )}
    >
      <h1 className="text-xl font-semibold leading-snug text-foreground sm:text-2xl">{event.title}</h1>
      <p className="text-sm text-muted-foreground"><Trans>This event takes place on an external link.</Trans></p>
      {href ? (
        <Button asChild size="lg" className={PRIMARY_BUTTON_CLASS} data-testid="external-meeting-link">
          <a href={href} target="_blank" rel="noopener noreferrer">{raw}</a>
        </Button>
      ) : (
        <p data-testid="external-meeting-text" className="rounded-lg border bg-muted/50 px-4 py-3 text-base text-foreground">
          {raw}
        </p>
      )}
      <Link to={`/events/${event.slug}`} className="text-sm text-muted-foreground underline underline-offset-4">
        <Trans>Back to event</Trans>
      </Link>
    </div>
  );
}

/** Shared entry fallback for /ready and /meet: loaders, offline wall, online-event redirect, and register wall. */
export function roomEntryFallback(
  access: EventRoomAccess,
  isOnline: boolean,
  selfLoading: boolean,
  offlineWithoutSelf = false,
  GateScreen: typeof EventRoomGateScreen = EventRoomGateScreen,
) {
  if (access.loading || (access.granted && !isOnline && selfLoading)) return <ClarityPageLoader />;
  if (access.offline) return <NeedsConnection />;
  if (isOnline) return <Navigate to={`/events/${access.slug}/room`} replace />;
  if (offlineWithoutSelf) return <NeedsConnection />;
  if (!access.granted) return <GateScreen slug={access.slug} isLoggedIn={access.isLoggedIn} />;
  return null;
}

function renderOnlineEventView(event: EventWithHost | null) {
  if (!event) return null;
  if (event.meetingMode === 'online_cp') return <EventMeetingRoom event={event} />;
  if (event.meetingMode === 'online_external') return <ExternalMeetingCard event={event} />;
  return null;
}

function roomDestination(event: EventWithHost | null, self: { profileId?: string; readinessValue?: number | null } | null, alreadyTranscribed: boolean): 'meet' | 'ready' {
  const returning = self?.readinessValue != null || readySkipped(self?.profileId, event?.id);
  const recipe = recipeForEvent(event);
  const mastermindHost = isMastermindHost(event, self?.profileId);
  return alreadyTranscribed || returning || mastermindHost || !recipe.room.readiness ? 'meet' : 'ready';
}

/** P1718 R9: the mastermind's host never answers Ready (the dots exclude only the caller, and the host is not an attendee in
 * any count, P1529). Read by the gate and by /ready itself, so a direct /ready URL cannot let the host answer either. */
export function isMastermindHost(event: EventWithHost | null | undefined, profileId: string | null | undefined): boolean {
  return !!event && !!profileId && !!recipeForEvent(event).mastermind && event.hostId === profileId;
}

export function EventRoomGate() {
  useLanguage();
  const { slug, event, loading, granted, isLoggedIn, offline } = useEventRoomAccess();
  // P1542 round 5: the route state (the step the learning returns to) passes through to the room.
  const location = useLocation();
  const isOnline = isOnlineEvent(event);
  const inPersonGranted = granted && !isOnline;
  // P1336: a registrant whose preparation is not complete is offered it before the room. The
  // gate is decided BEFORE useEventRoomSelf runs, because that hook joins the room (a public
  // roster row) — someone who chooses "Prepare now" must not be on the roster yet.
  const { gate: prepGate } = useRoomPrepGate(event, inPersonGranted);
  // P1380: "Have you arrived?" comes first — I'm here, then the preparation gate, then the room.
  // Decided before useEventRoomSelf for the same reason as the prep gate: answering Not yet
  // must not put the person on the room roster.
  const { gate: arrivalGate, answered: arrivalAnswered } = useArrivalGate(event, inPersonGranted);
  const [joinedWithoutPrep, setJoinedWithoutPrep] = useState(false);
  const enterRoom = inPersonGranted && arrivalGate === false && (prepGate === false || joinedWithoutPrep);
  const { self, loading: selfLoading } = useEventRoomSelf(event, enterRoom);
  const { isCapturingForEvent } = useRoomCapture();

  // P1586: a pending read is the page loader, never a blank frame. The next step is a redirect or a screen.
  if (loading) return <ClarityPageLoader />;
  // P1369 Scope v2: never visited here and no network — not the register wall.
  if (offline) return <NeedsConnection />;
  if (!granted) {
    return <EventRoomGateScreen slug={slug} isLoggedIn={isLoggedIn} returnTo={isOnline ? `/events/${slug}/room` : undefined} />;
  }
  const onlineView = renderOnlineEventView(event);
  if (onlineView) return onlineView;
  if (arrivalGate === null) return <ClarityPageLoader />;
  if (arrivalGate && event) return <ArrivalQuestion event={event} onHere={arrivalAnswered} />;
  if (prepGate === null) return <ClarityPageLoader />;
  if (prepGate && !joinedWithoutPrep && event) {
    return <PrepRoomGate event={event} onJoin={() => setJoinedWithoutPrep(true)} />;
  }
  if (selfLoading) return <ClarityPageLoader />;

  const alreadyTranscribed = !!event && isCapturingForEvent(event.id);
  const destination = roomDestination(event, self, alreadyTranscribed);
  // P1586: the loader beside the redirect keeps the mark on screen through the hop (no blank frame).
  return (
    <>
      <Navigate to={`/events/${slug}/${destination}`} replace state={location.state} />
      <ClarityPageLoader />
    </>
  );
}
