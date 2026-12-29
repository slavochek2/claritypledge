/**
 * @file use-registration-return.ts
 * @description P1529 D24: what the event page does when a person arrives signed in with `?action=rsvp` (just signed up or
 * signed in from its Register button). In a flow that asks, answers saved in this browser before sign-up register them (or
 * join the waiting list they asked for) without asking again; with none (another device) the form opens as before. A place
 * that went while they signed in is "This event just filled up.", with the answers kept. Every other flow keeps its toast and
 * its one-tap button. The saved answers are for this event only (one key per event), and are cleared when used.
 */
import { t } from '@lingui/core/macro';
import { useEffect } from 'react';
import type { SetURLSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { EVENT_GRACE_HOURS } from '@/app/data/events-service-real';
import { readHikeDraft, readRegistrationDraft } from '@/app/data/registration-draft';
import { hikeAsksOf } from '@/app/data/hike-answer-model';
import { hikeAsksBeforeSeat, meetingAsksBeforeSeat } from '../form-first';
import { readMeetingDraft } from '@/app/data/meeting-draft';
import type { useMeetingRegistration } from './use-meeting-registration';
import { keptLaterDropped } from '../kept-later';
import type { EventWithHost } from '@/app/types';
import type { useRegistrationStep } from './use-registration-step';

type Registration = ReturnType<typeof useRegistrationStep>;

export function useRegistrationReturn(a: {
  searchParams: URLSearchParams;
  setSearchParams: SetURLSearchParams;
  isLoggedIn: boolean;
  event: EventWithHost | null | undefined;
  loading: boolean;
  asksBeforeSeat: boolean;
  isRsvpd: boolean;
  isHostOfEvent: boolean;
  registration: Registration;
  /** P1819: the meeting questions' step; absent on pages that have none. */
  meeting?: ReturnType<typeof useMeetingRegistration>;
  /** P1927: the page's one full state (host excluded; a hidden event's count read by link). */
  full: boolean;
  /** P1927: false while a hidden event's places are still being read; the return waits, so `full` is the real answer. */
  fullKnown?: boolean;
}) {
  const { searchParams, setSearchParams, isLoggedIn, event, loading, asksBeforeSeat, isRsvpd, isHostOfEvent, registration, meeting, full } = a;
  const fullKnown = a.fullKnown ?? true;
  // It waits for the event, so the flow is known, and for the registration read, so someone already registered is not asked again.
  useEffect(() => {
    if (searchParams.get('action') !== 'rsvp' || !isLoggedIn || !event || loading || !fullKnown) return;
    searchParams.delete('action');
    setSearchParams(searchParams, { replace: true });
    const live = !isRsvpd && !isHostOfEvent && event.status !== 'cancelled' && Date.now() < new Date(event.datetime).getTime() + EVENT_GRACE_HOURS * 60 * 60 * 1000;
    const open = asksBeforeSeat && live;
    if (asksBeforeSeat && isRsvpd) return; // already registered: nothing to ask, nothing to announce
    // P1927: one tap, full (the sign-in step could not seat them): "This event just filled up." and the waiting list, no
    // toast. Someone the sign-in step put on the list sees the joined line instead, which the button shows first.
    if (!asksBeforeSeat && live && full) { registration.markFilled(); return; }
    if (!open) { toast.success(t`Account created! Click "Reserve a seat" to confirm your spot.`); return; }
    if (meeting && meetingAsksBeforeSeat(event)) {
      // P1819: saved answers register without asking again; a refusal reopens the form with them.
      // P1927: full now: the answers are kept and the page offers the waiting list ("This event just filled up."), one tap away.
      const saved = readMeetingDraft(event.slug);
      if (full) { if (saved) meeting.keep(saved); registration.markFilled(); return; }
      if (!saved) { void meeting.ask(); return; }
      meeting.keep(saved);
      void meeting.submit(saved).then(sent => { if (!sent) void meeting.ask(saved); });
      return;
    }
    if (hikeAsksBeforeSeat(event)) {
      // P1675: saved answers register without asking again (a retry reopens the form with them). P1927: full, as above.
      const saved = readHikeDraft(event.slug, hikeAsksOf(event));
      if (full) { if (saved) registration.keepHikeAnswers(saved); registration.markFilled(); return; }
      if (!saved) { registration.askHike(); return; }
      registration.keepHikeAnswers(saved);
      void registration.submitHike(saved).then(sent => { if (!sent) registration.askHike(saved); });
      return;
    }
    const draft = readRegistrationDraft(event.slug);
    if (!draft) { registration.ask(); return; }
    // R20: a kept "later" past the cutoff is dropped before the automatic submit, so the form asks again.
    // The one rule (shared with the sign-up callback): a kept "later", explicit or the legacy home choice, is dropped past the cutoff.
    const dropped = keptLaterDropped(event, draft);
    const prep = dropped && draft.prep === 'later' ? undefined : draft.prep;
    registration.keepAnswers(draft.answers, prep);
    // The form is closed while the saved answers are sent, so a failed send reopens it with them: that is the retry.
    const send = () => void registration.submit(draft.answers, { prep }).then(sent => { if (!sent) registration.ask(draft.answers, prep); });
    if (draft.intent === 'register') {
      if (full) registration.markFilled();
      else if (dropped) registration.ask(draft.answers, prep);
      else send();
    } else if (full && !dropped) send();
    else registration.ask(draft.answers, prep);
    // `registration` is a fresh object each render and its members only set state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, setSearchParams, isLoggedIn, event, loading, asksBeforeSeat, isRsvpd, isHostOfEvent, full, fullKnown]);
}
