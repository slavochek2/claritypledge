/**
 * @file use-meeting-registration.ts
 * @description P1819: the event page's registration step for an event asking the meeting questions. Same contract as the
 * hike's `submitHike` (use-registration-step.ts): signed out, the answers are kept in this browser and the person goes to
 * sign-up; signed in, the server registers them with the answers in one call. A refusal of one answer reopens the form with
 * that question marked. Whether LinkedIn is asked is read when the form opens (a boolean, never the URL).
 * P1927: when the event is full, the same form joins the waiting list with the answers, checked like a registration (a
 * refused answer marks its question the same way). A place that went meanwhile keeps the answers for the list.
 */
import { t } from '@lingui/core/macro';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { myProfileHasLinkedin, registerWithMeetingAnswers } from '@/app/data/meeting-registration';
import { saveMeetingDraft } from '@/app/data/meeting-draft';
import { clearRegistrationDraft } from '@/app/data/registration-draft';
import type { MeetingAnswers, MeetingQuestionKey } from '@/app/data/meeting-question-model';
import { isSessionMismatch } from '@/lib/session-guard';
import { joinWaitingList, meetingWaitAnswers } from '@/app/data/event-waitlist';
import { trackRsvpCompleted } from '../rsvp-analytics';
import { joinOutcome } from './use-registration-step';

export function useMeetingRegistration(opts: {
  event: { id: string; slug: string; seriesSlug?: string | null } | null | undefined;
  userId: string | undefined;
  onRegistered: () => void;
  onRefused: (refusal: 'full' | 'cancelled') => void;
  onClosed: () => void;
  onSessionLost: () => void;
  onSignIn: () => void;
  /** P1927: the event is full for this person; the form joins the waiting list. */
  full?: boolean;
  /** P1927: the person is on the list with these answers. */
  onListed?: (answers: MeetingAnswers) => void;
  /** P1927: the answers kept from the list entry, filling the form when it opens with nothing else. */
  listedAnswers?: MeetingAnswers | null;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  // Signed out the profile is unknown, so the field is shown; the server ignores it when the profile already has one.
  const [asksLinkedin, setAsksLinkedin] = useState(true);
  const [prefill, setPrefill] = useState<MeetingAnswers | null>(null);
  const [serverInvalid, setServerInvalid] = useState<MeetingQuestionKey | null>(null);

  const opening = useRef(false);
  // P1819 review: the page is reused across events, so another event's form state never carries over.
  const eventId = opts.event?.id;
  const currentEvent = useRef(eventId);
  useEffect(() => {
    currentEvent.current = eventId;
    setAsking(false); setPrefill(null); setServerInvalid(null); setAsksLinkedin(true);
  }, [eventId]);
  const ask = async (saved?: MeetingAnswers | null) => {
    if (opening.current) return; // P1819 review: a double tap reads the profile once
    opening.current = true;
    try {
      if (saved) setPrefill(saved);
      else if (opts.listedAnswers) setPrefill(p => p ?? opts.listedAnswers ?? null);
      setServerInvalid(null);
      const forEvent = currentEvent.current;
      if (opts.userId) setAsksLinkedin(!(await myProfileHasLinkedin()));
      else setAsksLinkedin(true);
      if (currentEvent.current !== forEvent) return; // the person moved to another event meanwhile
      setAsking(true);
    } finally { opening.current = false; }
  };

  /** True when the answers went somewhere (a place, sign-up) or the page now says why not; false when a retry is needed. */
  const submit = async (answers: MeetingAnswers): Promise<boolean> => {
    const event = opts.event;
    if (!event) return false;
    if (!opts.userId) {
      // P1819 review: a browser that refuses storage (private mode, full) loses the answers on sign-up; say so first.
      if (!saveMeetingDraft(event.slug, answers)) toast.error(t`This browser couldn't keep your answers. You'll answer again after signing in.`);
      setAsking(false);
      opts.onSignIn();
      return true;
    }
    setBusy(true);
    setServerInvalid(null); // P1858: the same refusal twice in a row must mark the question again
    try {
      if (opts.full) {
        const listed = await joinWaitingList(event.slug, opts.userId, meetingWaitAnswers(answers));
        if (typeof listed === 'object') {
          if (listed.invalid === 'linkedin') setAsksLinkedin(true);
          setPrefill(answers);
          setServerInvalid(listed.invalid);
          setAsking(true);
          return true;
        }
        const next = joinOutcome(listed, opts);
        if (next === 'listed') { clearRegistrationDraft(event.slug); setPrefill(answers); setAsking(false); opts.onListed?.(answers); return true; }
        if (next === 'done') { setAsking(false); return true; }
        if (next === 'retry') return false;
        // 'register': a place is free after all
      }
      const result = await registerWithMeetingAnswers(event, opts.userId, answers);
      if (result === 'ok') trackRsvpCompleted(event, 'signed_in'); // P1969: a new place only
      if (result === 'ok' || result === 'already') {
        clearRegistrationDraft(event.slug);
        setAsking(false);
        opts.onRegistered();
        return true;
      }
      if (typeof result === 'object') {
        // A LinkedIn refusal after sign-in means the profile had none after all: the field is shown.
        if (result.invalid === 'linkedin') setAsksLinkedin(true);
        setPrefill(answers);
        setServerInvalid(result.invalid);
        setAsking(true);
        return true;
      }
      if (result === 'full' || result === 'cancelled') {
        if (result === 'full') setPrefill(answers); // P1927: the answers stay, for the waiting list
        setAsking(false);
        opts.onRefused(result);
        return true;
      }
      if (result === 'closed') { setAsking(false); opts.onClosed(); return true; }
      toast.error(result === 'not_found' ? t`Couldn't find this event.` : t`Couldn't register you. Please try again.`);
      return false;
    } catch (err) {
      if (isSessionMismatch(err)) { opts.onSessionLost(); return true; }
      toast.error(t`Couldn't register you. Please try again.`);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { asking, busy, asksLinkedin, prefill, serverInvalid, ask, submit, keep: (a: MeetingAnswers) => setPrefill(a), cancel: () => setAsking(false) };
}
