import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from 'react';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { MissingNoIndex } from '@/app/components/missing-no-index';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { renderEventDescription } from '@/lib/markdown';
import { shouldShowRsvpRepeat, type RsvpTrigger } from '../rsvp-repeat';
import { profilePath } from '@/lib/utils';
import { toast } from 'sonner';
import { isSessionMismatch } from '@/lib/session-guard';
import { useSignInAgain } from '@/app/hooks/useSignInAgain';
import {
  CheckCircle2,
  CalendarPlus,
  X,
  ChevronDown,
  Download,
  Pencil,
  Ban,
  Copy,
  Ear,
  RefreshCw,
  UserMinus,
} from 'lucide-react';
import { EventLocationRow, eventLocationState, ONLINE_COPY } from './EventLocationRow';
import { JUST_REGISTERED, registrationLanding } from '../registration-landing';
import { safeRedirectOrNull } from '@/auth/redirect-allowlist';
import { MobileTooltip } from '@/app/components/shared/mobile-tooltip';
import { EventPageGroupChat } from './EventPageGroupChat';
import { RideOffer } from '../rides/RideOffer';
import { ridesOn } from '../rides/ride-offer';
import { HiddenEventMark } from './HiddenEventMark';
import { SEO } from '@/app/components/seo';
import { OrgFooterNote } from './OrgFooterNote';
import { ImageLightbox } from '@/app/components/shared/image-lightbox';
import { EventShareRow } from './EventShareRow';
import { Button } from '@/components/ui/button';
import { eventsService } from '@/app/data/events-service';
import { canvasService } from '@/app/data/canvas-service';
import { getMyEventRemoval, joinWaitingList, sendOwedPromotionEmails } from '@/app/data/event-waitlist';
import { saveWaitlistIntent } from '@/app/data/waitlist-intent';
import { isSeated } from '@/app/data/rsvp-result';
import { useEventFullState } from './use-event-full-state'; // P1927
import { REMOVE_ATTENDEE_COPY } from '../remove-attendee-copy';
import { EVENT_GRACE_HOURS } from '@/app/data/events-service-real';
import { useAuth } from '@/auth';
import { arrivalLeadMinutes, calendarWindow } from '../event-doors';
import { useMyRegistrationArrival } from '../use-my-arrival';
import { useNavAuthState } from '@/hooks/use-nav-auth-state';
import { extractBannerKeywords } from '../banner-utils';
import { formatTime, downloadICSFile, getGoogleCalendarUrl, getOutlookUrl, getOffice365Url } from '../utils';
import { getEventTimeDisplay } from '../event-time-display';
import type { EventWithHost, PersonRef, SeriesContent } from '@/app/types';
import { isHikeLayout, parseHikeDetails, splitAfterRouteSection, splitAfterFirstSection } from '../hike/hike-utils';
import { HikeOrganizerLine, HikeStatsStrip, PastHikePhotos, SeriesReviews, HikeRouteMap } from '../hike/HikeSections';
import { ConfirmDialog } from '@/app/components/shared/confirm-dialog';
import { PrepRoomBanner } from '../prep/PrepRoom';
import { recipeForEvent } from '../series-recipes';
import { RsvpButton } from './RsvpButton';
import { EventWaitlistList } from './EventWaitlistList';
import { RegistrationQuestions } from './RegistrationQuestions';
import { HikeRegistrationQuestions } from './HikeRegistrationQuestions';
import { hikeStatedMinutes } from './use-hike-minutes';
import { useEventRoomCounts } from './use-event-room-counts';
import { useHikeAnswersForHost } from './use-hike-answers-for-host';
import { hikeHostLine, hikeRolesLine } from './hike-host-line';
import { hikeAsksOf } from '@/app/data/hike-answer-model';
import { eventAsksBeforeSeatSync, hikeAsksBeforeSeat, meetingAsksBeforeSeat } from '../form-first';
import { MeetingRegistrationQuestions } from './MeetingRegistrationQuestions'; // P1819
import { useMeetingRegistration } from './use-meeting-registration'; // P1819
import { meetingHostLine, useMeetingAnswersForHost } from './use-meeting-answers-for-host'; // P1819
import { EventDemoFilm } from './EventDemoFilm'; // P1819
import { MeetingKindsBlock, splitAfterWhyList } from './MeetingKindsBlock'; // P1819
import { PlainPlacesLeftLine } from './PlainPlacesLeftLine'; // P1819
import { safeLinkHref } from '../location-utils';
import { joinOutcome, refusalMessage, useRegistrationStep } from './use-registration-step';
import { REMOVED_NOTICE } from './registration-copy';
import { useRegistrationReturn } from './use-registration-return';
import { showsTopicVote } from '../topic-vote';
import { TopicsPage } from '@/app/pages/topics-page';
import { PrepMarks, groupByOptIn, micLine, useHostOptIns, useHostPrepMarks } from '../prep/PrepMarks';
import { PersonRow } from '@/app/components/shared/PersonRow';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { earTooltip } from '@/components/ui/ear-tooltip';
import { BannerDisplay, BannerControls, useBanner } from '@/app/components/shared/banner';
import { analytics } from '@/lib/mixpanel';
import { eventTypeOf, trackRsvpCompleted } from '../rsvp-analytics';
import { readThrough } from '@/lib/offline-read-cache';
import { useOfflinePageReport } from '@/app/contexts/offline-status-context';
import { useReconnectKey } from '@/app/hooks/use-reconnect-key';
import { NeedsConnection } from '@/app/components/offline/needs-connection';
import {
  useOnlineWriteGuard,
  writeFailureMessage,
  isNetworkWriteFailure,
  NEEDS_INTERNET_MESSAGE,
} from '@/app/hooks/use-online-write-guard';
import { networkMark } from '@/lib/network-outcome';
import { BridgeGapGraphic } from './BridgeGapGraphic';

/** P1272: how long before an event starts the room row switches from naming the
 * destination ("Event Room") to inviting entry ("Join now"). Founder call,
 * 2026-09-08. Label only — it never gates access to the room. */
const ROOM_JOIN_WINDOW_MS = 60 * 60 * 1000;

/** P1700: shown in place of the Register / waiting-list action to a person the host removed. */

/** "Participants (3/20)", or without the limit when the event has none. */
function ParticipantsHeading({ count, max }: { count: number; max: number | null | undefined }) {
  useLanguage();
  return max ? <Trans>Participants ({count}/{max})</Trans> : <Trans>Participants ({count})</Trans>;
}

export function EventDetail() {
  useLanguage();
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Real auth state
  const { user, session, isLoading: authLoading } = useAuth();
  const signInAgain = useSignInAgain();
  const isLoggedIn = !!session;
  // P1819 (founder report): the session is known before the profile is read, and on TEST that read takes seconds. In the
  // gap the page must not decide who the viewer is: no seat button (a host was shown a visitor's), and no click that treats
  // a signed-in person as signed out (it sent them to sign-up, which bounced them back: "Register does nothing").
  const profilePending = isLoggedIn && !user && authLoading;
  // P844: BottomNav renders only when showUserMenu (verified user, profile loaded).
  // We key the sticky-bar bottom offset on this, NOT isLoggedIn — otherwise during the
  // session-exists-but-profile-loading window the bar floats 64px above an absent BottomNav.
  const { showUserMenu } = useNavAuthState();

  // Async event loading
  const [event, setEvent] = useState<EventWithHost | null>(null);
  const [loading, setLoading] = useState(true);
  const [isRsvpd, setIsRsvpd] = useState(false);
  // P1194: fetched separately from the event — the service returns null for anyone
  // who is not the host or registered, so this state never holds a value we hide.
  const [groupChatUrl, setGroupChatUrl] = useState<string | null>(null);
  // P1264: the org's standing footer note. Public, so unlike the group chat link
  // it is fetched regardless of RSVP state.
  const [orgFooterNote, setOrgFooterNote] = useState<string | null>(null);
  // P1403: series-level reviews + photos — public, fetched only for the hike layout.
  const [seriesContent, setSeriesContent] = useState<SeriesContent | null>(null);
  // P1403: the organising community, for the hike page's "Organized by" line.
  // Founder 2026-10-04: any photo on an event page opens big — gallery, route map, and images
  // embedded in the description (e.g. a Clarity Night poster), on every event, not only hikes.
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const openImage = useCallback((src: string, alt: string) => setLightbox({ src, alt }), []);
  const onDescriptionClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t instanceof HTMLImageElement && t.closest('[data-description-html]') && !t.closest('a, button')) {
      setLightbox({ src: t.currentSrc || t.src, alt: t.alt });
    }
  }, []);
  const onDescriptionKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if ((e.key === 'Enter' || e.key === ' ') && t instanceof HTMLImageElement && t.closest('[data-description-html]')) {
      e.preventDefault();
      setLightbox({ src: t.currentSrc || t.src, alt: t.alt });
    }
  }, []);
  const [organizer, setOrganizer] = useState<{ name: string; slug: string } | null>(null);
  // P1414: the embedded vote reports whether it rendered (absent while loading, on error, empty) —
  // the desktop Register repeat follows it, so it never shows after an absent section.
  const [voteVisible, setVoteVisible] = useState(false);

  // Which slug the currently-held `event` was loaded for. A ref, not state:
  // reading it must not itself trigger a render, and it is only ever compared.
  const loadedSlugRef = useRef<string | undefined>(undefined);

  // P1369: the offline copy on screen (storedAt, null = live), or `offlineMiss` when the event
  // was never read on this device and the network is unreachable.
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const [offlineMiss, setOfflineMiss] = useState(false);
  const [slow, setSlow] = useState(false);
  useOfflinePageReport(cachedAt === null ? null : { kind: 'cached', storedAt: cachedAt, slow });
  const canWrite = useOnlineWriteGuard(cachedAt !== null);
  const reconnectKey = useReconnectKey(cachedAt !== null || offlineMiss);

  // Fetch event and RSVP status
  useEffect(() => {
    // P1264 follow-up: a slug change means `event` still holds the PREVIOUS event,
    // and `loading` is already false from that load — so without this the whole old
    // page (title, description, banner, RSVP state) renders under the new URL until
    // the new fetch resolves, and indefinitely if it rejects. Same shape as the two
    // block-level effects below; this one is the page itself, and it was missed when
    // those were fixed because the grep used to look for other instances searched for
    // `.then(...set` and this effect awaits inside an async function.
    //
    // Guarded on a slug CHANGE rather than on every run: the deps also include auth
    // state, and a login landing must not blank a page the viewer is already reading.
    if (loadedSlugRef.current !== undefined && loadedSlugRef.current !== slug) {
      setEvent(null);
      setIsRsvpd(false);
      setLoading(true);
    }
    loadedSlugRef.current = slug;

    let cancelled = false;
    async function fetchEvent() {
      if (!slug) {
        setLoading(false);
        return;
      }
      try {
        // P1369: network first; the offline read cache answers only when the network did not.
        // The bundle carries the viewer's RSVP state: stored only when fetched as the cache owner.
        const viewerId = isLoggedIn && user ? user.id : null;
        const read = await readThrough('event', slug, async () => {
          const eventData = await eventsService.getEventBySlug(slug);
          if (!eventData) return null;
          let rsvpd = false;
          if (viewerId) {
            try {
              rsvpd = await eventsService.isUserRsvpd(eventData.id, viewerId);
            } catch (rsvpError) {
              // RSVP check failed — degrade to not-RSVPed (gate shows) but don't discard the event.
              console.error('[EventDetail] Failed to check RSVP status:', rsvpError);
            }
          }
          return { eventData, rsvpd };
        }, {
          viewerId,
          // P1337: a slow network's late answer replaces the saved copy.
          onLate: late => {
            if (cancelled) return;
            setCachedAt(null);
            setSlow(false);
            setOfflineMiss(false);
            setEvent(late?.eventData ?? null);
            setIsRsvpd(late?.rsvpd ?? false);
          },
        });
        if (cancelled) return;
        setOfflineMiss(read.source === 'offline');
        setCachedAt(read.source === 'cache' ? read.storedAt : null);
        setSlow(read.source === 'cache' && !!read.slow);
        const eventData = read.source === 'offline' ? null : (read.data?.eventData ?? null);
        const rsvpd = read.source === 'offline' ? false : (read.data?.rsvpd ?? false);
        // Batch both updates: avoids a flash where RSVPed users on online events
        // see the gated prompt between setEvent and setIsRsvpd resolving (P941).
        setEvent(eventData);
        setIsRsvpd(rsvpd);
      } catch (error) {
        console.error('[EventDetail] Failed to fetch event:', error);
      }
      if (!cancelled) setLoading(false);
    }
    fetchEvent();
    return () => { cancelled = true; };
  }, [slug, isLoggedIn, user?.id, reconnectKey]);

  // P1194: group chat link. Separate effect (not folded into fetchEvent) so it
  // re-runs when RSVP state changes — a visitor who registers and comes back
  // from the confirm page must see the link without a hard reload.
  const eventId = event?.id;
  const eventOrgId = event?.orgId;
  const isHostOfEvent = isLoggedIn && !!user && !!event && event.hostId === user.id;
  useEffect(() => {
    if (!eventId || (!isRsvpd && !isHostOfEvent)) {
      setGroupChatUrl(null);
      return;
    }
    let cancelled = false;
    // Clear FIRST, then fetch. Both of these effects key on eventId, so a
    // slug-to-slug navigation inside EventDetail re-runs them with the previous
    // event's value still in state — leaving it there renders event A's content
    // under event B until B's request resolves, and forever if it rejects.
    //
    // NOT a disclosure, and the first version of this comment wrongly said it
    // was. The guard above clears the URL whenever the viewer is neither host
    // nor RSVP'd on the NEW event, and RLS on event_private_info is the real
    // boundary regardless (see getEventGroupChatUrl). So the stale value is only
    // ever visible to someone already entitled to both links. It is a
    // correctness bug — you could tap through to the wrong group — not an
    // escalation.
    setGroupChatUrl(null);
    eventsService.getEventGroupChatUrl(eventId)
      .then(url => { if (!cancelled) setGroupChatUrl(url); })
      .catch(error => {
        console.error('[EventDetail] Failed to fetch group chat link:', error);
        if (!cancelled) setGroupChatUrl(null);
      });
    return () => { cancelled = true; };
  }, [eventId, isRsvpd, isHostOfEvent]);

  // P1264: separate from the group-chat effect above — this one is public, so it
  // depends only on the event, never on RSVP or host state.
  useEffect(() => {
    if (!eventId) {
      setOrgFooterNote(null);
      return;
    }
    let cancelled = false;
    // Clear before fetching — see the note on the group-chat effect above. Two
    // orgs run events here, so a stale note is the wrong organiser's words.
    setOrgFooterNote(null);
    eventsService.getEventOrgFooterNote(eventId, eventOrgId)
      .then(note => { if (!cancelled) setOrgFooterNote(note); })
      .catch(error => {
        console.error('[EventDetail] Failed to fetch org footer note:', error);
        if (!cancelled) setOrgFooterNote(null);
      });
    return () => { cancelled = true; };
  }, [eventId, eventOrgId]);

  // P1403: the hike layout is selected by the stored series key, never the title.
  // Non-hike events make no request and render no hike section.
  const hikeSeriesSlug = isHikeLayout(event) ? event?.seriesSlug : undefined;
  // Any series (e.g. drum-circle) shows its photo strip; stats, route map and the hike layout stay hike-only.
  const seriesSlug = event?.seriesSlug ?? undefined;
  useEffect(() => {
    if (!seriesSlug) {
      setSeriesContent(null);
      return;
    }
    let cancelled = false;
    setSeriesContent(null);
    eventsService.getSeriesContent(seriesSlug)
      .then(content => { if (!cancelled) setSeriesContent(content); })
      .catch(error => {
        console.error('[EventDetail] Failed to fetch series content:', error);
        if (!cancelled) setSeriesContent(null);
      });
    return () => { cancelled = true; };
  }, [seriesSlug]);
  useEffect(() => {
    // P1553: every event with a community shows its organizer line, not only hikes.
    if (!eventId) {
      setOrganizer(null);
      return;
    }
    let cancelled = false;
    setOrganizer(null);
    // P1542 round 10f (P1527, query shape): the event row this page read carries org_id — read the group by it (one
    // request), and nothing at all for an event with no group. Only a row without it (an older offline copy) reads via
    // the event.
    if (eventOrgId === null) return;
    (eventOrgId ? eventsService.getOrganizationByIdOrThrow(eventOrgId) : eventsService.getEventOrganizer(eventId))
      .then(org => { if (!cancelled) setOrganizer(org); })
      .catch(error => {
        console.error('[EventDetail] Failed to fetch organizer:', error);
        if (!cancelled) setOrganizer(null);
      });
    return () => { cancelled = true; };
  }, [hikeSeriesSlug, eventId, eventOrgId]);

  // Local action states
  const [isActionLoading, setIsActionLoading] = useState(false);

  // P1365: is the rendered description taller than the viewport? Starts false and resets
  // whenever the description unmounts, and is measured in a layout effect (before paint),
  // so the desktop repeat never paints on a stale value — e.g. navigating from a long event
  // to a short one. A callback ref, not a mount effect: the description only exists once
  // the event has loaded.
  const [descriptionEl, setDescriptionEl] = useState<HTMLDivElement | null>(null);
  const [descriptionTallerThanViewport, setDescriptionTallerThanViewport] = useState(false);
  useLayoutEffect(() => {
    if (!descriptionEl) {
      setDescriptionTallerThanViewport(false);
      return;
    }
    const measure = () =>
      setDescriptionTallerThanViewport(descriptionEl.getBoundingClientRect().height > window.innerHeight);
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(descriptionEl);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [descriptionEl]);
  const [calendarMenuOpen, setCalendarMenuOpen] = useState(false);
  const calendarMenuRef = useRef<HTMLDivElement>(null);

  // Banner state — delegated to shared useBanner hook
  const saveBanner = useCallback(async (newUrl: string | null) => {
    if (!event) return;
    if (!canWrite()) throw new Error('offline');
    await eventsService.updateEvent(event.id, { bannerUrl: newUrl });
  }, [event, canWrite]);

  const banner = useBanner({
    entityType: 'event',
    entityId: event?.id ?? '',
    initialBannerUrl: event?.bannerUrl ?? null,
    onSave: saveBanner,
  });

  // Confirm dialog states
  const [showCancelRsvpDialog, setShowCancelRsvpDialog] = useState(false);
  const [showCancelEventDialog, setShowCancelEventDialog] = useState(false);
  // P1515: the host takes a registered person off the guest list (see confirmRemoveAttendee)
  const [removeTarget, setRemoveTarget] = useState<{ profileId: string; name: string } | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const [showUncancelEventDialog, setShowUncancelEventDialog] = useState(false);

  // Check if current user is the host
  const isHost = isLoggedIn && user && event?.hostId === user.id;

  // P1386: the host's ✓ prepared / 🎙 mic marks in Participants (replaces P1336's Preparation card).
  // P1675: a hike has the host's groups too, though its preparation is optional (preparation_enabled can be false).
  // Not offersPreparation(): that is also true for the mastermind recipe, whose host page must not change.
  const isHikeEvent = recipeForEvent(event).registration === 'hike';
  const hostGroupsOn = !!isHost && (!!event?.preparationEnabled || isHikeEvent);
  const hostPrepMarks = useHostPrepMarks(event?.id, hostGroupsOn);
  const hostMicLine = micLine(hostPrepMarks);
  const hostOptIns = useHostOptIns(event?.id, hostGroupsOn);
  // P1675 section 6: the merged Undecided number (registered or in the room), host only, read every 30 s.
  const hostRoomCounts = useEventRoomCounts(event?.id, !!isHost && isHikeEvent);
  // P1675 section 3b: each registrant's hike answers, for the host's participant rows.
  // Re-read when the people change, not only their number (a cancel plus a new registration keeps the length).
  const hikeAnswers = useHikeAnswersForHost(event?.id, !!isHost && isHikeEvent, event?.attendees?.map(a => a.profileId).sort().join(','));

  // Close calendar menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (calendarMenuRef.current && !calendarMenuRef.current.contains(e.target as Node)) {
        setCalendarMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // P1352: parse the description once per change, not on every unrelated re-render.
  const descriptionHtml = useMemo(
    () => (event ? renderEventDescription(event.description) : ''),
    [event?.description],
  );
  // Description images open in the lightbox — make them reachable by keyboard too.
  useEffect(() => {
    descriptionEl?.querySelectorAll<HTMLImageElement>('[data-description-html] img, img').forEach(img => {
      if (!img.closest('[data-description-html]') || img.closest('a, button')) return;
      img.tabIndex = 0;
      img.setAttribute('role', 'button');
      img.setAttribute('aria-label', img.alt ? t`View image full size: ${img.alt}` : t`View image full size`);
    });
  }, [descriptionEl, descriptionHtml, seriesContent]);
  const hikeDescriptionParts = useMemo(() => splitAfterRouteSection(descriptionHtml), [descriptionHtml]);
  const seriesDescriptionParts = useMemo(() => splitAfterFirstSection(descriptionHtml), [descriptionHtml]);
  const whyDescriptionParts = useMemo(() => splitAfterWhyList(descriptionHtml), [descriptionHtml]);
  // Only the plain description branch can hold it; hikes and series keep their own layout and get the link after it.
  const kindsInDescription = !!event?.showsMeetingKinds && whyDescriptionParts.matched && !hikeSeriesSlug && !seriesContent;
  // P1403 (founder 2026-10-04): "View on Maps" did not say it is where we meet.
  const hikeMeetName = hikeSeriesSlug ? parseHikeDetails(event?.hikeDetails)?.meetName : undefined;

  // P1529 D16, P1675: `asksBeforeSeat` is true for the mastermind and for hikes (the form comes first); `asksMastermind` keeps what
  // only the mastermind has (places left, waiting list, its own form). False for both on Clarity Night.
  const registrationKind = recipeForEvent(event).registration;
  const asksBeforeSeat = eventAsksBeforeSeatSync(event); // P1675 R18: an optional hike is one tap, like Clarity Night
  const asksMastermind = registrationKind === 'mastermind';
  // P1927: every limited event has a waiting list; this is the one full state of the page (host excluded, hidden events read by link).
  const fullState = useEventFullState(event, { isRsvpd, isHostOfEvent });
  const limited = fullState.limited;
  const hikeMinutes = hikeStatedMinutes(event, registrationKind === 'hike');
  const myArrival = useMyRegistrationArrival(event, user?.id);
  // P1586: nothing of the page is drawn yet, so the one page loader.
  const showRefusal = (refusal: 'full' | 'cancelled') => {
    // P1927: a 'full' refusal is held as its own state ("This event just filled up." with the waiting list, no toast), on
    // every limited event; it no longer fakes the count.
    if (refusal === 'full') fullState.markRefusedFull();
    else setEvent(e => (e ? { ...e, status: 'cancelled' } : e));
    if (!(refusal === 'full' && limited)) toast.error(refusalMessage(refusal));
  };
  // P1700: the host removed this signed-in, unregistered viewer. Read once per event; the notice replaces the Register action.
  // The result is keyed by (event, viewer): a different viewer's answer is never read as this viewer's.
  const [removalRead, setRemovalRead] = useState<{ key: string; removed: boolean } | null>(null);
  const removalEventId = event?.id;
  const removalKey = `${removalEventId ?? ''}:${user?.id ?? ''}`;
  const readsRemoval = isLoggedIn && !isRsvpd && !!removalEventId && event?.hostId !== user?.id;
  const removalKnown = !readsRemoval || removalRead?.key === removalKey;
  const removed = readsRemoval && removalRead?.key === removalKey && removalRead.removed;
  const removalPending = !removalKnown;
  useEffect(() => {
    if (!readsRemoval || !removalEventId) { setRemovalRead(null); return; }
    let live = true;
    setRemovalRead(null);
    void getMyEventRemoval(removalEventId).then(v => { if (live) setRemovalRead({ key: removalKey, removed: v }); });
    return () => { live = false; };
  }, [readsRemoval, removalEventId, removalKey]);
  /** A refusal that may be the removal: the status read decides, the raw error is never shown for it. */
  const checkRemovedAfterRefusal = async (): Promise<boolean> => {
    if (!event) return false;
    const v = await getMyEventRemoval(event.id);
    if (v) setRemovalRead({ key: removalKey, removed: true });
    return v;
  };
  const registrationFull = limited && !isRsvpd && fullState.full;
  // P1855: every successful registration ends here, whatever the flow, the answer or the link: "You're registered" comes first.
  const eventReturnTo = safeRedirectOrNull(searchParams.get('returnTo'));
  const landRegistered = () => {
    setIsRsvpd(true);
    navigate(registrationLanding(slug, eventReturnTo), { state: { fromEvent: true, ...JUST_REGISTERED } });
  };
  const registration = useRegistrationStep({
    onClosed: () => {
      void checkRemovedAfterRefusal().then(v => {
        if (!v) toast.error(registrationFull ? t`Couldn't join the waiting list. Please try again.` : t`Couldn't register you. Please try again.`);
      });
    },
    event: event ? { id: event.id, slug: event.slug, seriesSlug: event.seriesSlug } : null,
    userId: user?.id,
    onRegistered: landRegistered,
    onRefused: showRefusal,
    onSessionLost: () => { if (event) signInAgain(event.slug, 'rsvp', eventReturnTo); },
    hikeAsks: hikeAsksOf(event), // P1675 R18 (the preset's asks)
    // D24: full means the same form joins the waiting list; signed out, the form ends in Continue and sign-up comes next.
    full: registrationFull,
    readsWaitlist: limited && !isRsvpd && !isHostOfEvent,
    onSignIn: () => {
      const returnTo = safeRedirectOrNull(searchParams.get('returnTo'));
      const target = returnTo ? `/events/${slug}?returnTo=${encodeURIComponent(returnTo)}` : `/events/${slug}`;
      navigate(`/signup?redirect=${returnTo ? encodeURIComponent(target) : target}&action=rsvp`);
    },
    onHikeRegistered: landRegistered,
  });
  // P1819: an event asking the meeting questions has its own step (same outcomes as the hike's).
  const asksMeeting = meetingAsksBeforeSeat(event);
  const meeting = useMeetingRegistration({
    event: event ? { id: event.id, slug: event.slug, seriesSlug: event.seriesSlug } : null,
    userId: user?.id,
    full: registrationFull, // P1927: the meeting form joins the waiting list with its answers
    onListed: (a) => { registration.setOnWaitlist(true); registration.keepMeetingEntry(a); },
    listedAnswers: registration.meetingEntry,
    onRegistered: landRegistered,
    onRefused: showRefusal,
    onClosed: () => { void checkRemovedAfterRefusal().then(v => { if (!v) toast.error(t`Couldn't register you. Please try again.`); }); },
    onSessionLost: () => { if (event) signInAgain(event.slug, 'rsvp', eventReturnTo); },
    onSignIn: () => {
      const returnTo = safeRedirectOrNull(searchParams.get('returnTo'));
      const target = returnTo ? `/events/${slug}?returnTo=${encodeURIComponent(returnTo)}` : `/events/${slug}`;
      navigate(`/signup?redirect=${returnTo ? encodeURIComponent(target) : target}&action=rsvp`);
    },
  });
  const meetingAnswers = useMeetingAnswersForHost(event?.id, !!isHost && asksMeeting, event?.attendees?.map(a => a.profileId).sort().join(','));
  // Just signed up and sent back here: saved answers register them, or the form opens (use-registration-return.ts).
  useRegistrationReturn({ searchParams, setSearchParams, isLoggedIn: isLoggedIn && !!user, event, loading, asksBeforeSeat, isRsvpd, isHostOfEvent, registration, meeting, full: fullState.full, fullKnown: fullState.placesLeft !== 'unknown' });

  if (loading) return <ClarityPageLoader />;

  if (!event && offlineMiss) {
    return <NeedsConnection />;
  }

  if (!event) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <MissingNoIndex kind="event" id={slug} />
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

  const eventDate = new Date(event.datetime);
  // Kept on durationMinutes: this is the DISPLAYED end time and the calendar
  // export's DTEND. It is what the event says it is.
  const endDate = new Date(eventDate.getTime() + event.durationMinutes * 60 * 1000);
  // P1256: but "is it over" is NOT endDate. It is the same grace rule the
  // /events list uses, so RSVP here and presence in "upcoming" there can never
  // disagree again — before this, a 4h hike closed RSVP a full hour before it
  // left the upcoming list. See EVENT_GRACE_HOURS for why it measures from start.
  const isPast = Date.now() >= eventDate.getTime() + EVENT_GRACE_HOURS * 60 * 60 * 1000;
  // P1256: `isPast` is the GENEROUS window — it governs RSVP and the "Event Ended"
  // button, where staying open too long costs nothing. `hasEnded` is the event's ACTUAL
  // end, and it governs the host's destructive controls.
  //
  // They have to be separate. Hostile review caught that folding host controls into the
  // 12h window means a 90-minute event (the shortest real duration on prod; the range is
  // 90–480) keeps Edit and Cancel live for ten and a half hours after it finishes — and
  // Cancel is not cosmetic, it mails every attendee a cancellation for an event they
  // already attended. Widening the RSVP window must not widen that.
  const hasEnded = Date.now() >= endDate.getTime();
  const isCancelled = event.status === 'cancelled';

  // P1272: the room nav row is time-aware. Only its LABEL and its PRESENCE change —
  // access to `/events/:slug/room` is never time-gated. A walk-in arrives by the
  // projected link and never sees this row (decisions.md 2026-08-21), and the room's
  // readiness slider + Clarity Meeting Principle are meant to be read days early
  // ("an invitation to join early", below). Gating the route would break both.
  //
  // Hidden on `isPast`, NOT on `hasEnded` — see their declarations above. A 90-minute
  // event hits `hasEnded` 90 minutes in; removing the room from a facilitator who is
  // still debriefing is the wrong side of that trade, and every other user-facing
  // affordance on this page keys on the generous window too.
  // Founder 2026-10-04: signed-in viewers only. A logged-out visitor cannot use the room, and
  // without the room link the "Details" tab beside it has nothing to switch to.
  //
  // P1337 (founder walkthrough 4): the room stays reachable AFTER the event too. The row hides on
  // cancellation; after the event it reads "Event Room" (never "Join now").
  const roomRowVisible = isLoggedIn && !isCancelled;
  // "Join now" only when "now" is true. Before that the row names the destination
  // instead of issuing an invitation that is weeks premature (founder, 2026-09-08:
  // "should appear only 1 hour before the event? … otherwise confusing?"). Derived
  // from the absolute instant `eventDate`, so it is correct in every viewer's zone
  // with no timezone arithmetic — `event.timezone` is display-only.
  const roomRowLabel =
    !isPast && Date.now() >= eventDate.getTime() - ROOM_JOIN_WINDOW_MS ? t`Join now` : t`Event Room`;
  const isFull = fullState.full;

  const askForm = () => (asksMeeting ? void meeting.ask() : registrationKind === 'hike' ? registration.askHike() : registration.ask());
  /** P1927: a one-tap registration (no questions), typed by the server's answer. */
  const seatOneTap = async (signedInUser: { id: string }) => {
    if (!event) return;
    setIsActionLoading(true);
    const sentAt = networkMark();
    let result;
    try {
      result = await eventsService.rsvpToEvent(event.id, signedInUser.id, event.slug);
    } catch (err) {
      setIsActionLoading(false);
      // P1441: the client could not act as this person, so nothing was sent.
      if (isSessionMismatch(err)) return signInAgain(event.slug, 'rsvp', eventReturnTo);
      throw err;
    }
    setIsActionLoading(false);
    if (isSeated(result)) {
      if (result === 'ok') trackRsvpCompleted(event, 'signed_in');
      landRegistered();
    } else if (result === 'full' || result === 'cancelled') {
      // P1603, P1927: the page's own state: the waiting list ("This event just filled up."), or the cancelled banner.
      showRefusal(result);
    } else if (await checkRemovedAfterRefusal()) {
      // P1700: the host closed this person's registration; the page now shows its notice instead of an error.
    } else {
      // P1369: a request that never got through, or an unknown refusal.
      toast.error(writeFailureMessage(null, t`Couldn't sign you up. Please try again.`, sentAt));
    }
  };
  /** P1927: a one-tap event that is full: the tap joins the waiting list (no answers). A free place registers instead. */
  const joinOneTap = async (signedInUser: { id: string }) => {
    if (!event) return;
    setIsActionLoading(true);
    let listed;
    try {
      listed = await joinWaitingList(event.slug, signedInUser.id);
    } catch (err) {
      setIsActionLoading(false);
      if (isSessionMismatch(err)) return signInAgain(event.slug, 'rsvp', eventReturnTo);
      throw err;
    }
    setIsActionLoading(false);
    const next = joinOutcome(typeof listed === 'object' ? 'failed' : listed, {
      onClosed: () => { void checkRemovedAfterRefusal(); },
      onRefused: showRefusal,
    });
    if (next === 'listed') registration.setOnWaitlist(true);
    else if (next === 'register') await seatOneTap(signedInUser); // not_full, or a place already held: 'already' lands registered
  };
  const handleRsvp = async (trigger: RsvpTrigger) => {
    if (!event || isPast) return;
    if (profilePending) return; // P1819: signed in, profile not read yet: never the signed-out path
    if (isLoggedIn && !user) { // P1819 review: the profile read failed; sign-up would only bounce them back here
      toast.error(t`Couldn't load your profile. Please reload the page and try again.`);
      return;
    }
    analytics.track('event_rsvp_initiated', { event_id: event.id, event_type: eventTypeOf(event), trigger });

    if (!isLoggedIn || !user) {
      if (asksBeforeSeat) return askForm(); // D24: the form first, sign-up after it
      // P1927: a full one-tap event: sign-up first, and the sign-in return joins the list (or registers if a place is free).
      if (isFull) saveWaitlistIntent(event.slug);
      const returnTo = safeRedirectOrNull(searchParams.get('returnTo'));
      const target = returnTo ? `/events/${slug}?returnTo=${encodeURIComponent(returnTo)}` : `/events/${slug}`;
      navigate(`/signup?redirect=${returnTo ? encodeURIComponent(target) : target}&action=rsvp`);
      return;
    }
    if (!canWrite()) return;
    if (asksBeforeSeat) return askForm();
    if (isFull && !isRsvpd) return joinOneTap(user);
    return seatOneTap(user);
  };

  const handleCancelRsvp = () => {
    setShowCancelRsvpDialog(true);
  };

  const confirmCancelRsvp = async () => {
    if (!event || !user) return;
    if (!canWrite()) return;
    setIsActionLoading(true);
    const sentAt = networkMark();
    let success: boolean;
    try {
      success = await eventsService.cancelRsvp(event.id, user.id);
    } catch (err) {
      setIsActionLoading(false);
      setShowCancelRsvpDialog(false);
      // P1441: the client could not act as this person, so nothing was deleted.
      if (isSessionMismatch(err)) return signInAgain(event.slug, 'cancel');
      throw err;
    }
    setIsActionLoading(false);
    if (success) {
      setIsRsvpd(false);
      if (limited) sendOwedPromotionEmails(event.id); // P1927: the first in line may just have got this place
      // P1441 (UAT): the list came from the page load, so drop the canceller now — otherwise the
      // page shows "Reserve a seat" with them still listed under Participants.
      const me = user.id;
      setEvent((prev) => (prev ? { ...prev, attendees: (prev.attendees ?? []).filter((a) => a.profileId !== me) } : prev));
    } else if (isNetworkWriteFailure(null, sentAt)) {
      // P1369: the RSVP is still there — say why, rather than closing the dialog silently.
      toast.error(NEEDS_INTERNET_MESSAGE);
    } else {
      // P1441: a cancel that removed no row is a failure too — never close the dialog silently.
      toast.error(t`Couldn't cancel your seat. Please try again.`);
    }
    setShowCancelRsvpDialog(false);
  };

  const handleCancelEvent = () => {
    setShowCancelEventDialog(true);
  };

  // P1515: the host takes a person off the guest list. They cannot register again, and lose what is shared with the
  // event. A failure keeps the list as it is.
  const confirmRemoveAttendee = async () => {
    if (!event || !removeTarget) return;
    if (!canWrite()) return;
    setIsRemoving(true);
    try {
      await canvasService.removeEventAttendee(event.id, removeTarget.profileId);
    } catch {
      setIsRemoving(false);
      toast.error(REMOVE_ATTENDEE_COPY.error);
      setRemoveTarget(null);
      return;
    }
    const gone = removeTarget.profileId;
    if (limited) sendOwedPromotionEmails(event.id); // P1927: the removal may have promoted the first in line
    setEvent((prev) => (prev ? { ...prev, attendees: (prev.attendees ?? []).filter((a) => a.profileId !== gone) } : prev));
    // Re-read the list so the page shows what the server holds (the local filter above already took the person off).
    try {
      const fresh = await eventsService.getEventBySlug(event.slug);
      if (fresh) setEvent(fresh);
    } catch { /* the filtered list stays */ }
    setIsRemoving(false);
    toast.success(REMOVE_ATTENDEE_COPY.done(removeTarget.name));
    setRemoveTarget(null);
  };

  const confirmCancelEvent = async () => {
    if (!event) return;
    if (!canWrite()) return;
    setIsActionLoading(true);
    const success = await eventsService.cancelEvent(event.id);
    setIsActionLoading(false);
    setShowCancelEventDialog(false);
    if (success) {
      toast.success(t`Event cancelled`);
      navigate('/events');
    }
  };

  const confirmUncancelEvent = async () => {
    if (!event) return;
    if (!canWrite()) return;
    setIsActionLoading(true);
    const success = await eventsService.uncancelEvent(event.id);
    setIsActionLoading(false);
    setShowUncancelEventDialog(false);
    if (success) {
      setEvent({ ...event, status: 'upcoming' });
      toast.success(t`Event is back on — attendees notified`);
    } else {
      toast.error(t`Could not reinstate the event. Please try again.`);
    }
  };

  const shareUrl = `${window.location.origin}/events/${event.slug}`;

  // P1414: hasEnded, not isPast — once the night is over, "help pick the topic" is wrong.
  const voteShown = showsTopicVote(event, hasEnded);

  // P844: RSVP affordance hidden for host and cancelled events (sticky bar, mobile inline card, desktop card all gated)
  const rsvpAffordanceHidden = !!isHost || isCancelled || profilePending; // P1819: nothing until the profile says who this is

  // P1811: a member (registered, or the host) gets the action block (calendar + Event chat) in place of the calendar button.
  const isMember = isRsvpd || !!isHostOfEvent;

  // The notice shows once per viewport: in the card slot only (the sticky bar is not rendered for a removed viewer).
  const renderRsvpButton = (trigger: RsvpTrigger) => removalPending ? null : removed ? (
    trigger !== 'card' ? null : (
      <p className="text-center text-sm text-muted-foreground" role="status" data-testid="removed-notice">{REMOVED_NOTICE}</p>
    )
  ) : (
    <RsvpButton
      trigger={trigger}
      isPast={isPast}
      isFull={isFull && !isRsvpd}
      loading={isActionLoading}
      onRsvp={handleRsvp}
      asksBeforeSeat={asksMastermind}
      waitlistOpen={limited}
      placesLeft={asksMastermind && typeof fullState.placesLeft === 'number' ? fullState.placesLeft : null}
      placesLimit={asksMastermind ? (event.maxAttendees ?? null) : null}
      hideNameLine={asksMeeting}
      waitlist={limited ? {
        onList: registration.onWaitlist,
        filled: registration.filled || fullState.refusedFull,
        leaving: registration.leaving,
        onLeave: registration.leaveWaitlist,
        onChange: asksBeforeSeat ? askForm : undefined, // P1927: an event that asked questions
      } : undefined}
    />
  );
  // P1819: under the button, any limited event that is not a mastermind says how many places are left (the mastermind keeps its own line).
  const renderRsvpAction = (trigger: RsvpTrigger) => {
    const open = !removed && !removalPending && !isPast && !isFull;
    const showPlaces = open && !asksMastermind && typeof fullState.placesLeft === 'number';
    const showLink = open && isOnlineEvent;
    // P1819 (founder 2026-12-10): one quiet line under the button, phone bar and card alike: "20 of 20 places left · link line".
    const small = trigger === 'sticky_bar' ? 'text-xs' : 'text-sm';
    return (
      <>
        {renderRsvpButton(trigger)}
        {showPlaces && <PlainPlacesLeftLine limit={event.maxAttendees ?? null} left={fullState.placesLeft} suffix={showLink ? ONLINE_COPY.linkAfterRegisterShort : undefined} className={`mt-1 text-center ${small} text-muted-foreground`} />}
        {showLink && !showPlaces && <p className={`mt-1 text-center ${small} text-muted-foreground`} data-testid="online-link-after-register">{ONLINE_COPY.linkAfterRegister}</p>}
      </>
    );
  };

  // P844: RSVP'd confirmation card — used in both mobile inline and desktop right-column placements
  const renderRsvpGreenCard = () => (
    <div className="px-3 py-4 sm:p-4 bg-green-50 border border-green-200 rounded-lg">
      <div className="flex items-center gap-3">
        <CheckCircle2 className="w-6 h-6 flex-shrink-0 text-green-600" />
        <div>
          <p className="font-semibold text-green-800"><Trans>You're going!</Trans></p>
          <p className="text-sm text-green-700"><Trans>See you there</Trans></p>
        </div>
      </div>
      {/* Founder 2026-10-04: right after registering is when people bring a friend — the same
          share row as the confirmation screens (LINE, WhatsApp, Telegram, Facebook, More/Copy). */}
      {!hasEnded && (
        <EventShareRow
          title={event.title}
          url={shareUrl}
          label={t`Bring a friend:`}
          testId="rsvp-invite"
          className="mt-3 border-t border-green-200 pt-3"
        />
      )}
      {!hasEnded && (
      <div className="mt-2 text-center">
        <Button
          variant="ghost"
          size="sm"
          onClick={handleCancelRsvp}
          disabled={isActionLoading}
          className="min-h-10 whitespace-nowrap text-muted-foreground hover:text-red-600 hover:bg-white/50"
        >
          <X className="w-4 h-4 mr-1" />
          <Trans>Can't make it</Trans>
        </Button>
      </div>
      )}
    </div>
  );

  // Event data for calendar utilities
  const calendarEventData = {
    id: event.id,
    eventId: event.id,
    title: event.title,
    description: event.description,
    location: event.location,
    slug: event.slug,
    meetingMode: event.meetingMode,
    // A person who prepares at the event gets the invite from the doors time (P1529).
    ...(myArrival?.atDoors ? calendarWindow(event.datetime, event.durationMinutes, true, arrivalLeadMinutes(event)) : { startDate: eventDate, endDate }),
  };

  const { locationInfo, isOnlineEvent, locationGated } = eventLocationState(event, isRsvpd, !!isHost);
  const memberCalendar = !hasEnded && !isCancelled && !locationGated ? calendarEventData : null;

  return (
    <div className="min-h-screen bg-background">
      {/* P1819 (founder): high-stakes meeting events show an animated picture instead of a photo:
          both agree, each means something else, they check, and the bridge appears. banner_url stays for link previews. */}
      {event.showsMeetingKinds && !isCancelled ? (
        <div data-testid="event-animated-banner" className="bg-gradient-to-br from-blue-50 via-slate-50 to-blue-100 px-4 py-2 sm:py-4">
          <BridgeGapGraphic />
        </div>
      ) : (
      <BannerDisplay
        bannerUrl={banner.bannerUrl}
        // P1354: read from `event`, not `useBanner` — bannerMobileUrl is hand-set/read-only and
        // never refreshed by this hook. Harmless today (nothing mutates it from the UI), but a
        // future host-editable mobile banner will need to reconcile these two state sources.
        mobileBannerUrl={event.bannerMobileUrl}
        fallbackColor={isCancelled ? '#9ca3af' : event.hostAvatarColor}
        altText={event.title}
      >
        {isHost && (
          <BannerControls
            onRegenerate={banner.handleRegenerate}
            onRemove={banner.handleRemove}
            isLoading={banner.isLoading}
            hasBanner={!!banner.bannerUrl}
            showSearch={banner.showSearch}
            onSearch={banner.handleSearch}
            searchError={banner.searchError || undefined}
            defaultKeywords={extractBannerKeywords(event.title) || undefined}
          />
        )}
      </BannerDisplay>
      )}

      {/* Content - Two column layout on desktop */}
      <div className="max-w-6xl mx-auto px-4 py-6">
        {/* P76 / P1512: Back to the parent. FocusHeader renders it in the shell's top bar (signed in) and in
            place for signed-out visitors; it returns to where the reader came from, and only a cold arrival
            goes to /events. */}
        <FocusHeader fallback="/events" parentName={t`Events`} />

        {/* P1114 REVISED 2026-08-21: the row sits directly under the Back control,
            above the event card — the founder annotated "the menu should be here!"
            pointing here. Not a Radix Tabs component: "Details" is the only page
            state this component ever renders now, and "Join now" (round 4 second pass;
            was "Start event", itself replacing "View Principle" / "Clarity Principle"
            in earlier passes — decisions.md 2026-08-21) is a plain navigation (a real
            <Link>, not a tab selection) to the room's smart entry point — full screen,
            the same page a shared link already opens.

            "Join now" over "Start event": the room opens before the event too
            (docs/decisions.md 2026-08-21, "an invitation to join early") — "Start
            event" read as imperative and host-only to an attendee arriving days
            early. P1272 REVISED: the claim that followed here — that "Join now"
            holds across all three time states (before/during/after) — was wrong in
            two of them. It read as an invitation weeks early and survived
            cancellation and completion, so the row is now time-aware
            (`roomRowVisible` / `roomRowLabel`, declared above). What survives from
            round 4 is the reasoning, not the wording: "Event Room" REVERSES round
            4's avoidance of the word "room" here (founder, 2026-09-08, choosing it
            over "Prepare"). Round 4 avoided it because the
            Practice Rooms card one level down inside /meet already owns that word
            ("+ Open a room"); the collision is real and now accepted — "Event Room" is the
            outer nav, "+ Open a room" is a control inside it, and they no longer sit on
            the same screen. If that collision resurfaces in use, the label is the thing
            to change, not the time logic. Using a
            Tabs/TabsTrigger for a same-page-selection widget to drive a real route
            change doesn't fit Radix's model: onValueChange double-fires per click
            (focus activation + click) with no way to suppress the second call once
            the target value is permanently unselectable, and arrow-key roving focus
            would fire the same navigation. A plain styled Link has neither problem.
            Page-level nav uses the bare underline idiom (org-page.tsx), not a
            bg-card box.

            Links to /room, NOT /meet directly: /room (EventRoomGate) is the route
            that decides readiness-vs-principle — first-time visitor goes to /ready,
            return visit with readiness already set skips straight to /meet. Linking
            to /meet directly bypasses that decision and always skips the readiness
            question, even for a first-time visitor (founder repro, 2026-08-21: a
            fresh account went straight to the principle page and never saw the
            slider). */}
        {roomRowVisible && (
          <div className="mb-6 flex w-full items-center justify-start gap-6 overflow-x-auto border-b border-border">
            <span className="inline-flex min-h-11 items-center whitespace-nowrap border-b-2 border-blue-500 px-1 pb-3 text-base font-medium text-foreground">
              <Trans>Details</Trans>
            </span>
            <Link
              to={`/events/${slug}/room`}
              // P1542 round 6 (G): the room's "Back to the event" pops back here only when this page opened it.
              state={{ fromEvent: true }}
              className="inline-flex min-h-11 items-center whitespace-nowrap border-b-2 border-transparent px-1 pb-3 text-base font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {roomRowLabel}
            </Link>
            {/* P1430: the host panel is the event's third tab — shown to the host only. Hiding it is
                display only: the /host route refuses anyone who is not events.host_id. */}
            {isHost && (
              <Link
                to={`/events/${slug}/host`}
                className="inline-flex min-h-11 items-center whitespace-nowrap border-b-2 border-transparent px-1 pb-3 text-base font-medium text-muted-foreground transition-colors hover:text-foreground"
                data-testid="event-tab-host"
              >
                <Trans>Host</Trans>
              </Link>
            )}
          </div>
        )}

        <div className="flex flex-col lg:flex-row gap-6">
          {/* Left Column - Event Details */}
          <div className="flex-1">
            <div className={`bg-card rounded-xl border shadow-sm p-6 mb-6 ${isCancelled ? 'border-red-200' : 'border-border'}`}>
              {/* P1603: a hidden event's host is reminded on the page; crawlers are told not to index it. */}
              {event.isHidden && <SEO title={event.title} url={`/events/${event.slug}`} noIndex />}
              {isHost && event.isHidden && <HiddenEventMark className="mb-3" />}
              <div className="mb-4">
                <h1 className="text-2xl md:text-3xl font-bold">{event.title}</h1>
              </div>

              {/* P1403 (founder 2026-10-04, AllTrails order): who organises it, then photos from
                  past hikes, then the stats row just below the photos. Each hides without data. */}
              {organizer && (
                <HikeOrganizerLine organizer={organizer} />
              )}
              {seriesSlug && seriesContent && <PastHikePhotos photos={seriesContent.photos} mapUrl={hikeSeriesSlug ? parseHikeDetails(event.hikeDetails)?.routeMapUrl : undefined} onOpenImage={openImage} />}
              {hikeSeriesSlug && <HikeStatsStrip details={event.hikeDetails} />}

              {/* Cancellation Notice - inside card for better UX */}
              {isCancelled && (
                <div className="bg-red-50 border border-red-200 rounded-lg p-4 mb-6">
                  <div className="flex items-start gap-3">
                    <Ban className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
                    <div className="flex-1">
                      <p className="font-semibold text-red-800"><Trans>This event has been cancelled</Trans></p>
                      <p className="text-sm text-red-600 mt-1">
                        {isHost
                          ? t`You cancelled this event. Attendees have been notified.`
                          : t`The organizer cancelled this event. We apologize for any inconvenience.`}
                      </p>
                      {/* hasEnded, not isPast — host affordance on a finished event. */}
                      {isHost && !hasEnded && (
                        <div className="mt-3 flex justify-end">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setShowUncancelEventDialog(true)}
                            disabled={isActionLoading}
                            className="gap-1.5 bg-white border-red-300 text-red-700 hover:bg-red-50 hover:text-red-800"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <Trans>Uncancel Event</Trans>
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Host Controls - right after title for immediate visibility */}
              {/* hasEnded, NOT isPast — see the note at their declaration. Cancelling a
                  finished event emails every attendee. */}
              {isHost && !hasEnded && !isCancelled && (
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-blue-900"><Trans>You're hosting this event</Trans></span>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => navigate(`/events/${slug}/edit`)}
                        className="gap-1.5 bg-white"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <Trans>Edit</Trans>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleCancelEvent}
                        disabled={isActionLoading}
                        className="gap-1.5 text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700 bg-white"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <Trans>Cancel Event</Trans>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => navigate(`/events/new?from=${encodeURIComponent(slug ?? '')}`)}
                        className="gap-1.5 bg-white"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <Trans>Duplicate</Trans>
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {/* P1757: an ended event keeps only the non-destructive host control. */}
              {isHost && hasEnded && (
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-blue-900"><Trans>You hosted this event</Trans></span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => navigate(`/events/new?from=${encodeURIComponent(slug ?? '')}`)}
                      className="gap-1.5 bg-white"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <Trans>Duplicate</Trans>
                    </Button>
                  </div>
                </div>
              )}

              {/* Date & Time */}
              <div className="flex items-start gap-3 mb-3 text-muted-foreground">
                <CalendarPlus className="w-5 h-5 flex-shrink-0 mt-0.5" />
                <div>
                  {(() => {
                    // P1833: visitor time + host time for online events
                    const t = getEventTimeDisplay(eventDate, { hostTz: event.timezone, isOnline: isOnlineEvent, end: endDate });
                    const [, zoneStart, zoneRest] = /^(\S+)(.*)$/.exec(t.hostPart ? t.label : `(${t.label})`) ?? ['', '', ''];
                    return (
                      <>
                        <span className="font-medium text-foreground">{t.dateLong}</span>
                        <span className="mx-2">·</span>
                        <span>
                          {/* P1476: nowrap so "(UTC-7 …)" never breaks at its minus sign */}
                          {/* P1833: a time never splits from its AM/PM; the label stays with the end time */}
                          {/* P1971: inline-block moves the two down together, and lets a label wider than the card wrap inside it */}
                          <span className="whitespace-nowrap">{t.timeStart}</span> - <span className="inline-block"><span className="whitespace-nowrap">{t.timeEnd} {zoneStart}</span>{zoneRest}</span>
                          {t.hostPart && <> <span className="inline-block">{t.hostPart}</span></>}
                        </span>
                      </>
                    );
                  })()}
                </div>
              </div>

              {/* Location — gated for online events pre-RSVP (P941) */}
              <EventLocationRow
                event={event}
                locationInfo={locationInfo}
                locationGated={locationGated}
                hikeMeetName={hikeMeetName}
              />

              {/* Add to Calendar — hidden pre-RSVP for online events (link would be embedded; P941) */}
              {/* hasEnded, not isPast (P1256): adding a FINISHED event to your calendar is
                  never useful — the export's DTEND is already in the past. On the 12h flag a
                  30-minute event kept offering it for 11.5h after it ended. This is the one
                  place the widened window bought nothing, so it does not get it. */}
              {!(isMember && ridesOn(event)) && !hasEnded && !isCancelled && !locationGated && (
                <div className="relative mb-6" ref={calendarMenuRef}>
                  <Button
                    variant="outline"
                    onClick={() => setCalendarMenuOpen(!calendarMenuOpen)}
                    className="h-10"
                  >
                    <CalendarPlus className="w-4 h-4" />
                    <Trans>Add to Calendar</Trans>
                    <ChevronDown className="w-3 h-3" />
                  </Button>
                  {calendarMenuOpen && (
                    <div className="absolute top-full left-0 mt-1 bg-card border border-border rounded-lg shadow-lg z-20 overflow-hidden min-w-[200px]">
                      <a
                        href={getGoogleCalendarUrl(calendarEventData)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-3 px-4 py-3 hover:bg-muted transition-colors"
                        onClick={() => setCalendarMenuOpen(false)}
                      >
                        <svg className="w-5 h-5" viewBox="0 0 24 24">
                          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                        </svg>
                        <Trans>Google Calendar</Trans>
                      </a>
                      <a
                        href={getOutlookUrl(calendarEventData)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-3 px-4 py-3 hover:bg-muted transition-colors"
                        onClick={() => setCalendarMenuOpen(false)}
                      >
                        {/* Outlook logo */}
                        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none">
                          <path d="M12 2L2 5v14l10 3V2z" fill="#0078D4"/>
                          <ellipse cx="7" cy="12" rx="3" ry="4" fill="#fff"/>
                          <path d="M13 7h9v10h-9V7z" fill="#0078D4"/>
                          <path d="M22 8v8l-4-2.5V10.5L22 8z" fill="#1490DF"/>
                          <path d="M13 7h5v10h-5V7z" fill="#28A8EA"/>
                        </svg>
                        <Trans>Outlook.com</Trans>
                      </a>
                      <a
                        href={getOffice365Url(calendarEventData)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-3 px-4 py-3 hover:bg-muted transition-colors"
                        onClick={() => setCalendarMenuOpen(false)}
                      >
                        {/* Microsoft 365 logo */}
                        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none">
                          <rect x="1" y="1" width="10" height="10" fill="#F25022"/>
                          <rect x="13" y="1" width="10" height="10" fill="#7FBA00"/>
                          <rect x="1" y="13" width="10" height="10" fill="#00A4EF"/>
                          <rect x="13" y="13" width="10" height="10" fill="#FFB900"/>
                        </svg>
                        <Trans>Microsoft 365</Trans>
                      </a>
                      <button
                        onClick={() => {
                          downloadICSFile(calendarEventData);
                          setCalendarMenuOpen(false);
                        }}
                        className="flex items-center gap-3 px-4 py-3 hover:bg-muted transition-colors w-full text-left border-t border-border"
                      >
                        <Download className="w-5 h-5 text-muted-foreground" />
                        <Trans>Download .ics file</Trans>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* P844: Desktop RSVP — above the description, above the fold, in the natural reading flow.
                  P1365 repeats it after a description taller than the viewport (below).
                  Mobile uses the sticky bottom bar (non-RSVP'd) + inline green card after description (RSVP'd). */}
              {/* P1403 (QA 2026-10-04): a registered viewer sees "You're going" + "Invite a friend"
                  here at every width; it used to sit after the description on phones, ~6000px
                  down, so someone returning from WhatsApp could not tell they were registered. */}
              {!rsvpAffordanceHidden && (
                <div className={isRsvpd || removed ? 'mb-6' : 'hidden lg:block mb-6'}>
                  {isRsvpd ? renderRsvpGreenCard() : renderRsvpAction('card')}
                </div>
              )}
              {isRsvpd && <RideOffer event={event} viewerId={user?.id ?? null} className="mb-6" />}

              {/* P1194 block, MOVED ABOVE THE DESCRIPTION by P1264.
                  It rendered after the description until now, which put it at the very
                  bottom of a long itinerary. Both of its two states argue for the top:
                  logged out, it is a REASON TO REGISTER, and a reason to register has to
                  be visible where the decision is made, not after someone has scrolled
                  the whole page. Registered, it is the next action after registering —
                  measured ~700px below the confirmation card in the old position, which
                  a hostile visual review read as two unrelated features that happened to
                  share a colour.

                  This also puts the description's closing PS aside AFTER the button,
                  which is where the founder wanted it. Doing it this way rather than
                  lifting the PS into its own org-level field is deliberate: one move
                  buys both, with no new column and no new render path.

                  P1194's own reason for the old spot — "a button rather than a link
                  buried in the body copy" — is preserved and strengthened here; it was
                  never an argument for being last.

                  DELIBERATELY still isPast, unlike the calendar block above (P1256).
                  These two were flagged together in review for sharing the widened flag,
                  but they are not the same case: a group chat is MOST useful just after
                  the event — photos, "who has my jacket", where everyone went for food.
                  Cutting it off the moment a hike ends is the opposite of what the block
                  is for. Staying open longer is the feature here, not the leak. */}
              {!isPast && !isCancelled && (
                <EventPageGroupChat event={event} groupChatUrl={groupChatUrl} viewerId={user?.id} member={isMember} calendar={memberCalendar} hasEnded={hasEnded} />
              )}

              {/* Description - Markdown rendered (safe renderer strips raw HTML; P1352 allows images only from our own storage) */}
              {hikeSeriesSlug ? (
                // P1403 (founder 2026-10-04): the map sits inside the description's own route
                // section and reviews follow it, before "Where we meet" — one route section, not two.
                <div
                  ref={setDescriptionEl}
                  onClick={onDescriptionClick}
                  onKeyDown={onDescriptionKeyDown}
                  className="event-description prose prose-sm max-w-none text-foreground/80 mb-6 pt-4 border-t border-border"
                >
                  <div data-description-html dangerouslySetInnerHTML={{ __html: hikeDescriptionParts.before }} />
                  {hikeSeriesSlug && <HikeRouteMap geojson={event.routeGeojson} details={event.hikeDetails} showHeading={!hikeDescriptionParts.matched} onOpenImage={openImage} />}
                  {seriesContent && <SeriesReviews reviews={seriesContent.reviews} />}
                  {hikeDescriptionParts.after && <div data-description-html dangerouslySetInnerHTML={{ __html: hikeDescriptionParts.after }} />}
                </div>
              ) : seriesContent ? (
                // Non-hike series (e.g. drum-circle): the reviews close the description's first section.
                <div
                  ref={setDescriptionEl}
                  onClick={onDescriptionClick}
                  onKeyDown={onDescriptionKeyDown}
                  className="event-description prose prose-sm max-w-none text-foreground/80 mb-6 pt-4 border-t border-border"
                >
                  <div data-description-html dangerouslySetInnerHTML={{ __html: seriesDescriptionParts.before }} />
                  <SeriesReviews reviews={seriesContent.reviews} heading={t`What people say`} />
                  {seriesDescriptionParts.after && <div data-description-html dangerouslySetInnerHTML={{ __html: seriesDescriptionParts.after }} />}
                </div>
              ) : kindsInDescription ? (
                // P1819 (founder 2026-12-10): the examples link sits right under the "Why" list.
                <div
                  ref={setDescriptionEl}
                  onClick={onDescriptionClick}
                  onKeyDown={onDescriptionKeyDown}
                  className="event-description prose prose-sm max-w-none text-foreground/80 mb-6 pt-4 border-t border-border"
                >
                  <div data-description-html dangerouslySetInnerHTML={{ __html: whyDescriptionParts.before }} />
                  <MeetingKindsBlock />
                  {whyDescriptionParts.after && <div data-description-html dangerouslySetInnerHTML={{ __html: whyDescriptionParts.after }} />}
                </div>
              ) : (
                <div
                  ref={setDescriptionEl}
                  onClick={onDescriptionClick}
                  onKeyDown={onDescriptionKeyDown}
                  data-description-html
                  className="event-description prose prose-sm max-w-none text-foreground/80 mb-6 pt-4 border-t border-border"
                  dangerouslySetInnerHTML={{ __html: descriptionHtml }}
                />
              )}

              {/* P1819: no "Why" list in the description, so the examples link follows it. */}
              {event.showsMeetingKinds && !kindsInDescription && <MeetingKindsBlock />}

              {/* P1819 (founder 2026-12-10): the demo film closes the page content, small, after the reader knows the event. */}
              <EventDemoFilm key={event.id} film={event.demoFilm} />

              {/* P1414: the next Clarity Night is published before its topic is chosen. With no topic
                  to read, the vote is the thing to do here — the live /topics page, embedded. It
                  renders nothing until topics load, and nothing at all if there are none. */}
              {voteShown && (
                <TopicsPage embedded returnTo={`/events/${event.slug}`} className="mb-6 scroll-mt-24 rounded-xl border border-blue-100 bg-blue-50/60 p-4 sm:p-5" id="topic-vote" onVisibleChange={setVoteVisible} />
              )}

              {/* Founder 2026-10-04: someone coming back to pass the event on finds the share row
                  at the end of the page. Registered viewers already have it in their green card. */}
              {!isRsvpd && !isCancelled && !hasEnded && (
                <EventShareRow
                  title={event.title}
                  url={shareUrl}
                  label={t`Share this event:`}
                  testId="event-share-bottom"
                  className="mb-6 border-t border-border pt-4"
                />
              )}

              {/* P1365: desktop repeat, only after a description taller than the viewport —
                  so it and the top button are never in view together. */}
              {shouldShowRsvpRepeat({
                affordanceHidden: rsvpAffordanceHidden,
                isRsvpd,
                isPast,
                isFull,
                // P1414 (founder): with the vote list, the page ends far below the top button.
                descriptionTallerThanViewport: descriptionTallerThanViewport || (voteShown && voteVisible),
              }) && (
                <div className="hidden lg:block mb-6" data-testid="rsvp-repeat">
                  {renderRsvpAction('card_bottom')}
                </div>
              )}

              {/* P1336: where the 24h reminder lands — the preparation is reached from here. */}
              {!isHost && !isCancelled && isRsvpd && !hasEnded && event.preparationEnabled && (
                <div className="mt-3 empty:hidden" data-testid="event-prep-entry">
                  <PrepRoomBanner event={event} source="event" />
                </div>
              )}
            </div>

            {/* P1264: the organiser's standing note — its own block BELOW the event
                card, not the last paragraph inside it. Inside the card it read as the
                closing line of this hike's description; the words are the same on every
                event the org runs, so the page should show that it is not about this
                event. A sibling card says that structurally, with no extra copy.

                Activation is the column itself: organization.event_footer_note is
                nullable, so an org with no note renders nothing and needs no flag. */}
            <OrgFooterNote note={orgFooterNote} />
          </div>

          {/* Right Column - Organizer & Participants */}
          <div className="lg:w-96 lg:flex-shrink-0 space-y-6">
            {/* Organizer Card */}
            <div className="bg-card rounded-xl border border-border shadow-sm p-6">
              <h2 className="font-semibold text-sm text-muted-foreground mb-4"><Trans>Event Organizer</Trans></h2>

              <Link
                to={profilePath(event.hostSlug)}
                className="flex flex-col items-center text-center w-full p-3 -m-3 rounded-lg hover:bg-muted/50 transition-colors"
              >
                <PersonAvatar
                  person={{
                    name: event.hostName,
                    slug: event.hostSlug,
                    avatarColor: event.hostAvatarColor,
                    avatarUrl: event.hostAvatarUrl,
                    hasPledged: event.hostHasPledged ?? false,
                  } satisfies PersonRef}
                  size="lg"
                  className="mb-2"
                />
                <div className="flex items-center justify-center gap-1.5">
                  <p className="font-semibold">{event.hostName}</p>
                  <MobileTooltip content={earTooltip(event.hostEarCount ?? 0, event.hostName)}>
                    <span className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-full px-1.5 py-0.5">
                      <Ear size={12} />
                      {event.hostEarCount ?? 0}
                    </span>
                  </MobileTooltip>
                </div>
                <p className="text-sm text-muted-foreground">{event.hostRole}</p>
              </Link>
            </div>

            {/* Participants Card */}
            <div className="bg-card rounded-xl border border-border shadow-sm p-6">
              <h2 className="font-semibold text-sm text-muted-foreground mb-4">
                <ParticipantsHeading count={(event.attendees ?? []).length} max={event.maxAttendees} />
              </h2>
              {/* P1386: host only — how many USB-C mics to bring, shown only when one is needed. */}
              {hostMicLine && (
                <p className="text-sm text-foreground -mt-2 mb-3" data-testid="prep-mic-line">{hostMicLine}</p>
              )}
              {/* P1675 UAT round 3 R17: host only, answers of active registrations only (no new read). */}
              {isHost && isHikeEvent && (() => {
                const active = new Set((event.attendees ?? []).map(a => a.profileId));
                const rolesLine = hikeRolesLine([...hikeAnswers.values()].filter(a => active.has(a.profileId)));
                return rolesLine ? (
                  <p className="text-xs text-muted-foreground mb-3" data-testid="host-hike-roles">{rolesLine}</p>
                ) : null;
              })()}
              {(() => {
                const attendees = event.attendees ?? [];
                // Host only, and never the host's own row.
                const canRemoveAttendee = (profileId: string) => !!isHost && profileId !== event.hostId;
                const personRow = (attendee: (typeof attendees)[number], rating?: number | null, hostGrouped = false) => (
                  <PersonRow
                    key={attendee.profileId}
                    profileId={attendee.profileId}
                    slug={attendee.slug}
                    name={attendee.name}
                    avatarColor={attendee.avatarColor}
                    avatarUrl={attendee.avatarUrl}
                    isPledger={attendee.hasPledged}
                    earCount={attendee.earCount}
                    // Founder 2026-10-07: the host's grouped rows carry no ear badge, so the name
                    // keeps its room beside the marks and "understood N/10" on a phone.
                    showEarBadge={!hostGrouped}
                    stackOnPhone={canRemoveAttendee(attendee.profileId)}
                    trailing={
                      hostPrepMarks.has(attendee.profileId) || rating != null || canRemoveAttendee(attendee.profileId) ? (
                        <span className="flex items-center gap-2">
                          {hostPrepMarks.has(attendee.profileId) && <PrepMarks marks={hostPrepMarks.get(attendee.profileId)} />}
                          {rating != null && (
                            <span className="whitespace-nowrap text-xs text-muted-foreground" data-testid="host-opt-in-rating">
                              <Trans>understood {rating}/10</Trans>
                            </span>
                          )}
                          {canRemoveAttendee(attendee.profileId) && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="-mr-2 h-11 w-11 shrink-0 p-0 text-slate-600 hover:text-destructive sm:mr-0 sm:h-10 sm:w-auto sm:px-3"
                              data-testid="event-remove-attendee"
                              aria-label={REMOVE_ATTENDEE_COPY.buttonLabel(attendee.name)}
                              title={REMOVE_ATTENDEE_COPY.buttonTitle(attendee.name)}
                              onClick={() => setRemoveTarget({ profileId: attendee.profileId, name: attendee.name })}
                            >
                              {/* Phones: an icon (the row has no room for a word beside the name and the ear count); the accessible name is the same. */}
                              <UserMinus className="h-4 w-4 sm:hidden" aria-hidden="true" />
                              <span className="hidden sm:inline">{REMOVE_ATTENDEE_COPY.button}</span>
                            </Button>
                          )}
                        </span>
                      ) : undefined
                    }
                  />
                );
                // P1675 section 3b: on a hike the host also reads each person's answers, one short plain-text line
                // (a React text node, cut with CSS only; the Other text is free text and never HTML).
                const row = (attendee: (typeof attendees)[number], rating?: number | null, hostGrouped = false) => {
                  const meetingRow = isHost && asksMeeting ? meetingAnswers.get(attendee.profileId) : undefined;
                  if (meetingRow) {
                    return (
                      <div key={attendee.profileId} className="space-y-1">
                        {personRow(attendee, rating, hostGrouped)}
                        <p className="break-words [overflow-wrap:anywhere] px-1 text-xs text-muted-foreground" data-testid="host-meeting-answers">
                          {meetingHostLine(meetingRow)}
                          {safeLinkHref(meetingRow.linkedinUrl) && (
                            <>{' · '}<a href={safeLinkHref(meetingRow.linkedinUrl)} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline"><Trans>LinkedIn</Trans></a></>
                          )}
                        </p>
                      </div>
                    );
                  }
                  const answers = isHost && isHikeEvent ? hikeAnswers.get(attendee.profileId) : undefined;
                  if (!answers) return personRow(attendee, rating, hostGrouped);
                  return (
                    <div key={attendee.profileId} className="space-y-1">
                      {personRow(attendee, rating, hostGrouped)}
                      {/* Wraps, not truncated: the host reads a 280-character Other text on a phone (review 2026-11-17). */}
                      <p className="break-words [overflow-wrap:anywhere] px-1 text-xs text-muted-foreground" data-testid="host-hike-answers">
                        {hikeHostLine(answers)}
                      </p>
                    </div>
                  );
                };
                // P1337 walkthrough 9 (founder): host only — grouped like the room's roster, with the
                // host's own marks; everyone else sees the plain list.
                if (!hostGroupsOn) {
                  return <div className="space-y-2">{attendees.map(a => row(a))}</div>;
                }
                return (
                  <div className="space-y-5" data-testid="host-opt-in-groups">
                    {groupByOptIn(attendees, hostOptIns).map(g => {
                      // P1675 section 6: on a hike every heading is the merged server number (registered or in the room), the one
                      // result the host's room view reads too.
                      const merged = isHikeEvent ? hostRoomCounts?.[g.key] : undefined;
                      const shown = merged != null ? merged : g.people.length;
                      return g.people.length === 0 && shown === 0 ? null : (
                        <div key={g.key} className="space-y-2" data-testid={`host-opt-in-${g.key}`}>
                          <h3 className="text-sm font-semibold text-foreground">{g.title} ({shown})</h3>
                          <div className="space-y-2">{g.people.map(a => row(a, hostOptIns.get(a.profileId)?.rating, true))}</div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
            {/* P1529 (founder, UAT round 1): the waiting list just below the participants, to the same people; the host adds with one tap.
                P1927: on every limited event; without a limit only the host reads it (people a promotion passed over can remain). */}
            {((limited && isRsvpd) || isHost) && (
              <EventWaitlistList
                eventId={event.id}
                isHost={!!isHost}
                onAdded={async () => {
                  try {
                    const fresh = await eventsService.getEventBySlug(event.slug);
                    if (fresh) setEvent(fresh);
                  } catch { /* the list above stays as it was */ }
                }}
              />
            )}
          </div>
        </div>

      </div>

      {/* Bottom padding — mobile needs ~136px clearance (sticky bar ~72px + BottomNav 64px) when bar renders.
          h-* sets height on this empty div; pb-* would have no visible effect because there's no content to push. */}
      <div className={!rsvpAffordanceHidden && !isRsvpd && !removed && !removalPending ? 'h-36 lg:h-12' : 'h-12'} />

      {/* P844: Sticky mobile RSVP bar — fixed bottom, above BottomNav. Hidden on desktop, when RSVP'd, host, or cancelled. */}
      {!rsvpAffordanceHidden && !isRsvpd && !removed && !removalPending && (
        <div
          role="region"
          aria-label={t`Event registration`}
          className={`lg:hidden fixed left-0 right-0 z-50 bg-background border-t border-border shadow-sheet px-4 py-3 ${
            showUserMenu
              ? 'bottom-16'
              : 'bottom-0 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]'
          }`}
          data-testid="rsvp-sticky-bar"
        >
          {renderRsvpAction('sticky_bar')}
        </div>
      )}

      {/* Cancel RSVP Confirmation Dialog */}
      {hikeAsksBeforeSeat(event) && (
        <HikeRegistrationQuestions
          open={registration.asking}
          datetime={event.datetime}
          minutes={hikeMinutes}
          busy={registration.busy}
          signedIn={isLoggedIn}
          mode={registrationFull ? 'waitlist' : 'register'}
          listed={registration.onWaitlist}
          initial={registration.hikePrefill}
          nowOnly={registration.nowOnly}
          asks={hikeAsksOf(event)}
          onCancel={registration.cancel}
          onSubmit={registration.submitHike}
        />
      )}
      {asksMeeting && (
        <MeetingRegistrationQuestions
          key={event.id}
          open={meeting.asking}
          busy={meeting.busy}
          mode={registrationFull ? 'waitlist' : 'register'}
          listed={registration.onWaitlist}
          asksLinkedin={meeting.asksLinkedin}
          signedIn={isLoggedIn && !!user}
          initial={meeting.prefill}
          serverInvalid={meeting.serverInvalid}
          onCancel={meeting.cancel}
          onSubmit={(a) => void meeting.submit(a)}
        />
      )}
      {asksMastermind && (
        <RegistrationQuestions
          open={registration.asking}
          datetime={event.datetime}
          timezone={event.timezone}
          canvasTiming={event.canvasTiming}
          busy={registration.busy}
          mode={isFull && !isRsvpd ? 'waitlist' : 'register'}
          listed={registration.onWaitlist}
          signedIn={isLoggedIn}
          initial={registration.prefill}
          initialPrep={registration.prefillPrep}
          onCancel={registration.cancel}
          onSubmit={registration.submit}
        />
      )}
      <ConfirmDialog
        open={showCancelRsvpDialog}
        onOpenChange={setShowCancelRsvpDialog}
        title={t`Can't make it?`}
        description={t`You'll be removed from the guest list. You can always join again if spots are available.`}
        confirmLabel={t`I can't go`}
        cancelLabel={t`I'm still going`}
        variant="destructive"
        onConfirm={confirmCancelRsvp}
        isLoading={isActionLoading}
      />

      {/* P1515: host removes a registered person */}
      <ConfirmDialog
        open={!!removeTarget}
        onOpenChange={(open) => { if (!open && !isRemoving) setRemoveTarget(null); }}
        title={REMOVE_ATTENDEE_COPY.title(removeTarget?.name ?? '')}
        description={REMOVE_ATTENDEE_COPY.body(removeTarget?.name ?? '')}
        confirmLabel={REMOVE_ATTENDEE_COPY.confirm}
        cancelLabel={REMOVE_ATTENDEE_COPY.cancel}
        variant="destructive"
        onConfirm={confirmRemoveAttendee}
        isLoading={isRemoving}
      />

      {/* Cancel Event Confirmation Dialog */}
      <ConfirmDialog
        open={showCancelEventDialog}
        onOpenChange={setShowCancelEventDialog}
        title={t`Cancel this event?`}
        description={t`All attendees will be notified and removed from the guest list. This action cannot be undone.`}
        confirmLabel={t`Cancel Event`}
        cancelLabel={t`Keep Event`}
        variant="destructive"
        onConfirm={confirmCancelEvent}
        isLoading={isActionLoading}
      />

      {/* Uncancel Event Confirmation Dialog */}
      <ConfirmDialog
        open={showUncancelEventDialog}
        onOpenChange={setShowUncancelEventDialog}
        title={t`Reinstate this event?`}
        description={t`All attendees will receive a re-announcement email with the current event details.`}
        confirmLabel={t`Yes, Uncancel`}
        cancelLabel={t`Keep Cancelled`}
        variant="default"
        onConfirm={confirmUncancelEvent}
        isLoading={isActionLoading}
      />

      {lightbox && (
        <ImageLightbox
          src={lightbox.src}
          alt={lightbox.alt}
          open
          onOpenChange={open => { if (!open) setLightbox(null); }}
          eventName="event_image_viewed"
        />
      )}
    </div>
  );
}
